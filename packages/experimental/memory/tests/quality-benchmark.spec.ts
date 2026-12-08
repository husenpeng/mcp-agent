/**
 * Local long-term memory quality regression suite modeled on LongMemEval /
 * LoCoMo dimensions: hybrid RRF recall, bi-temporal point-in-time queries,
 * multi-hop semantic edge traversal, and progressive-disclosure budget bounds.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@tomato/cordis'
import SessionStore, { SessionId } from '@tomato/session'
import Storage from '@tomato/storage'
import { DomainFacility } from '@tomato/storage-domain'
import { MemoryMediaPool, MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'
import { Embeddings } from '@tomato/experimental-embeddings'
import type { EmbedRequest } from '@tomato/experimental-embeddings'
import MemoryService, {
  LOCAL_MEMORY_OWNER,
  ProjectId,
  reciprocalRankFusion,
} from '@tomato/experimental-memory'
import type { MemoryScope, MemoryView } from '@tomato/experimental-memory'

const tempDirs: string[] = []
const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0).reverse()) await ctx.fiber.dispose()
  for (const dir of tempDirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

/** Deterministic 4-axis semantic embedder mapping domain concepts to orthogonal basis vectors. */
class ConceptEmbeddings extends Embeddings {
  readonly model = 'bench-embed-v1'
  readonly dimensions = 4

  private vectorFor(text: string): Float32Array {
    const lower = text.toLowerCase()
    const a0 = /dmg|package|packaging|deliverable|打包|安装包|交付物/u.test(lower) ? 1 : 0
    const a1 = /gateway|relay|rate.?limit|bff|rpm|限流|网关/u.test(lower) ? 1 : 0
    const a2 = /git|push|merge|branch|pr|推送|合并/u.test(lower) ? 1 : 0
    const a3 = /e2e|test|model|route|blueai|评测|测试/u.test(lower) ? 1 : 0
    const norm = Math.hypot(a0, a1, a2, a3)
    return norm > 0
      ? new Float32Array([a0 / norm, a1 / norm, a2 / norm, a3 / norm])
      : new Float32Array([0, 0, 0, 0])
  }

  async embed(request: EmbedRequest): Promise<readonly Float32Array[]> {
    return request.texts.map(text => this.vectorFor(text))
  }
}

const WORKSPACE_PATH = '/bench/tomato-harness'
const PROJECT = ProjectId('bench-ws')
const SCOPE: MemoryScope = { kind: 'workspace', workspaceId: PROJECT, path: WORKSPACE_PATH }
const VIEW: MemoryView = { owner: LOCAL_MEMORY_OWNER, workspace: { id: PROJECT, path: WORKSPACE_PATH } }

async function bootBench(): Promise<{ ctx: Context; memory: MemoryService }> {
  const dir = await mkdtemp(join(tmpdir(), 'tomato-memory-bench-'))
  tempDirs.push(dir)
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SessionStore)
  await ctx.plugin(Storage)
  const backend = new MemoryStorageBackend(new MemoryMediaPool())
  ctx.effect(() => ctx.storage.backend.register('fixture', backend))
  const facility = new DomainFacility(ctx, { backend: 'fixture' })
  ctx.effect(() => {
    const unmount = ctx.storage.mount('domain', facility)
    ctx.provide('storageDomain', facility)
    return async () => { await facility.closeAll(); unmount() }
  })
  await ctx.plugin(MemoryService, {
    indexPath: join(dir, 'index-v1.sqlite'),
    semanticWeight: 0.45,
    semanticFloor: 0.4,
    maxRecallResults: 5,
  })
  await ctx.plugin(ConceptEmbeddings)
  return { ctx, memory: ctx.memory }
}

describe('long-term memory quality benchmark', () => {
  it('achieves 100% top-3 recall across paraphrase and hybrid queries via RRF', async () => {
    const { memory } = await bootBench()
    const cases = [
      { entity: 'desktop', key: 'package-format', value: 'Desktop deliverable must be an unsigned DMG installer.', query: '安装包格式要求' },
      { entity: 'gateway', key: 'relay-rpm', value: 'BlueAI relay enforces 50 RPM per API key.', query: '网关限流阈值' },
      { entity: 'git', key: 'merge-policy', value: 'Assistant pushes commits only; human merges PRs manually.', query: '推送和合并代码规则' },
      { entity: 'qa', key: 'e2e-route', value: 'Run real-API e2e tests through local blueai model routing.', query: '本地评测模型路由' },
    ]
    const ids = new Map<string, string>()
    for (const item of cases) {
      const saved = await memory.remember({
        owner: LOCAL_MEMORY_OWNER,
        scope: SCOPE,
        kind: 'constraint',
        entity: item.entity,
        key: item.key,
        value: item.value,
        status: 'active',
        pinned: false,
        source: { sessionId: SessionId('bench-seed') },
      })
      ids.set(item.key, saved.id)
    }

    // Add distractor records across unrelated topics.
    for (let i = 0; i < 15; i += 1) {
      await memory.remember({
        owner: LOCAL_MEMORY_OWNER,
        scope: SCOPE,
        kind: 'fact',
        entity: `noise-${i}`,
        key: `item-${i}`,
        value: `Unrelated background memo number ${i} about cafeteria lunch menus.`,
        status: 'active',
        pinned: false,
        source: { sessionId: SessionId('bench-noise') },
      })
    }

    // Wait for background outbox embedding to complete.
    const deadlineAt = Date.now() + 5_000
    while (memory.stats(VIEW).outboxPending > 0 && Date.now() < deadlineAt) {
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    expect(memory.stats(VIEW).outboxPending).toBe(0)

    let hitsAt1 = 0
    let hitsAt3 = 0
    for (const item of cases) {
      const results = await memory.recall({ view: VIEW, text: item.query })
      const targetId = ids.get(item.key)!
      const rank = results.findIndex(r => r.id === targetId)
      if (rank === 0) hitsAt1 += 1
      if (rank >= 0 && rank < 3) hitsAt3 += 1
    }
    expect(hitsAt1 / cases.length).toBe(1)
    expect(hitsAt3 / cases.length).toBe(1)

    // Verify dual-channel RRF outranks single-channel hits cleanly.
    const rrf = reciprocalRankFusion([
      { ids: ['dual', 'lex-only'], weight: 0.55 },
      { ids: ['sem-only', 'dual'], weight: 0.45 },
    ])
    expect(rrf.get('dual')!).toBeGreaterThan(rrf.get('lex-only')!)
    expect(rrf.get('dual')!).toBeGreaterThan(rrf.get('sem-only')!)
  })

  it('answers bi-temporal state evolution queries accurately across superseding versions', async () => {
    const { memory } = await bootBench()
    const tJan = Date.parse('2026-01-10T00:00:00Z')
    const tJun = Date.parse('2026-06-15T00:00:00Z')
    const tNov = Date.parse('2026-11-20T00:00:00Z')

    const v1 = await memory.remember({
      owner: LOCAL_MEMORY_OWNER,
      scope: SCOPE,
      kind: 'decision',
      entity: 'embeddings',
      key: 'provider',
      value: 'Use local Ollama nomic-embed-text on port 11434.',
      status: 'active',
      pinned: false,
      occurredAt: tJan,
      source: { sessionId: SessionId('s-jan') },
    })
    const v2 = await memory.remember({
      owner: LOCAL_MEMORY_OWNER,
      scope: SCOPE,
      kind: 'decision',
      entity: 'embeddings',
      key: 'provider',
      value: 'Switch embeddings to remote gateway text-embedding-v4 (1024 dims).',
      status: 'active',
      pinned: false,
      occurredAt: tNov,
      source: { sessionId: SessionId('s-nov') },
    })

    // Querying in June returns v1; querying current returns v2; supersedes edge links v2 -> v1.
    const midYear = await memory.recall({ view: VIEW, text: 'embeddings provider', asOf: tJun })
    expect(midYear.map(r => r.id)).toEqual([v1.id])
    const current = await memory.recall({ view: VIEW, text: 'embeddings provider' })
    expect(current.map(r => r.id)).toEqual([v2.id])
    expect(memory.edges(VIEW, v2.id)).toEqual(expect.arrayContaining([
      expect.objectContaining({ fromId: v2.id, toId: v1.id, kind: 'supersedes' }),
    ]))
  })

  it('traverses 2-hop semantic dependency chains and keeps progressive-disclosure directory within budget', async () => {
    const { memory } = await bootBench()
    const root = await memory.remember({
      owner: LOCAL_MEMORY_OWNER,
      scope: SCOPE,
      kind: 'decision',
      entity: 'web-tools',
      key: 'access',
      value: 'Route web_search through BFF gateway.',
      status: 'active',
      pinned: true,
      source: { sessionId: SessionId('s-1') },
    })
    const mid = await memory.remember({
      owner: LOCAL_MEMORY_OWNER,
      scope: SCOPE,
      kind: 'constraint',
      entity: 'relay-policy',
      key: 'rpm',
      value: 'Gateway enforces 50 RPM per key.',
      status: 'active',
      pinned: false,
      source: { sessionId: SessionId('s-2') },
    })
    const leaf = await memory.remember({
      owner: LOCAL_MEMORY_OWNER,
      scope: SCOPE,
      kind: 'preference',
      entity: 'e2e-runner',
      key: 'concurrency',
      value: 'Keep real-API worker concurrency at 2.',
      status: 'active',
      pinned: false,
      source: { sessionId: SessionId('s-3') },
    })

    memory.link(VIEW, root.id, mid.id, 'depends_on')
    memory.link(VIEW, mid.id, leaf.id, 'supports')

    const twoHop = memory.related(VIEW, root.id, 2)
    expect(twoHop.map(r => ({ id: r.record.id, depth: r.depth, via: r.via }))).toEqual([
      { id: mid.id, depth: 1, via: 'depends_on' },
      { id: leaf.id, depth: 2, via: 'supports' },
    ])

    // Seed 60 additional active memories and verify directory stays strictly within a 2000-byte budget.
    for (let i = 0; i < 60; i += 1) {
      await memory.remember({
        owner: LOCAL_MEMORY_OWNER,
        scope: SCOPE,
        kind: 'fact',
        entity: `module-${i}`,
        key: `rule-${i}`,
        value: `Standing architectural fact number ${i} verified across sessions.`,
        status: 'active',
        pinned: false,
        source: { sessionId: SessionId('s-bulk') },
      })
    }
    const entries = memory.directory(VIEW, 2000)
    const lineBytes = entries.reduce((sum, entry) => sum + Buffer.byteLength(entry.line, 'utf8'), 0)
    expect(entries.length).toBeGreaterThan(0)
    expect(entries.length).toBeLessThan(63)
    expect(lineBytes).toBeLessThanOrEqual(2000)
    // Pinned record always appears first in the directory.
    expect(entries[0]?.id).toBe(root.id)
  })
})
