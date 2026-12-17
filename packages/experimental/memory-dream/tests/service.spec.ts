/** Background four-phase agent loop, scheduling, per-workspace isolation, notices, and migration. */
import { stat } from 'node:fs/promises'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@tomato/cordis'
import { SessionId, SessionLogOffset } from '@tomato/session'
import MemoryDreamService, { formatDreamNotice, lockPathForKey, resolveDreamLimits, workspaceStateKey } from '../src/index.ts'
import {
  ScriptedDreamAdapter,
  cleanup,
  flush,
  harness,
  makeTempDir,
  runRecords,
  seedEpisodes,
  turn,
} from './harness.ts'

afterEach(cleanup)

describe('MemoryDreamService configuration & helpers', () => {
  it('rejects half-configured provider/model route', () => {
    expect(() => new MemoryDreamService(new Context(), { provider: 'test' }))
      .toThrow('memory-dream: provider and model must be supplied together')
    expect(() => new MemoryDreamService(new Context(), { model: 'm' }))
      .toThrow('memory-dream: provider and model must be supplied together')
  })

  it('resolves limits with defaults and explicit overrides', () => {
    const defaults = resolveDreamLimits({})
    expect(defaults).toMatchObject({
      enabled: true,
      applyMode: 'full',
      minIntervalHours: 24,
      minNewSessions: 5,
      minNewEpisodes: 8,
      maxSteps: 12,
      maxTokensPerStep: 4096,
      maxTotalTokens: 100_000,
      robotMaxTotalTokens: 60_000,
    })
    const custom = resolveDreamLimits({ enabled: false, applyMode: 'report', maxSteps: 5 })
    expect(custom.enabled).toBe(false)
    expect(custom.applyMode).toBe('report')
    expect(custom.maxSteps).toBe(5)
  })

  it('formats background notice only when mutations were applied', () => {
    expect(formatDreamNotice({
      status: 'completed', applyMode: 'full', steps: 1, toolCalls: 0,
      mutations: [], summary: 'Nothing changed.', inputTokens: 10, outputTokens: 5,
      modelRoute: { provider: 'test', model: 'm' },
    })).toBeUndefined()

    const text = formatDreamNotice({
      status: 'completed', applyMode: 'full', steps: 2, toolCalls: 4,
      mutations: [
        { kind: 'save', status: 'applied', detail: 'saved' },
        { kind: 'confirm', status: 'applied', detail: 'confirmed' },
        { kind: 'delete', status: 'applied', detail: 'deleted' },
        { kind: 'pin', status: 'applied', detail: 'pinned' },
        { kind: 'delete', status: 'rejected', detail: 'missing' },
      ],
      summary: 'Merged duplicates.',
      inputTokens: 100, outputTokens: 50,
      modelRoute: { provider: 'test', model: 'm' },
    })
    expect(text).toContain('Dreaming improved 4 memories')
    expect(text).toContain('1 updated, 1 confirmed, 1 pruned, 1 re-indexed')
    expect(text).toContain('Merged duplicates.')
  })
})

describe('four-phase agent consolidation', () => {
  it('runs Orient -> Consolidate -> Summary end-to-end and logs v2 run record', async () => {
    const adapter = new ScriptedDreamAdapter([
      {
        toolCalls: [{ id: 'c1', name: 'dream_memory_overview', arguments: {} }],
        usage: { inputTokens: 200, outputTokens: 40, cacheReadTokens: 50 },
      },
      {
        toolCalls: [{
          id: 'c2',
          name: 'dream_memory_save',
          arguments: { scope: 'workspace', kind: 'decision', entity: 'db', key: 'driver', value: 'Use PostgreSQL 16 (decided 2026-12-01)', pinned: true },
        }],
        usage: { inputTokens: 300, outputTokens: 60 },
      },
      {
        text: 'Consolidated database driver decision and pinned it.',
        usage: { inputTokens: 350, outputTokens: 30 },
      },
    ])
    const test = await harness({ adapter, config: { provider: 'test', model: 'm', enabled: false } })
    const outcome = await test.dream.run(test.session, test.view, { manual: true })

    expect(outcome.status).toBe('completed')
    expect(outcome.steps).toBe(3)
    expect(outcome.toolCalls).toBe(2)
    // Uncached prompt tokens only: the first step's 50 cached reads are excluded.
    expect(outcome.inputTokens).toBe(850)
    expect(outcome.outputTokens).toBe(130)
    expect(outcome.mutations).toHaveLength(1)
    expect(outcome.mutations[0]?.status).toBe('applied')
    expect(outcome.summary).toContain('Consolidated database driver')

    const saved = test.memory.list(test.view).find(r => r.entity === 'db' && r.key === 'driver')
    expect(saved).toMatchObject({ status: 'active', pinned: true, value: 'Use PostgreSQL 16 (decided 2026-12-01)' })

    // Workspace state advanced and manual run posted no background notice.
    const state = test.dream.getWorkspaceState(test.view)
    expect(state.lastRunAt).toBeGreaterThan(0)
    expect(state.lastMutations).toBe(1)
    const records = runRecords(test.session)
    expect(records).toHaveLength(1)
    expect(records[0]!.version).toBe(2)
    expect(records[0]!.trace).toHaveLength(2)
    expect(test.session.snapshotEvents().filter(e => e.type === 'user/message')).toHaveLength(0)
  })

  it('respects report dry-run mode without advancing watermark or mutating memory', async () => {
    const adapter = new ScriptedDreamAdapter([
      { toolCalls: [{ id: 'c1', name: 'dream_memory_save', arguments: { scope: 'workspace', kind: 'fact', entity: 'x', key: 'y', value: 'z' } }] },
      { text: 'Would save 1 memory.' },
    ])
    const test = await harness({ adapter, config: { provider: 'test', model: 'm', enabled: false } })
    const outcome = await test.dream.run(test.session, test.view, { manual: true, applyMode: 'report' })

    expect(outcome.status).toBe('completed')
    expect(outcome.applyMode).toBe('report')
    expect(outcome.mutations[0]?.status).toBe('reported')
    expect(test.memory.list(test.view)).toHaveLength(0)
    expect(test.dream.getWorkspaceState(test.view).lastRunAt).toBe(0)
  })

  it('refuses a step whose prompt cannot fit the model window', async () => {
    // 500-token window against a system prompt and transcript far above it.
    const adapter = new ScriptedDreamAdapter([{ text: 'never sent' }], 500)
    const test = await harness({ adapter, config: { provider: 'test', model: 'm', enabled: false } })
    const outcome = await test.dream.run(test.session, test.view, { manual: true })
    expect(adapter.requests).toHaveLength(0)
    expect(outcome.status).toBe('completed')
    expect(outcome.steps).toBe(0)
    expect(outcome.exhausted).toBe(true)
    expect(outcome.summary).toContain('would not fit the model window')
  })

  it('keeps a run going when its transcript is re-sent as cached prefix reads', async () => {
    // The old accounting charged every cached re-read: 5_000 cached tokens per step
    // would have closed a 2_000-token budget after one step.
    const adapter = new ScriptedDreamAdapter([
      { toolCalls: [{ id: 'c1', name: 'dream_memory_overview', arguments: {} }], usage: { inputTokens: 200, outputTokens: 100, cacheReadTokens: 5000 } },
      { toolCalls: [{ id: 'c2', name: 'dream_memory_overview', arguments: {} }], usage: { inputTokens: 200, outputTokens: 100, cacheReadTokens: 5200 } },
      { text: 'Nothing left to merge.', usage: { inputTokens: 200, outputTokens: 100, cacheReadTokens: 5400 } },
    ], 200_000)
    const test = await harness({ adapter, config: { provider: 'test', model: 'm', enabled: false, maxTotalTokens: 2000 } })
    const outcome = await test.dream.run(test.session, test.view, { manual: true })
    expect(outcome.status).toBe('completed')
    expect(outcome.steps).toBe(3)
    expect(outcome.exhausted).toBeUndefined()
    expect(outcome.inputTokens).toBe(600)
    expect(outcome.outputTokens).toBe(300)
  })

  it('caps an agent namespace run by robotMaxTotalTokens even when maxTotalTokens is larger', async () => {
    const adapter = new ScriptedDreamAdapter([
      { toolCalls: [{ id: 'c1', name: 'dream_memory_overview', arguments: {} }], usage: { inputTokens: 1500, outputTokens: 600 } },
      { text: 'Should not reach step 2' },
    ])
    const test = await harness({
      adapter,
      config: { provider: 'test', model: 'm', enabled: false, maxTotalTokens: 100_000, robotMaxTotalTokens: 2000 },
    })
    const robotView = { ...test.view, pathScoped: true }
    const outcome = await test.dream.run(test.session, robotView, { manual: true })
    expect(outcome.status).toBe('completed')
    expect(outcome.steps).toBe(1)
    expect(outcome.exhausted).toBe(true)
    expect(adapter.requests).toHaveLength(1)
  })

  it('keeps the watermark and releases the cooldown when budget exhaustion applied no mutations', async () => {
    const adapter = new ScriptedDreamAdapter([
      { toolCalls: [{ id: 'c1', name: 'dream_memory_overview', arguments: {} }], usage: { inputTokens: 1500, outputTokens: 600 } },
    ])
    const test = await harness({ adapter, config: { provider: 'test', model: 'm', enabled: false, maxTotalTokens: 2000 } })
    await seedEpisodes(test.memory, test.view, 3)

    const outcome = await test.dream.run(test.session, test.view, { manual: true })
    expect(outcome.status).toBe('completed')
    expect(outcome.exhausted).toBe(true)
    expect(outcome.mutations.filter(m => m.status === 'applied')).toHaveLength(0)

    const state = test.dream.getWorkspaceState(test.view)
    expect(state.watermark).toBe(0)
    expect(state.lastRunAt).toBe(0)
    expect(state.lastStatus).toBe('failed')
    expect(state.lastSummary).toContain('watermark kept')
    expect(state.lastMutations).toBe(0)
    const lockPath = lockPathForKey(test.lockDir!, workspaceStateKey(test.view)!)
    await expect(stat(lockPath)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('keeps profile-only exhausted runs free of workspace state writes', async () => {
    const adapter = new ScriptedDreamAdapter([
      { toolCalls: [{ id: 'c1', name: 'dream_memory_overview', arguments: {} }], usage: { inputTokens: 1500, outputTokens: 600 } },
    ])
    const test = await harness({ adapter, config: { provider: 'test', model: 'm', enabled: false, maxTotalTokens: 2000 } })
    const outcome = await test.dream.run(test.session, { owner: test.view.owner }, { manual: true })
    expect(outcome.status).toBe('completed')
    expect(outcome.exhausted).toBe(true)
    expect(test.dream.getWorkspaceState({ owner: test.view.owner })).toEqual({ lastRunAt: 0, watermark: 0 })
  })

  it('advances the watermark when an exhausted run still applied mutations', async () => {
    const adapter = new ScriptedDreamAdapter([
      {
        toolCalls: [{
          id: 'c1',
          name: 'dream_memory_save',
          arguments: { scope: 'workspace', kind: 'fact', entity: 'ci', key: 'node', value: 'Requires Node 24.9+' },
        }],
        usage: { inputTokens: 1500, outputTokens: 600 },
      },
    ])
    const test = await harness({ adapter, config: { provider: 'test', model: 'm', enabled: false, maxTotalTokens: 2000 } })
    await seedEpisodes(test.memory, test.view, 2)
    const outcome = await test.dream.run(test.session, test.view, { manual: true })
    expect(outcome.status).toBe('completed')
    expect(outcome.exhausted).toBe(true)
    expect(outcome.mutations.filter(m => m.status === 'applied')).toHaveLength(1)
    const state = test.dream.getWorkspaceState(test.view)
    expect(state.lastStatus).toBe('partial')
    expect(state.watermark).toBeGreaterThan(0)
    expect(state.lastMutations).toBe(1)
  })

  it('marks a window partial and keeps the watermark at the unit boundary', async () => {
    const adapter = new ScriptedDreamAdapter([
      { toolCalls: [{ id: 'c1', name: 'dream_memory_overview', arguments: {} }] },
      { text: 'done' },
    ])
    const test = await harness({ adapter, config: { provider: 'test', model: 'm', enabled: false } })
    await seedEpisodes(test.memory, test.view, 20)
    const outcome = await test.dream.run(test.session, test.view, { manual: true })
    expect(outcome.status).toBe('completed')
    const state = test.dream.getWorkspaceState(test.view)
    expect(state.lastStatus).toBe('partial')
    expect(state.lastSummary).toContain('more episodes wait for the next unit')
    expect(state.watermark).toBeGreaterThan(0)
  })

  it('stops cleanly at token budget and step limit', async () => {
    const budgetAdapter = new ScriptedDreamAdapter([
      { toolCalls: [{ id: 'c1', name: 'dream_memory_overview', arguments: {} }], usage: { inputTokens: 1500, outputTokens: 600 } },
      { text: 'Should not reach step 2' },
    ])
    const test1 = await harness({ adapter: budgetAdapter, config: { provider: 'test', model: 'm', enabled: false, maxTotalTokens: 2000 } })
    const out1 = await test1.dream.run(test1.session, test1.view, { manual: true })
    expect(out1.status).toBe('completed')
    expect(out1.steps).toBe(1)
    expect(out1.summary).toContain('token budget')
    expect(out1.exhausted).toBe(true)
    // The run stopped on its budget, so the window it did not finish stays inside
    // the next activity scan instead of being marked consolidated.
    expect(test1.dream.getWorkspaceState(test1.view).watermark).toBe(0)

    const budgetWithTextAdapter = new ScriptedDreamAdapter([
      { text: 'Partial budget note', toolCalls: [{ id: 'c1', name: 'dream_memory_overview', arguments: {} }], usage: { inputTokens: 1500, outputTokens: 600 } },
    ])
    const test1b = await harness({ adapter: budgetWithTextAdapter, config: { provider: 'test', model: 'm', enabled: false, maxTotalTokens: 2000 } })
    const out1b = await test1b.dream.run(test1b.session, test1b.view, { manual: true })
    expect(out1b.summary).toBe('Partial budget note')

    const stepAdapter = new ScriptedDreamAdapter([
      { toolCalls: [{ id: 'c1', name: 'dream_memory_overview', arguments: {} }] },
      { toolCalls: [{ id: 'c2', name: 'dream_memory_overview', arguments: {} }] },
    ])
    const test2 = await harness({ adapter: stepAdapter, config: { provider: 'test', model: 'm', enabled: false, maxSteps: 2 } })
    const out2 = await test2.dream.run(test2.session, test2.view, { manual: true })
    expect(out2.status).toBe('completed')
    expect(out2.steps).toBe(2)
    expect(out2.summary).toContain('step limit')

    const stepWithTextAdapter = new ScriptedDreamAdapter([
      { text: 'Step note', toolCalls: [{ id: 'c1', name: 'dream_memory_overview', arguments: {} }] },
    ])
    const test2b = await harness({ adapter: stepWithTextAdapter, config: { provider: 'test', model: 'm', enabled: false, maxSteps: 1 } })
    const out2b = await test2b.dream.run(test2b.session, test2b.view, { manual: true })
    expect(out2b.summary).toBe('Step note')
  })

  it('rolls back lock mtime on LLM error so the workspace stays due', async () => {
    const failAdapter = new ScriptedDreamAdapter([
      { finish: { kind: 'error', failure: { code: 'UPSTREAM', message: 'upstream 500' } } },
    ])
    const test = await harness({ adapter: failAdapter, config: { provider: 'test', model: 'm', enabled: false } })
    const outcome = await test.dream.run(test.session, test.view, { manual: true })

    expect(outcome.status).toBe('failed')
    expect(outcome.reason).toBe('upstream 500')
    expect(test.dream.getWorkspaceState(test.view).lastRunAt).toBe(0)
    expect(test.dream.getWorkspaceState(test.view).lastStatus).toBe('failed')

    const lockPath = lockPathForKey(test.lockDir!, workspaceStateKey(test.view)!)
    await expect(stat(lockPath)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('resolves model route from triggering session request header when config omits route', async () => {
    const adapter = new ScriptedDreamAdapter([
      { toolCalls: [{ id: 'c1', name: 'dream_memory_overview', arguments: {} }] },
      { text: 'All clean.' },
    ])
    const test = await harness({ adapter, config: { enabled: false } })

    // No request header -> skips cleanly.
    const skipped = await test.dream.run(test.session, test.view, { manual: true })
    expect(skipped.status).toBe('skipped')
    expect(skipped.reason).toBe('no model route available')

    // Populate request header on live session -> resolves route without explicit config.
    test.session.append('request/header', {
      header: {
        config: { provider: 'test', model: 'session-model' },
      },
      reason: 'initial',
    })
    test.query.snapshots.set(String(test.session.id), {
      session: { id: test.session.id, createdAt: Date.now(), cwd: test.directory, version: 4, isSeeded: false },
      inheritedEventCount: SessionLogOffset(0),
      events: [...test.session.snapshotEvents()],
    })

    const outcome = await test.dream.run(test.session, test.view, { manual: true })
    expect(outcome.status).toBe('completed')
    expect(outcome.modelRoute).toEqual({ provider: 'test', model: 'session-model' })
  })

  it('handles cancellation via signal and prevents concurrent runs for the same workspace', async () => {
    const hanging = new ScriptedDreamAdapter([{ hang: true }])
    const test = await harness({ adapter: hanging, config: { provider: 'test', model: 'm', enabled: false } })
    const controller = new AbortController()
    const first = test.dream.run(test.session, test.view, { manual: true, signal: controller.signal })
    await hanging.started.promise
    expect(test.dream.isRunning).toBe(true)
    expect(test.dream.isRunningFor(test.view)).toBe(true)

    const second = await test.dream.run(test.session, test.view, { manual: true })
    expect(second.status).toBe('skipped')
    expect(second.reason).toContain('already running')

    controller.abort(new Error('user cancelled'))
    const result = await first
    expect(result.status).toBe('skipped')
    expect(result.reason).toBe('cancelled')
    expect(test.dream.isRunning).toBe(false)
  })
})

describe('background scheduling & per-workspace isolation', () => {
  it('fires on turn/end in background, does not abort on turn/start, and posts lightweight notice', async () => {
    const adapter = new ScriptedDreamAdapter([
      {
        delayMs: 30,
        toolCalls: [{
          id: 'c1',
          name: 'dream_memory_save',
          arguments: { scope: 'workspace', kind: 'fact', entity: 'ci', key: 'node', value: 'Requires Node 24.9+' },
        }],
      },
      { text: 'Recorded Node version requirement.' },
    ])
    const test = await harness({
      adapter,
      config: { provider: 'test', model: 'm', enabled: true, minNewEpisodes: 2, minNewSessions: 10 },
    })
    await seedEpisodes(test.memory, test.view, 2)

    expect(await test.dream.isDue(test.view)).toBe(true)
    turn(test.session, 'start')
    turn(test.session, 'end')
    await adapter.started.promise

    // Starting a new user turn must NOT abort the background dream!
    turn(test.session, 'start')
    await flush(40)
    // Wait until background run settles.
    for (let i = 0; i < 40 && test.dream.isRunning; i++) {
      await new Promise(resolve => setTimeout(resolve, 10))
    }

    expect(test.dream.isRunning).toBe(false)
    expect(test.dream.getWorkspaceState(test.view).lastRunAt).toBeGreaterThan(0)
    const notices = test.session.snapshotEvents().filter(e => e.type === 'user/message')
    expect(notices).toHaveLength(1)
    expect(JSON.stringify(notices[0])).toContain('Dreaming improved 1 memories')
  })

  it('nudges a narrating model on step 1 and skips without consuming cooldown if no tool is ever called', async () => {
    // Recovers after step-1 narration nudge.
    const recovering = new ScriptedDreamAdapter([
      { text: "I'll start by orienting myself with the memory overview." },
      { toolCalls: [{ id: 'c1', name: 'dream_memory_overview', arguments: {} }] },
      { text: 'Memory already clean.' },
    ])
    const test1 = await harness({ adapter: recovering, config: { provider: 'test', model: 'm', enabled: false } })
    const out1 = await test1.dream.run(test1.session, test1.view, { manual: true })
    expect(out1.status).toBe('completed')
    expect(out1.toolCalls).toBe(1)
    expect(test1.dream.getWorkspaceState(test1.view).lastRunAt).toBeGreaterThan(0)

    // Still refuses to call tools after nudge -> skipped, lock rolled back, cooldown untouched.
    const stubborn = new ScriptedDreamAdapter([
      { text: "I'll start by orienting myself." },
      { text: 'Still just narrating.' },
    ])
    const test2 = await harness({ adapter: stubborn, config: { provider: 'test', model: 'm', enabled: false } })
    const out2 = await test2.dream.run(test2.session, test2.view, { manual: true })
    expect(out2.status).toBe('skipped')
    expect(out2.reason).toBe('no tool calls issued')
    expect(test2.dream.getWorkspaceState(test2.view).lastRunAt).toBe(0)
  })

  it('tracks consolidation gates independently per workspace', async () => {
    const adapter = new ScriptedDreamAdapter([
      { toolCalls: [{ id: 'c1', name: 'dream_memory_overview', arguments: {} }] },
      { text: 'Workspace A clean.' },
      { toolCalls: [{ id: 'c2', name: 'dream_memory_overview', arguments: {} }] },
      { text: 'Workspace B clean.' },
    ])
    const test = await harness({
      adapter,
      config: { provider: 'test', model: 'm', enabled: true, minNewEpisodes: 1, minIntervalHours: 24 },
    })
    const dirB = await makeTempDir('memory-dream-ws-b-')
    const sessionB = test.ctx.sessions.create(SessionId('dream-session-b'), { meta: { cwd: dirB } })
    const accessB = await test.memory.accessOf(sessionB)
    if (accessB.kind !== 'available') throw new Error('workspace B unavailable')

    await seedEpisodes(test.memory, test.view, 1)
    await seedEpisodes(test.memory, accessB.view, 1)

    // Run workspace A -> A enters cooldown, B remains due!
    const outA = await test.dream.run(test.session, test.view, { manual: true })
    expect(outA.status).toBe('completed')
    const statusA = await test.dream.getStatus(test.view)
    const statusB = await test.dream.getStatus(accessB.view)
    expect(statusA.due).toBe(false)
    expect(statusA.reason).toBe('interval')
    expect(statusB.due).toBe(true)
    expect(statusB.reason).toBe('due')
  })

  it('offers its live form to the settings service', async () => {
    const test = await harness({ config: { provider: 'test', model: 'm', enabled: false } })

    // The harness also mounts the memory service over the same stub, so every call it
    // received must be a real form presentation: `{}` over an owner with a disposer.
    expect(test.settingsConfigure).toHaveBeenCalled()
    for (const [presentation, owner] of test.settingsConfigure.mock.calls as [unknown, { dispose?: unknown }][]) {
      expect(presentation).toEqual({})
      expect(typeof owner.dispose).toBe('function')
    }

    // Unmounting the entry withdraws its form together with the fiber.
    await test.dreamFiber.dispose()
  })

  it('opens legacy v1 global-only tomato_memory_dreams storage without error', async () => {
    const test = await harness({ config: { provider: 'test', model: 'm', enabled: false } })
    // Dispose first service and reopen over the same pool.
    await test.dreamFiber.dispose()
    const fiber2 = await test.ctx.plugin(MemoryDreamService, { provider: 'test', model: 'm', enabled: false })
    expect(test.ctx.memoryDream.getCursor().lastRunAt).toBe(0)
    await fiber2.dispose()
  })

  it('aborts in-flight background consolidation cleanly on plugin disposal', async () => {
    const hanging = new ScriptedDreamAdapter([{ hang: true }])
    const test = await harness({
      adapter: hanging,
      config: { provider: 'test', model: 'm', enabled: true, minNewEpisodes: 1 },
    })
    await seedEpisodes(test.memory, test.view, 1)
    turn(test.session, 'end')
    await hanging.started.promise
    expect(test.dream.isRunning).toBe(true)

    const warn = vi.spyOn(test.ctx.logger, 'warn')
    await test.dreamFiber.dispose()
    expect(warn).not.toHaveBeenCalled()
  })

  it('covers edge paths: reasoningEffort, volatile config, pre-aborted signal, lock contention, profile-only run, and live header fallback', async () => {
    const adapter = new ScriptedDreamAdapter([
      { toolCalls: [{ id: 'c0', name: 'dream_memory_overview', arguments: {} }] },
      { text: '' }, // empty text with 0 mutations -> fallback summary
      { toolCalls: [{ id: 'c1', name: 'dream_memory_save', arguments: { scope: 'profile', kind: 'fact', entity: 'u', key: 'k', value: 'v' } }] },
      { text: '' }, // empty text with 1 mutation -> count fallback summary
      { finish: { kind: 'aborted', failure: { code: 'TIMEOUT', message: 'deadline exceeded' } } },
    ])
    const volatile = (v: unknown) => ({ get: () => v }) as never
    const test = await harness({
      adapter,
      withLockDir: false,
      config: {
        enabled: volatile(false),
        provider: volatile('test'),
        model: volatile('m'),
        reasoningEffort: volatile('low'),
      },
    })

    // Provide tomatoHomePath so resolveLockPath exercises the homePath branch.
    const lockHome = await makeTempDir('dream-home-')
    test.ctx.provide('tomatoHomePath' as never, ((...segments: string[]) => `${lockHome}/${segments.join('/')}`) as never)

    // Pre-aborted signal skips immediately.
    const aborted = new AbortController()
    aborted.abort()
    const preAborted = await test.dream.run(test.session, test.view, { manual: true, signal: aborted.signal })
    expect(preAborted.status).toBe('skipped')
    expect(preAborted.reason).toBe('cancelled')

    // Profile-only view (no workspace) works cleanly.
    expect(test.dream.getWorkspaceState({ owner: test.view.owner })).toEqual({ lastRunAt: 0, watermark: 0 })
    expect(workspaceStateKey({ owner: test.view.owner })).toBeUndefined()
    const profStatus = await test.dream.getStatus({ owner: test.view.owner })
    expect(profStatus.reason).toBe('no-workspace')

    const profRun1 = await test.dream.run(test.session, { owner: test.view.owner }, { manual: true })
    expect(profRun1.status).toBe('completed')
    expect(profRun1.summary).toContain('Memory already clean')

    const profRun2 = await test.dream.run(test.session, { owner: test.view.owner }, { manual: true })
    expect(profRun2.status).toBe('completed')
    expect(profRun2.summary).toContain('Completed 1 memory operation')

    // Non-cancelled abort finish reports failed (also exercise workspace-less failed state branch).
    const timedOut = await test.dream.run(test.session, { owner: test.view.owner }, { manual: true })
    expect(timedOut.status).toBe('failed')
    expect(timedOut.reason).toBe('deadline exceeded')

    // Background trigger when disabled does nothing.
    turn(test.session, 'end')
    await flush()

    // Lock held by another process skips run.
    const { tryAcquireConsolidationLock } = await import('../src/lock.ts')
    const lp = lockPathForKey(`${lockHome}/memory/locks`, workspaceStateKey(test.view)!)
    const other = await tryAcquireConsolidationLock(lp, { staleMs: 60_000 })
    const lockedOut = await test.dream.run(test.session, test.view, { manual: true })
    expect(lockedOut.status).toBe('skipped')
    expect(lockedOut.reason).toContain('lock held')
    await other!.rollback()

    // Format notice with empty summary.
    expect(formatDreamNotice({
      status: 'completed', applyMode: 'full', steps: 1, toolCalls: 1,
      mutations: [{ kind: 'save', status: 'applied', detail: 'ok' }],
      summary: '   ', inputTokens: 1, outputTokens: 1,
      modelRoute: { provider: 'test', model: 'm' },
    })).toBe('Dreaming improved 1 memories (1 updated)')

    // Session query snapshot without a request/header skips cleanly.
    const adapter2 = new ScriptedDreamAdapter([
      { toolCalls: [{ id: 'c-live', name: 'dream_memory_overview', arguments: {} }] },
      { text: 'ok' },
    ])
    const test2 = await harness({ adapter: adapter2, withLockDir: false, config: { enabled: true, minNewEpisodes: 100 } })
    test2.query.snapshots.set(String(test2.session.id), {
      session: { id: test2.session.id, createdAt: Date.now(), cwd: test2.directory, version: 4, isSeeded: false },
      inheritedEventCount: SessionLogOffset(0),
      events: [],
    })
    const noHeaderOut = await test2.dream.run(test2.session, test2.view, { manual: true })
    expect(noHeaderOut.status).toBe('skipped')
    expect(noHeaderOut.reason).toBe('no model route available')

    // Populate snapshot with a valid request/header for subsequent runs on test2.
    test2.session.append('request/header', { header: { config: { provider: 'test', model: 'live-m' } }, reason: 'initial' })
    test2.query.snapshots.set(String(test2.session.id), {
      session: { id: test2.session.id, createdAt: Date.now(), cwd: test2.directory, version: 4, isSeeded: false },
      inheritedEventCount: SessionLogOffset(0),
      events: [...test2.session.snapshotEvents()],
    })
    const liveOut = await test2.dream.run(test2.session, test2.view, { manual: true })
    expect(liveOut.status).toBe('completed')
    expect(liveOut.modelRoute.model).toBe('live-m')

    // Background trigger when not due records scan throttle and skips.
    turn(test2.session, 'end')
    await flush()
    // Background trigger when accessOf throws or returns no workspace is safely contained.
    vi.spyOn(test2.memory, 'accessOf').mockRejectedValueOnce(new Error('boom'))
    turn(test2.session, 'end')
    await flush()
    vi.spyOn(test2.memory, 'accessOf').mockResolvedValueOnce({ kind: 'sign-in-required' })
    turn(test2.session, 'end')
    await flush()
    vi.spyOn(test2.memory, 'accessOf').mockResolvedValueOnce({ kind: 'available', view: { owner: test2.view.owner } })
    turn(test2.session, 'end')
    await flush()

    // Throwing prepareCall inside run() is caught as failed.
    vi.spyOn(test2.ctx.llm, 'prepareCall').mockRejectedValueOnce(new Error('prepare boom'))
    const failRun = await test2.dream.run(test2.session, test2.view, { manual: true })
    expect(failRun.status).toBe('failed')
    expect(failRun.reason).toBe('prepare boom')

    // Throwing prepareCall with non-Error value and throwing during run setup.
    vi.spyOn(test2.ctx.llm, 'prepareCall').mockRejectedValueOnce('raw string err')
    const failStr = await test2.dream.run(test2.session, test2.view, { manual: true })
    expect(failStr.status).toBe('failed')
    expect(failStr.reason).toBe('raw string err')

    // Background run with zero mutations stays silent (no notice).
    const silentAdapter = new ScriptedDreamAdapter([{ text: 'All good.' }])
    const test3 = await harness({ adapter: silentAdapter, config: { provider: 'test', model: 'm', enabled: true, minNewEpisodes: 1 } })
    await seedEpisodes(test3.memory, test3.view, 1)
    turn(test3.session, 'end')
    await silentAdapter.started.promise
    await flush()
    expect(test3.session.snapshotEvents().filter(e => e.type === 'user/message')).toHaveLength(0)

    // Throwing inside maybeTriggerBackground logs warning cleanly.
    const warn = vi.spyOn(test3.ctx.logger, 'warn')
    vi.spyOn(test3.query, 'listSessions').mockRejectedValueOnce(new Error('list boom'))
    const test4 = await harness({ config: { provider: 'test', model: 'm', enabled: true, minNewEpisodes: 1 } })
    const warn4 = vi.spyOn(test4.ctx.logger, 'warn')
    vi.spyOn(test4.query, 'listSessions').mockRejectedValueOnce(new Error('list boom'))
    turn(test4.session, 'end')
    await flush()
    expect(warn4).toHaveBeenCalled()
    void warn

    // Throwing inside run() outer try (e.g., listSessions / resolveEffectiveRoute not caught or lock throw).
    const badLockDir = await makeTempDir('dream-bad-lock-')
    const test5 = await harness({ config: { provider: 'test', model: 'm', enabled: false, lockDir: `${badLockDir}/file-blocker` } })
    const { writeFile } = await import('node:fs/promises')
    await writeFile(`${badLockDir}/file-blocker`, 'not a dir', 'utf8')
    const lockErr = await test5.dream.run(test5.session, test5.view, { manual: true })
    expect(lockErr.status).toBe('failed')
  })
})
