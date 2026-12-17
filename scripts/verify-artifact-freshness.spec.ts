/** Behavior of the stale-artifact report: what counts as stale, and what a source launch skips. */

import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findStaleArtifacts, formatStaleReport } from './verify-artifact-freshness.ts'

let root: string

/** Write a workspace package with a manifest, an `src` file, and (optionally) its compiled entry. */
async function packageFixture(
  path: string,
  options: { readonly built: boolean; readonly sourceMtime: number; readonly artifactMtime: number },
): Promise<void> {
  const dir = join(root, 'packages', path)
  await mkdir(join(dir, 'src'), { recursive: true })
  await mkdir(join(dir, 'lib'), { recursive: true })
  await writeFile(join(dir, 'package.json'), JSON.stringify({ name: `@fixture/${path.replace('/', '-')}`, main: join('lib', 'index.js') }))
  await writeFile(join(dir, 'src', 'index.ts'), 'export {}\n')
  await utimes(join(dir, 'src', 'index.ts'), options.sourceMtime, options.sourceMtime)
  if (!options.built) return
  await writeFile(join(dir, 'lib', 'index.js'), 'export {}\n')
  await utimes(join(dir, 'lib', 'index.js'), options.artifactMtime, options.artifactMtime)
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'tomato-artifact-freshness-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('findStaleArtifacts', () => {
  it('reports a package whose compiled entry predates its source', async () => {
    await packageFixture('guard/policy', { built: true, sourceMtime: 200, artifactMtime: 100 })
    expect(findStaleArtifacts(root)).toEqual([
      {
        packageName: '@fixture/guard-policy',
        artifact: join('packages', 'guard', 'policy', 'lib', 'index.js'),
        source: join('packages', 'guard', 'policy', 'src', 'index.ts'),
        lagMs: 100_000,
      },
    ])
  })

  it('stays quiet when the compiled entry is as new as its source', async () => {
    await packageFixture('guard/policy', { built: true, sourceMtime: 100, artifactMtime: 100 })
    expect(findStaleArtifacts(root)).toEqual([])
  })

  it('skips a package that was never built, so a source tree without artifacts is not reported', async () => {
    await packageFixture('guard/policy', { built: false, sourceMtime: 200, artifactMtime: 0 })
    expect(findStaleArtifacts(root)).toEqual([])
  })

  it('reads the root export default when the manifest has no main', async () => {
    const dir = join(root, 'packages', 'guard', 'policy')
    await packageFixture('guard/policy', { built: true, sourceMtime: 200, artifactMtime: 100 })
    await writeFile(join(dir, 'package.json'), JSON.stringify({
      name: '@fixture/guard-policy',
      exports: { '.': { default: join('lib', 'main.mjs') } },
    }))
    await writeFile(join(dir, 'lib', 'main.mjs'), 'export {}\n')
    await utimes(join(dir, 'lib', 'main.mjs'), 100, 100)
    expect(findStaleArtifacts(root).map(item => item.artifact))
      .toEqual([join('packages', 'guard', 'policy', 'lib', 'main.mjs')])
  })
})

describe('formatStaleReport', () => {
  it('names the packages, the artifact, the source, and the rebuild command', () => {
    const report = formatStaleReport([{
      packageName: '@tomato/fs-observation-policy',
      artifact: join('packages', 'fs', 'fs-observation-policy', 'lib', 'index.js'),
      source: join('packages', 'fs', 'fs-observation-policy', 'src', 'index.ts'),
      lagMs: 3_600_000,
    }])
    expect(report).toContain('1 package(s) would launch with compiled code older than their source')
    expect(report).toContain('@tomato/fs-observation-policy')
    expect(report).toContain('3600s')
    expect(report).toContain('pnpm run build:artifacts')
  })

  it('returns an empty report when nothing is stale', () => {
    expect(formatStaleReport([])).toBe('')
  })
})
