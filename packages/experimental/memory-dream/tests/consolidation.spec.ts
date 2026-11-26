/** Worklist policy, plan application, window collection, rendering, and backfill helpers. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SessionId } from '@tomato/session'
import type { MemoryService } from '@tomato/experimental-memory'
import type { MemoryView } from '@tomato/experimental-memory'
import { buildWorklist } from '../src/worklist.ts'
import { applyPlan } from '../src/apply.ts'
import { assembleSummaryChains, collectWindowSessions } from '../src/collect.ts'
import { renderChunk } from '../src/render.ts'
import { formatSummaryChain } from '../src/backfill.ts'
import { chunkWorklist } from '../src/chunk.ts'
import type { DreamPlan, DreamTarget } from '../src/types.ts'
import { cleanup, harness, seedRepeatedFact } from './harness.ts'

afterEach(cleanup)

/** An empty plan with the given operations. */
function plan(overrides: Partial<DreamPlan> = {}): DreamPlan {
  return {
    merges: [],
    proposals: [],
    promotions: [],
    pins: [],
    unpins: [],
    prunes: [],
    notes: [],
    ...overrides,
  }
}

/** Workspace scope of a test view. */
function workspaceScope(view: MemoryView) {
  const workspace = view.workspace
  if (workspace === undefined) throw new Error('view has no workspace')
  return { kind: 'workspace' as const, workspaceId: workspace.id, path: workspace.path }
}

/** Write one active workspace record. */
async function remember(
  memory: MemoryService,
  view: MemoryView,
  fields: {
    entity: string
    key: string
    value: string
    kind?: 'preference' | 'constraint' | 'decision' | 'fact'
    profile?: boolean
  },
  status: 'active' | 'candidate' = 'active',
) {
  return await memory.remember({
    owner: view.owner,
    scope: fields.profile === true ? { kind: 'profile' } : workspaceScope(view),
    kind: fields.kind ?? 'preference',
    entity: fields.entity,
    key: fields.key,
    value: fields.value,
    status,
    pinned: false,
    source: { sessionId: SessionId('seed') },
  })
}

/** Write one observation episode in the test workspace. */
async function seedEpisode(
  memory: MemoryService,
  view: MemoryView,
  fields: {
    type: string
    facts?: readonly string[]
    fingerprint: string
    sessionId?: string
    kind?: 'observation' | 'summary'
    title?: string
  },
) {
  const workspace = view.workspace
  if (workspace === undefined) throw new Error('view has no workspace')
  return await memory.rememberEpisode({
    owner: view.owner,
    scope: { kind: 'project', workspaceId: workspace.id, path: workspace.path },
    kind: fields.kind ?? 'observation',
    type: fields.type,
    title: fields.title ?? `Step ${fields.fingerprint}`,
    narrative: 'Ran the build.',
    facts: fields.facts ?? [],
    concepts: ['build'],
    fingerprint: fields.fingerprint,
    source: { sessionId: SessionId(fields.sessionId ?? 'seed') },
  })
}

describe('buildWorklist failure policy', () => {
  it('never targets failure episodes or failure facts', async () => {
    const test = await harness()
    await seedRepeatedFact(test.memory, test.view, 'uses pnpm')
    await seedEpisode(test.memory, test.view, {
      type: 'failure',
      facts: ['failed: cannot edit a.ts'],
      fingerprint: 'failure-1',
    })
    await seedEpisode(test.memory, test.view, {
      type: 'failure',
      facts: ['failed: cannot edit a.ts'],
      fingerprint: 'failure-2',
    })
    await seedEpisode(test.memory, test.view, {
      type: 'command',
      facts: ['failed: sandbox denied the write'],
      fingerprint: 'observation-failed-1',
    })
    await seedEpisode(test.memory, test.view, {
      type: 'command',
      facts: ['failed: sandbox denied the write'],
      fingerprint: 'observation-failed-2',
    })

    const targets = buildWorklist(test.ctx, test.view)
    const summaries = targets.map(target => target.summary).join('\n')

    expect(targets.map(target => target.reason)).toEqual(['repeated-fact'])
    expect(summaries).toContain('uses pnpm')
    expect(summaries).not.toContain('failed:')
    expect(summaries).not.toContain('sandbox denied')
  })

  it('does not count one durable statement and one failure as a repetition', async () => {
    const test = await harness()
    await seedEpisode(test.memory, test.view, {
      type: 'command',
      facts: ['deploys from the release branch'],
      fingerprint: 'durable-1',
    })
    await seedEpisode(test.memory, test.view, {
      type: 'failure',
      facts: ['deploys from the release branch'],
      fingerprint: 'failure-only',
    })

    const targets = buildWorklist(test.ctx, test.view)

    expect(targets.filter(target => target.reason === 'repeated-fact')).toHaveLength(0)
  })

  it('skips episodes that already promoted their fact', async () => {
    const test = await harness({ config: { minNewEpisodes: 1 } })
    await seedEpisode(test.memory, test.view, {
      type: 'command',
      facts: ['the test command is pnpm run test'],
      fingerprint: 'promotable-1',
      sessionId: 'session-a',
    })
    await seedEpisode(test.memory, test.view, {
      type: 'command',
      facts: ['the test command is pnpm run test now'],
      fingerprint: 'promotable-2',
      sessionId: 'session-b',
    })
    const promoted = await test.memory.promote(test.view)
    expect(promoted.length).toBeGreaterThan(0)

    const targets = buildWorklist(test.ctx, test.view)

    expect(targets.filter(target => target.reason === 'repeated-fact')).toHaveLength(0)
  })
})

describe('buildWorklist targets', () => {
  it('reports duplicate clusters and identity conflicts', async () => {
    const test = await harness()
    const first = await remember(test.memory, test.view, {
      entity: 'user',
      key: 'reply-tone',
      value: 'Short direct replies please',
    })
    const second = await remember(test.memory, test.view, {
      entity: 'user',
      key: 'tone-reply',
      value: 'Short direct replies please now',
    })

    const targets = buildWorklist(test.ctx, test.view)
    const duplicate = targets.find(target => target.reason === 'duplicate-cluster')
    const conflict = targets.find(target => target.reason === 'identity-conflict')

    expect([...(duplicate?.recordIds ?? [])].sort()).toEqual([first.id, second.id].sort())
    expect([`dup-${first.id}`, `dup-${second.id}`]).toContain(duplicate?.id)
    expect([...(conflict?.recordIds ?? [])].sort()).toEqual([first.id, second.id].sort())
    expect([`conflict-${first.id}-${second.id}`, `conflict-${second.id}-${first.id}`]).toContain(conflict?.id)
  })

  it('reports stale candidates only below the ageing threshold', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const test = await harness()
    const candidate = await remember(test.memory, test.view, {
      entity: 'build',
      key: 'ci-command',
      value: 'pnpm run test',
    }, 'candidate')
    vi.setSystemTime(new Date('2026-01-03T00:00:00Z'))

    const stale = buildWorklist(test.ctx, test.view, {
      maxPinnedRecords: 20,
      staleCandidateDays: 1,
      minRepeatedFactEvidence: 2,
    })
    expect(stale.map(target => target.id)).toContain(`stale-${candidate.id}`)

    const fresh = buildWorklist(test.ctx, test.view, {
      maxPinnedRecords: 20,
      staleCandidateDays: 30,
      minRepeatedFactEvidence: 2,
    })
    expect(fresh.map(target => target.id)).not.toContain(`stale-${candidate.id}`)
  })

  it('reports the pin list over its budget', async () => {
    const test = await harness()
    const first = await remember(test.memory, test.view, { entity: 'build', key: 'first', value: 'pnpm build first' })
    const second = await remember(test.memory, test.view, { entity: 'build', key: 'second', value: 'pnpm build second' })
    expect(await test.memory.setPinned(test.view, first.id, true)).toBeDefined()
    expect(await test.memory.setPinned(test.view, second.id, true)).toBeDefined()

    const targets = buildWorklist(test.ctx, test.view, {
      maxPinnedRecords: 1,
      staleCandidateDays: 30,
      minRepeatedFactEvidence: 2,
    })
    const pinned = targets.find(target => target.reason === 'pinned-over-budget')

    expect([...(pinned?.recordIds ?? [])].sort()).toEqual([first.id, second.id].sort())
    expect(pinned?.summary).toContain('exceeds budget of 1')
  })
})

describe('applyPlan', () => {
  it('reports every operation kind without touching the store', async () => {
    const test = await harness()
    const record = await remember(test.memory, test.view, { entity: 'user', key: 'tone', value: 'Short replies' })
    const queued = plan({
      merges: [{ kind: 'merge', keepId: record.id, dropIds: ['other'], reason: 'same fact' }],
      proposals: [{ kind: 'proposal', targetId: record.id, value: 'Even shorter', reason: 'newer', evidence: [record.id] }],
      promotions: [{ kind: 'promote', episodeIds: ['episode-1'], entity: 'build', key: 'ci', value: 'pnpm test', reason: 'repeated' }],
      pins: [record.id],
      unpins: [record.id],
      prunes: [record.id],
    })

    const results = await applyPlan(test.ctx, test.view, queued, 'report', test.session.id)

    expect(results.map(result => result.status)).toEqual([
      'reported', 'reported', 'reported', 'reported', 'reported', 'reported',
    ])
    expect(results.map(result => result.detail)).toEqual([
      '[report] would merge 1 records into ' + record.id,
      `[report] would propose replacing ${record.id}`,
      '[report] would promote 1 episodes into a candidate record',
      `[report] would pin ${record.id}`,
      `[report] would unpin ${record.id}`,
      `[report] would prune candidate ${record.id}`,
    ])
    expect(test.memory.list(test.view)).toHaveLength(1)
  })

  it('stores proposals as candidates and refuses a missing target', async () => {
    const test = await harness()
    const record = await remember(test.memory, test.view, { entity: 'user', key: 'tone', value: 'Short replies' })
    const queued = plan({
      proposals: [
        { kind: 'proposal', targetId: record.id, value: 'Even shorter', reason: 'newer', evidence: [record.id] },
        { kind: 'proposal', targetId: 'missing', value: 'Other', reason: 'newer', evidence: ['missing'] },
      ],
    })

    const results = await applyPlan(test.ctx, test.view, queued, 'candidates', test.session.id)

    expect(results[0]!.status).toBe('applied')
    expect(results[1]!.status).toBe('rejected')
    expect(results[1]!.detail).toBe('target not found')
    const candidates = test.memory.list(test.view).filter(entry => entry.status === 'candidate')
    expect(candidates).toHaveLength(1)
    expect(candidates[0]!.proposalFor).toBe(record.id)
  })

  it('stores a promotion as a candidate and marks its source episodes', async () => {
    const test = await harness()
    const episode = await seedEpisode(test.memory, test.view, {
      type: 'command',
      facts: ['the test command is pnpm run test'],
      fingerprint: 'promotion-evidence',
    })
    const queued = plan({
      promotions: [
        { kind: 'promote', episodeIds: [episode.id], entity: 'build', key: 'ci', value: 'pnpm run test', reason: 'repeated' },
      ],
    })

    const results = await applyPlan(test.ctx, test.view, queued, 'candidates', test.session.id)

    expect(results[0]!.status).toBe('applied')
    expect(results[0]!.detail).toContain('linked 1 source episodes')
    const stored = test.memory.list(test.view).filter(entry => entry.status === 'candidate')
    expect(stored[0]!.entity).toBe('build')
    expect(stored[0]!.kind).toBe('constraint')
    expect(test.memory.listEpisodes(test.view)[0]!.promotedTo).toBe(stored[0]!.id)
  })

  it('links source episodes to an identical existing record without a new write', async () => {
    const test = await harness()
    const episode = await seedEpisode(test.memory, test.view, {
      type: 'command',
      facts: ['the test command is pnpm run test'],
      fingerprint: 'repeat-evidence',
    })
    const existing = await remember(test.memory, test.view, {
      entity: 'build', key: 'ci', value: 'pnpm run test', kind: 'constraint',
    }, 'candidate')
    const before = test.memory.list(test.view).length
    const queued = plan({
      promotions: [
        { kind: 'promote', episodeIds: [episode.id], entity: 'build', key: 'ci', value: 'pnpm run test', reason: 'repeated' },
      ],
    })

    const results = await applyPlan(test.ctx, test.view, queued, 'candidates', test.session.id)

    expect(results[0]!.status).toBe('applied')
    expect(results[0]!.detail).toBe(`already stated by ${existing.id}; linked 1 source episodes`)
    expect(test.memory.list(test.view)).toHaveLength(before)
    expect(test.memory.listEpisodes(test.view)[0]!.promotedTo).toBe(existing.id)
  })

  it('supersedes a conflicting record when newer evidence states otherwise', async () => {
    const test = await harness()
    const base = 1_700_000_000_000
    const clock = vi.spyOn(Date, 'now').mockReturnValue(base)
    const existing = await remember(test.memory, test.view, {
      entity: 'user', key: 'fruit', value: 'I like eating watermelon', kind: 'preference',
    })
    clock.mockReturnValue(base + 10_000)
    const episode = await seedEpisode(test.memory, test.view, {
      type: 'command',
      facts: ['I do not like eating watermelon'],
      fingerprint: 'newer-fruit',
    })
    clock.mockRestore()
    const queued = plan({
      promotions: [
        { kind: 'promote', episodeIds: [episode.id], entity: 'user', key: 'fruit', value: 'I do not like eating watermelon', reason: 'newer preference' },
      ],
    })

    const results = await applyPlan(test.ctx, test.view, queued, 'full', test.session.id)

    expect(results[0]!.status).toBe('applied')
    expect(results[0]!.detail).toContain(`superseded ${existing.id} with newer evidence`)
    const current = test.memory.list(test.view).filter(record => record.entity === 'user' && record.key === 'fruit')
    expect(current).toHaveLength(1)
    expect(current[0]!.value).toBe('I do not like eating watermelon')
    expect(current[0]!.kind).toBe('preference')
    expect(current[0]!.status).toBe('candidate')
    expect(test.memory.listEpisodes(test.view)[0]!.promotedTo).toBe(current[0]!.id)
  })

  it('keeps a newer conflicting record and archives older evidence onto it', async () => {
    const test = await harness()
    const base = 1_700_000_000_000
    const clock = vi.spyOn(Date, 'now').mockReturnValue(base)
    const episode = await seedEpisode(test.memory, test.view, {
      type: 'command',
      facts: ['I like eating watermelon'],
      fingerprint: 'older-fruit',
    })
    clock.mockReturnValue(base + 10_000)
    const existing = await remember(test.memory, test.view, {
      entity: 'user', key: 'fruit', value: 'I do not like eating watermelon', kind: 'preference',
    })
    clock.mockRestore()
    const queued = plan({
      promotions: [
        { kind: 'promote', episodeIds: [episode.id], entity: 'user', key: 'fruit', value: 'I like eating watermelon', reason: 'stated preference' },
      ],
    })

    const results = await applyPlan(test.ctx, test.view, queued, 'full', test.session.id)

    expect(results[0]!.status).toBe('rejected')
    expect(results[0]!.detail).toBe(`newer record ${existing.id} already states otherwise; linked 1 stale episodes`)
    const current = test.memory.list(test.view).filter(record => record.entity === 'user' && record.key === 'fruit')
    expect(current).toHaveLength(1)
    expect(current[0]!.id).toBe(existing.id)
    expect(current[0]!.value).toBe('I do not like eating watermelon')
    expect(test.memory.listEpisodes(test.view)[0]!.promotedTo).toBe(existing.id)
  })

  it('stops resurfacing a promoted fact in the worklist', async () => {
    const test = await harness()
    await seedRepeatedFact(test.memory, test.view, 'the deploy artifact is a DMG')
    expect(buildWorklist(test.ctx, test.view).some(target => target.reason === 'repeated-fact')).toBe(true)
    const episodes = test.memory.listEpisodes(test.view)
    const queued = plan({
      promotions: [
        { kind: 'promote', episodeIds: episodes.map(episode => episode.id), entity: 'deploy', key: 'artifact', value: 'the deploy artifact is a DMG', reason: 'repeated' },
      ],
    })

    await applyPlan(test.ctx, test.view, queued, 'candidates', test.session.id)

    expect(buildWorklist(test.ctx, test.view).filter(target => target.reason === 'repeated-fact')).toHaveLength(0)
  })

  it('rejects a promotion the store already states under another attribute', async () => {
    const test = await harness()
    await remember(test.memory, test.view, {
      entity: 'build',
      key: 'ci-command',
      value: 'pnpm run test',
      kind: 'constraint',
    })
    const queued = plan({
      promotions: [
        { kind: 'promote', episodeIds: ['episode-1'], entity: 'build', key: 'ci', value: 'pnpm run test', reason: 'repeated' },
      ],
    })

    const results = await applyPlan(test.ctx, test.view, queued, 'candidates', test.session.id)

    expect(results[0]!.status).toBe('rejected')
    expect(results[0]!.detail).toBe('a stored record already states this')
  })

  it('rejects a promotion when the view has no workspace', async () => {
    const test = await harness()
    const profileView: MemoryView = { owner: test.view.owner }
    const queued = plan({
      promotions: [
        { kind: 'promote', episodeIds: ['episode-1'], entity: 'build', key: 'ci', value: 'pnpm run test', reason: 'repeated' },
      ],
    })

    const results = await applyPlan(test.ctx, profileView, queued, 'candidates', test.session.id)

    expect(results[0]!.status).toBe('rejected')
    expect(results[0]!.detail).toBe('this view has no workspace')
  })

  it('reports storage failures as failed operations', async () => {
    const test = await harness()
    const record = await remember(test.memory, test.view, { entity: 'user', key: 'tone', value: 'Short replies' })
    const queued = plan({
      proposals: [
        { kind: 'proposal', targetId: record.id, value: 'x'.repeat(1200), reason: 'too long', evidence: [record.id] },
      ],
      promotions: [
        { kind: 'promote', episodeIds: ['episode-1'], entity: 'build', key: 'ci', value: '   ', reason: 'blank' },
      ],
    })

    const results = await applyPlan(test.ctx, test.view, queued, 'candidates', test.session.id)

    expect(results[0]!.status).toBe('failed')
    expect(results[1]!.status).toBe('failed')
  })

  it('prunes candidates only, and pins or unpins existing records', async () => {
    const test = await harness()
    const active = await remember(test.memory, test.view, { entity: 'build', key: 'ci', value: 'pnpm run test' })
    const candidate = await remember(test.memory, test.view, {
      entity: 'build',
      key: 'lint',
      value: 'pnpm run lint',
    }, 'candidate')
    const queued = plan({
      prunes: [candidate.id, active.id, 'missing'],
      pins: [active.id, 'missing'],
      unpins: [active.id, 'missing'],
    })

    const results = await applyPlan(test.ctx, test.view, queued, 'candidates', test.session.id)

    expect(results.map(result => [result.op.kind, result.status])).toEqual([
      ['prune', 'applied'],
      ['prune', 'rejected'],
      ['prune', 'rejected'],
      ['pin', 'applied'],
      ['pin', 'rejected'],
      ['unpin', 'applied'],
      ['unpin', 'rejected'],
    ])
    expect(test.memory.list(test.view).find(entry => entry.id === candidate.id)).toBeUndefined()
    expect(test.memory.list(test.view).find(entry => entry.id === active.id)?.pinned).toBe(false)
  })

  it('merges only in full mode, dropping the redundant records', async () => {
    const test = await harness()
    const kept = await remember(test.memory, test.view, {
      entity: 'user',
      key: 'reply-tone',
      value: 'Short direct replies please',
    })
    const dropped = await remember(test.memory, test.view, {
      entity: 'user',
      key: 'tone-reply',
      value: 'Short direct replies please now',
    })
    const queued = plan({
      merges: [
        { kind: 'merge', keepId: kept.id, dropIds: [dropped.id], reason: 'same fact' },
        { kind: 'merge', keepId: kept.id, dropIds: ['missing'], reason: 'same fact' },
      ],
    })

    const dryRun = await applyPlan(test.ctx, test.view, queued, 'candidates', test.session.id)
    expect(dryRun).toEqual([])

    const applied = await applyPlan(test.ctx, test.view, queued, 'full', test.session.id)
    expect(applied.map(result => result.status)).toEqual(['applied', 'rejected'])
    expect(applied[1]!.detail).toBe('missing not found')
    expect(test.memory.list(test.view).find(entry => entry.id === dropped.id)).toBeUndefined()
  })
})

describe('collectWindowSessions', () => {
  it('filters by creation time and keeps only Sessions inside the workspace', async () => {
    const test = await harness()
    const workspace = test.view.workspace
    if (workspace === undefined) throw new Error('view has no workspace')
    const { cwd: _cwd, ...header } = test.session.header
    test.query.records = [
      { header: { ...header, id: SessionId('inside'), createdAt: 500, cwd: `${workspace.path}/sub` }, live: false, persisted: true },
      { header: { ...header, id: SessionId('outside'), createdAt: 500, cwd: '/other/project' }, live: false, persisted: true },
      { header: { ...header, id: SessionId('old'), createdAt: 100, cwd: workspace.path }, live: false, persisted: true },
      { header: { ...header, id: SessionId('dirless'), createdAt: 500 }, live: false, persisted: true },
    ]

    const sessions = await collectWindowSessions(test.ctx, test.view, 400)

    expect(sessions.map(session => session.sessionId)).toEqual(['inside'])
  })

  it('keeps every Session when the view has no workspace', async () => {
    const test = await harness()
    const { cwd: _cwd, ...header } = test.session.header
    test.query.records = [
      { header: { ...header, id: SessionId('a'), createdAt: 500 }, live: false, persisted: true },
      { header: { ...header, id: SessionId('b'), createdAt: 900 }, live: false, persisted: true },
      { header: { ...header, id: SessionId('c'), createdAt: 900 }, live: false, persisted: true },
    ]

    const sessions = await collectWindowSessions(test.ctx, { owner: test.view.owner }, 1000)

    expect(sessions).toEqual([])

    const all = await collectWindowSessions(test.ctx, { owner: test.view.owner }, 400)
    expect(all.map(session => session.sessionId)).toEqual(['a', 'b', 'c'])
    expect(all[2]!.cwd).toBeUndefined()
  })
})

describe('assembleSummaryChains', () => {
  it('groups summary episodes per Session in creation order and ignores everything else', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const test = await harness()
    const first = await seedEpisode(test.memory, test.view, {
      kind: 'summary', type: 'summary', facts: ['one fact'], fingerprint: 'summary-a', sessionId: 'session-a', title: 'First',
    })
    vi.setSystemTime(new Date('2026-01-01T01:00:00Z'))
    const second = await seedEpisode(test.memory, test.view, {
      kind: 'summary', type: 'summary', facts: [], fingerprint: 'summary-b', sessionId: 'session-a', title: 'Second',
    })
    await seedEpisode(test.memory, test.view, {
      type: 'command', facts: ['not a summary'], fingerprint: 'observation', sessionId: 'session-a',
    })
    await seedEpisode(test.memory, test.view, {
      kind: 'summary', type: 'summary', facts: [], fingerprint: 'summary-c', sessionId: 'session-other',
    })

    const chains = assembleSummaryChains(test.ctx, test.view, [
      { sessionId: 'session-a', createdAt: 1 },
      { sessionId: 'session-b', createdAt: 1 },
    ])

    const chain = chains.get('session-a')
    expect(chain?.summaries.map(summary => summary.title)).toEqual(['First', 'Second'])
    expect(chain?.totalChars).toBe(first.title.length + first.narrative.length + 'one fact'.length
      + second.title.length + second.narrative.length)
    expect(chains.get('session-b')?.summaries).toEqual([])
    expect(chains.size).toBe(2)
  })
})

describe('renderChunk', () => {
  it('renders records, bounded episode evidence, and summary context', async () => {
    const test = await harness()
    const record = await remember(test.memory, test.view, { entity: 'build', key: 'ci', value: 'pnpm run test' })
    expect(await test.memory.setPinned(test.view, record.id, true)).toBeDefined()
    const proposal = await remember(test.memory, test.view, { entity: 'build', key: 'lint', value: 'pnpm run lint' }, 'candidate')
    const episodes = []
    for (let index = 0; index < 6; index++) {
      episodes.push(await seedEpisode(test.memory, test.view, {
        type: 'command',
        facts: [`fact ${String(index)}`],
        fingerprint: `render-${String(index)}`,
      }))
    }
    const candidateWithProposal = await test.memory.remember({
      owner: test.view.owner,
      scope: workspaceScope(test.view),
      kind: 'preference',
      entity: 'user',
      key: 'reply-style',
      value: 'Even shorter',
      status: 'candidate',
      pinned: false,
      proposalFor: record.id,
      source: { sessionId: test.session.id },
    })
    const targets: DreamTarget[] = [
      {
        id: 'target-1',
        reason: 'repeated-fact',
        recordIds: [record.id, proposal.id, candidateWithProposal.id, 'missing-record'],
        episodeIds: [...episodes.map(episode => episode.id), 'missing-episode'],
        summary: 'Facts repeat across episodes.',
      },
    ]
    const chains = new Map([['session-a', {
      sessionId: 'session-a',
      summaries: [{ id: 's1', title: 'Tidy', narrative: 'Body', facts: ['fact'], createdAt: 1 }],
      totalChars: 4,
    }]])

    const rendered = renderChunk(test.ctx, test.view, targets, chains, 4000)
    const parsed = targets[0]!

    expect(rendered.input).toContain('## session summaries')
    expect(rendered.input).toContain('session=session-a')
    expect(rendered.input).toContain(`id=${record.id} kind=preference`)
    expect(rendered.input).toContain('pinned=yes')
    expect(rendered.input).toContain(`proposalFor=${record.id}`)
    expect(rendered.input).toContain('evidence episode=')
    expect(rendered.input.split('evidence episode=')).toHaveLength(6)
    expect(rendered.tokens).toBeGreaterThan(0)
    expect(parsed.episodeIds).toHaveLength(7)
  })

  it('stops at the token budget and reports the omitted targets', async () => {
    const test = await harness()
    const targets: DreamTarget[] = [
      { id: 'a', reason: 'duplicate-cluster', recordIds: [], episodeIds: [], summary: 'first target summary' },
      { id: 'b', reason: 'duplicate-cluster', recordIds: [], episodeIds: [], summary: 'second target summary' },
    ]

    const rendered = renderChunk(test.ctx, test.view, targets, new Map(), 4)

    expect(rendered.input).toContain('more targets omitted due to token budget')
  })
})

describe('formatSummaryChain', () => {
  it('renders one line per summary with its facts', () => {
    const chain = {
      sessionId: 'session-a',
      summaries: [
        { id: 's1', title: 'First', narrative: 'Body', facts: ['one', 'two'], createdAt: 0 },
        { id: 's2', title: 'Second', narrative: 'Body', facts: [], createdAt: 0 },
      ],
      totalChars: 10,
    }

    const text = formatSummaryChain(chain)

    expect(text).toContain('Session: session-a')
    expect(text).toContain('[1970-01-01] First')
    expect(text).toContain('facts: one; two')
    expect(text.split('facts: ')).toHaveLength(2)
  })
})

describe('chunkWorklist limits', () => {
  /** One target over the identifier list. */
  function targetOf(id: string, recordIds: readonly string[], summary = id): DreamTarget {
    return { id, reason: 'duplicate-cluster', recordIds, episodeIds: [], summary }
  }

  it('splits on the token budget as well as the target count', () => {
    const targets = [
      targetOf('a', ['r1'], 'short'),
      targetOf('b', ['r2'], 'x'.repeat(2000)),
    ]

    const chunks = chunkWorklist(targets, { maxTargetsPerChunk: 10, maxTokensPerChunk: 10 })

    expect(chunks).toHaveLength(2)
  })

  it('keeps one oversized component together', () => {
    const targets = [
      targetOf('a', ['r1']),
      targetOf('b', ['r1']),
    ]

    const chunks = chunkWorklist(targets, { maxTargetsPerChunk: 1, maxTokensPerChunk: 4000 })

    expect(chunks).toHaveLength(1)
    expect(chunks[0]!.targets).toHaveLength(2)
  })
})

describe('chunkWorklist empty input', () => {
  it('returns no chunk for an empty worklist', () => {
    expect(chunkWorklist([])).toEqual([])
  })
})
describe('buildWorklist conflict skips', () => {
  it('skips records of another kind or another scope kind', async () => {
    const test = await harness()
    await remember(test.memory, test.view, { entity: 'user', key: 'package-manager', value: 'pnpm' })
    await remember(test.memory, test.view, { entity: 'user', key: 'manager-package', value: 'npm', kind: 'constraint' })
    await remember(test.memory, test.view, {
      entity: 'user', key: 'package-manager', value: 'yarn', profile: true,
    })

    const targets = buildWorklist(test.ctx, test.view)

    expect(targets.filter(target => target.reason === 'identity-conflict')).toHaveLength(0)
  })

  it('skips a pair that states the same value', async () => {
    const test = await harness()
    await remember(test.memory, test.view, { entity: 'user', key: 'package-manager', value: 'pnpm workspace' })
    await remember(test.memory, test.view, { entity: 'user', key: 'manager-package', value: 'pnpm workspace' })

    const targets = buildWorklist(test.ctx, test.view)

    expect(targets.filter(target => target.reason === 'identity-conflict')).toHaveLength(0)
  })
})

describe('applyPlan storage failures', () => {
  it('reports a failed merge when the drop write fails', async () => {
    const test = await harness()
    const kept = await remember(test.memory, test.view, {
      entity: 'user', key: 'reply-tone', value: 'Short direct replies please',
    })
    const dropped = await remember(test.memory, test.view, {
      entity: 'user', key: 'tone-reply', value: 'Short direct replies please now',
    })
    const queued = plan({
      merges: [{ kind: 'merge', keepId: kept.id, dropIds: [dropped.id], reason: 'same fact' }],
    })

    test.pool.failNextWrites = 1
    const results = await applyPlan(test.ctx, test.view, queued, 'full', test.session.id)

    expect(results[0]!.status).toBe('failed')
    expect(results[0]!.detail).toContain('injected write failure')
  })

  it('reports a failed prune, pin, and unpin when the write fails', async () => {
    const test = await harness()
    const candidate = await remember(test.memory, test.view, {
      entity: 'build', key: 'lint', value: 'pnpm run lint',
    }, 'candidate')
    const active = await remember(test.memory, test.view, { entity: 'build', key: 'ci', value: 'pnpm run test' })
    const pinnedRecord = await remember(test.memory, test.view, { entity: 'build', key: 'release', value: 'pnpm run release' })
    expect(await test.memory.setPinned(test.view, pinnedRecord.id, true)).toBeDefined()

    test.pool.failNextWrites = 1
    const pruned = await applyPlan(test.ctx, test.view, plan({ prunes: [candidate.id] }), 'candidates', test.session.id)
    test.pool.failNextWrites = 1
    const pinned = await applyPlan(test.ctx, test.view, plan({ pins: [active.id] }), 'candidates', test.session.id)
    test.pool.failNextWrites = 1
    const unpinned = await applyPlan(test.ctx, test.view, plan({ unpins: [pinnedRecord.id] }), 'candidates', test.session.id)

    expect(pruned[0]!.status).toBe('failed')
    expect(pinned[0]!.status).toBe('failed')
    expect(unpinned[0]!.status).toBe('failed')
    expect(pinned[0]!.detail).toContain('injected write failure')
  })
})

describe('renderChunk variants', () => {
  it('skips a missing evidence episode and honours an empty summary chain', async () => {
    const test = await harness()
    const episode = await seedEpisode(test.memory, test.view, {
      type: 'command', facts: ['fact one'], fingerprint: 'render-missing',
    })
    const targets: DreamTarget[] = [
      {
        id: 'target-1',
        reason: 'repeated-fact',
        recordIds: [],
        episodeIds: ['missing-episode', episode.id],
        summary: 'Evidence repeats.',
      },
    ]
    const chains = new Map([['empty', { sessionId: 'empty', summaries: [], totalChars: 0 }]])

    const rendered = renderChunk(test.ctx, test.view, targets, chains, 4000)

    expect(rendered.input).toContain(`evidence episode=${episode.id}`)
    expect(rendered.input).not.toContain('missing-episode')
    expect(rendered.input).not.toContain('session=empty')
  })

  it('renders an evidence count on a repeated candidate', async () => {
    const test = await harness()
    const fields = { entity: 'user', key: 'reply-tone', value: 'Short direct replies please' }
    await remember(test.memory, test.view, fields, 'candidate')
    const repeated = await remember(test.memory, test.view, fields, 'candidate')
    const targets: DreamTarget[] = [
      { id: 'target-1', reason: 'stale-candidate', recordIds: [repeated.id], episodeIds: [], summary: 'Stale candidate.' },
    ]

    const rendered = renderChunk(test.ctx, test.view, targets, new Map(), 4000)

    expect(rendered.input).toContain('evidence=2')
  })
})
