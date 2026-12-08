/**
 * Behaviour of the corpus helpers and of the three tools against a fake
 * `firecrawl-local serve`; the real binary is exercised separately.
 */

import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'

import { apply, hashOf, hostOf, savePages, slugOf } from '../lib/index.js'

const PAGE = {
  markdown: '# Install\n\nRun the installer once.',
  metadata: { url: 'https://docs.example.com/guide/install', title: 'Install', statusCode: 200 },
}

describe('corpus addressing', () => {
  it('derives stable slugs from paths', () => {
    assert.equal(slugOf('https://example.com/'), 'root')
    assert.equal(slugOf('https://example.com/docs/guide/install'), 'docs-guide-install')
    assert.equal(slugOf('https://example.com/docs/'), 'docs')
    assert.equal(slugOf('https://example.com/docs/guide/index.html'), 'docs-guide')
    assert.equal(slugOf('https://example.com/a%20b/c'), 'a-b-c')
    assert.equal(slugOf('https://example.com/文档/安装'), 'root')
  })

  it('reads the host from absolute URLs only', () => {
    assert.equal(hostOf('https://Docs.Example.com/a'), 'docs.example.com')
    assert.equal(hostOf('not a url'), undefined)
  })

  it('hashes page bytes deterministically', () => {
    assert.equal(hashOf('abc'), hashOf('abc'))
    assert.notEqual(hashOf('abc'), hashOf('abd'))
  })
})

describe('corpus writes', () => {
  let root
  before(() => { root = mkdtempSync(join(tmpdir(), 'firecrawl-corpus-')) })
  after(() => { rmSync(root, { recursive: true, force: true }) })

  it('reports new, then unchanged, then changed', () => {
    const first = savePages({ root, pages: [PAGE] })
    assert.deepEqual(first.counts, { new: 1, changed: 0, unchanged: 0, failed: 0 })
    const file = join(first.hosts[0].pagesDirectory, 'guide-install.md')
    assert.equal(readFileSync(file, 'utf8'), PAGE.markdown)
    const firstWrite = statSync(file).mtimeMs

    const second = savePages({ root, pages: [PAGE] })
    assert.deepEqual(second.counts, { new: 0, changed: 0, unchanged: 1, failed: 0 })
    assert.equal(statSync(file).mtimeMs, firstWrite)

    const third = savePages({ root, pages: [{ ...PAGE, markdown: '# Install\n\nRun it twice.' }] })
    assert.deepEqual(third.counts, { new: 0, changed: 1, unchanged: 0, failed: 0 })
    assert.equal(readFileSync(file, 'utf8'), '# Install\n\nRun it twice.')
  })

  it('marks pages missing only when the run ended on its own terms', () => {
    const page = { markdown: 'kept', metadata: { url: 'https://missing.example.com/a', statusCode: 200 } }
    savePages({ root, pages: [page] })
    const partial = savePages({ root, pages: [] })
    assert.equal(partial.errors.length, 0)
    const manifestPath = join(root, 'missing.example.com', 'manifest.json')
    assert.equal(JSON.parse(readFileSync(manifestPath, 'utf8')).pages['https://missing.example.com/a'].missingSince, undefined)

    const complete = savePages({ root, pages: [], markMissingIn: ['missing.example.com'] })
    assert.equal(complete.hosts.length, 0)
    const marked = JSON.parse(readFileSync(manifestPath, 'utf8')).pages['https://missing.example.com/a']
    assert.equal(typeof marked.missingSince, 'string')
  })

  it('keeps one slug per URL and suffixes a colliding slug', () => {
    const a = { markdown: 'a', metadata: { url: 'https://collide.example.com/a/b', statusCode: 200 } }
    const b = { markdown: 'b', metadata: { url: 'https://collide.example.com/a-b', statusCode: 200 } }
    const saved = savePages({ root, pages: [a, b] })
    const slugs = saved.pages.map(page => page.slug)
    assert.equal(new Set(slugs).size, 2)
  })

  it('rejects page payloads without a URL or body', () => {
    const saved = savePages({ root, pages: [{ markdown: 'x', metadata: {} }, { metadata: { url: 'https://c.example.com/x' } }] })
    assert.equal(saved.counts.failed, 2)
    assert.equal(saved.errors.length, 2)
  })
})

describe('tools against a fake serve', () => {
  let server
  let baseUrl
  let corpus
  let tools
  const state = { crawls: 0 }

  before(async () => {
    corpus = mkdtempSync(join(tmpdir(), 'firecrawl-tools-'))
    server = createServer((request, response) => {
      const chunks = []
      request.on('data', chunk => chunks.push(chunk))
      request.on('end', () => {
        const body = chunks.length === 0 ? {} : JSON.parse(Buffer.concat(chunks).toString('utf8'))
        const json = (status, value) => {
          response.writeHead(status, { 'content-type': 'application/json' })
          response.end(JSON.stringify(value))
        }
        if (request.url === '/health') return json(200, { ok: true })
        if (request.url === '/v2/map') return json(200, { success: true, links: [{ url: 'https://fake.example.com/a' }, { url: 'https://fake.example.com/b' }] })
        if (request.url === '/v2/crawl') { state.crawls += 1; return json(200, { success: true, id: 'job-1' }) }
        if (request.url === '/v2/batch/scrape') return json(200, { success: true, id: 'job-2' })
        if (request.url === '/v2/crawl/job-1') {
          return json(200, { success: true, status: 'completed', total: 1, completed: 1, expiresInSeconds: 3600, errors: [], data: [PAGE] })
        }
        if (request.url === '/v2/batch/scrape/job-2') {
          return json(200, { success: true, status: 'completed', total: 1, completed: 1, expiresInSeconds: 3600, errors: [], data: [PAGE] })
        }
        json(404, { success: false, error: { code: 'NOT_FOUND', message: 'no route' } })
      })
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    baseUrl = `http://127.0.0.1:${server.address().port}`
  })

  after(async () => {
    await new Promise(resolve => server.close(resolve))
    rmSync(corpus, { recursive: true, force: true })
  })

  it('registers the three tools on a configured serve', async () => {
    tools = new Map()
    const disposers = []
    const ctx = {
      tools: { register: definition => { tools.set(definition.name, definition) } },
      effect: factory => { const disposer = factory(); disposers.push(disposer) },
    }
    await apply(ctx, { serveUrl: baseUrl, outputRoot: corpus, binaryPath: '', token: '', allowPrivate: false, cloud: 'off', browser: 'auto', chromePath: '', defaultLimit: 100, requestTimeoutMs: 10_000 })
    assert.deepEqual([...tools.keys()].sort(), ['firecrawl_crawl', 'firecrawl_job', 'firecrawl_map'])
    assert.equal(disposers.length, 1)
  })

  it('writes the full URL list and inlines only the first 200', async () => {
    const result = await tools.get('firecrawl_map').execute({ url: 'https://fake.example.com' })
    assert.equal(result.total, 2)
    assert.deepEqual(result.shown, ['https://fake.example.com/a', 'https://fake.example.com/b'])
    const stored = JSON.parse(readFileSync(result.urlsFile, 'utf8'))
    assert.equal(stored.total, 2)
  })

  it('runs a crawl, saves it, and detects an unchanged re-run', async () => {
    const crawl = await tools.get('firecrawl_crawl').execute({ url: 'https://fake.example.com', limit: 10 })
    assert.equal(crawl.jobId, 'job-1')
    assert.equal(state.crawls, 1)

    const status = await tools.get('firecrawl_job').execute({ jobId: 'job-1', action: 'status' })
    assert.equal(status.state, 'completed')
    assert.equal(status.completed, 1)

    const saved = await tools.get('firecrawl_job').execute({ jobId: 'job-1', action: 'save' })
    assert.deepEqual(saved.counts, { new: 1, changed: 0, unchanged: 0, failed: 0 })
    assert.equal(saved.hosts[0].host, 'docs.example.com')
    assert.equal(readFileSync(join(saved.hosts[0].pagesDirectory, 'guide-install.md'), 'utf8'), PAGE.markdown)

    const batch = await tools.get('firecrawl_crawl').execute({ urls: ['https://docs.example.com/guide/install'] })
    assert.equal(batch.jobId, 'job-2')
    const second = await tools.get('firecrawl_job').execute({ jobId: 'job-2', action: 'save' })
    assert.deepEqual(second.counts, { new: 0, changed: 0, unchanged: 1, failed: 0 })
  })

  it('refuses a call that names a site and a URL list at once', async () => {
    await assert.rejects(
      () => tools.get('firecrawl_crawl').execute({ url: 'https://fake.example.com', urls: ['https://fake.example.com/a'] }),
      /exactly one of/u,
    )
    await assert.rejects(
      () => tools.get('firecrawl_crawl').execute({}),
      /exactly one of/u,
    )
  })

  it('reports an unknown job instead of guessing', async () => {
    await assert.rejects(
      () => tools.get('firecrawl_job').execute({ jobId: 'gone', action: 'status' }),
      /unknown job/u,
    )
  })
})

describe('binary resolution', () => {
  it('fails with the install command when no binary is available', async () => {
    const { resolveBinary } = await import('../lib/index.js')
    assert.throws(() => resolveBinary('/definitely/missing/firecrawl-local'), /cargo install firecrawl-local/u)
  })
})