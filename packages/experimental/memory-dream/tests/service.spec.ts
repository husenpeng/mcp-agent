/** Idle-only scheduling, abort behavior, route resolution, and run reporting. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@tomato/cordis'
import { SessionId, SessionLogOffset } from '@tomato/session'
import MemoryDreamService, { DREAM_INTERRUPTED_REASON, resolveDreamLimits } from '../src/index.ts'
import { dreamCall } from '../src/call.ts'
import {
  HangingAdapter,
  GatedAdapter,
  TextAdapter,
  cleanup,
  fakeTimers,
  flush,
  harness,
  runRecords,
  seedRepeatedFact,
  settleArm,
  turn,
} from './harness.ts'
import type { GenerateOptions, StreamChunk } from '@tomato/llm'
import { LlmAdapter } from '@tomato/llm'

afterEach(cleanup)

describe('idle scheduling', () => {
  it('does not run before idleDelayMs', async () => {
    fakeTimers()
    const adapter = new TextAdapter('{}')
    const test = await harness({ adapter, config: { provider: 'test', model: 'm', minNewEpisodes: 1, idleDelayMs: 20000 } })
    await seedRepeatedFact(test.memory, test.view, 'uses pnpm')
    turn(test.session, 'start')
    turn(test.session, 'end')
    await settleArm()
    await vi.advanceTimersByTimeAsync(19_999)

    expect(adapter.requests).toHaveLength(0)
    expect(test.dream.getCursor().lastRunAt).toBe(0)
  })

  it('runs exactly once when idle and due', async () => {
    fakeTimers()
    const adapter = new TextAdapter('{}')
    const test = await harness({ adapter, config: { provider: 'test', model: 'm', minNewEpisodes: 1, idleDelayMs: 1000 } })
    await seedRepeatedFact(test.memory, test.view, 'uses pnpm')
    const run = vi.spyOn(test.dream, 'run')
    turn(test.session, 'start')
    turn(test.session, 'end')
    await settleArm()
    await vi.advanceTimersByTimeAsync(1000)

    expect(run).toHaveBeenCalledTimes(1)
    expect(test.dream.getCursor().lastRunAt).toBeGreaterThan(0)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('cancels the pending timer when a turn starts', async () => {
    fakeTimers()
    const adapter = new TextAdapter('{}')
    const test = await harness({ adapter, config: { provider: 'test', model: 'm', minNewEpisodes: 1, idleDelayMs: 1000 } })
    await seedRepeatedFact(test.memory, test.view, 'uses pnpm')
    turn(test.session, 'start')
    turn(test.session, 'end')
    await settleArm()
    await vi.advanceTimersByTimeAsync(500)
    turn(test.session, 'start')
    await vi.advanceTimersByTimeAsync(60_000)

    expect(adapter.requests).toHaveLength(0)
    expect(test.dream.getCursor().lastRunAt).toBe(0)
  })

  it('drops a pending arm when a turn starts before the view resolves', async () => {
    fakeTimers()
    const adapter = new TextAdapter('{}')
    const test = await harness({ adapter, config: { provider: 'test', model: 'm', minNewEpisodes: 1, idleDelayMs: 1000 } })
    await seedRepeatedFact(test.memory, test.view, 'uses pnpm')
    turn(test.session, 'start')
    turn(test.session, 'end')
    turn(test.session, 'start')
    await flush()
    await vi.advanceTimersByTimeAsync(60_000)

    expect(vi.getTimerCount()).toBe(0)
    expect(adapter.requests).toHaveLength(0)
  })

  it('keeps the timer cancelled while another turn is still in flight', async () => {
    fakeTimers()
    const adapter = new TextAdapter('{}')
    const test = await harness({ adapter, config: { provider: 'test', model: 'm', minNewEpisodes: 1, idleDelayMs: 1000 } })
    await seedRepeatedFact(test.memory, test.view, 'uses pnpm')
    turn(test.session, 'start')
    turn(test.session, 'start')
    turn(test.session, 'end')
    await flush()
    await vi.advanceTimersByTimeAsync(60_000)

    expect(vi.getTimerCount()).toBe(0)
    expect(adapter.requests).toHaveLength(0)
  })

  it('does not arm for a session whose project directory is gone', async () => {
    fakeTimers()
    const test = await harness({ config: { provider: 'test', model: 'm', minNewEpisodes: 1, idleDelayMs: 1000 } })
    const orphan = test.ctx.sessions.create(SessionId('orphan-session'), { meta: { cwd: '/nonexistent/memory-dream-workspace' } })
    turn(orphan, 'start')
    turn(orphan, 'end')
    await vi.advanceTimersByTimeAsync(60_000)

    expect(vi.getTimerCount()).toBe(0)
  })

  it('aborts the in-flight model call when a turn starts and keeps the cursor', async () => {
    fakeTimers()
    const adapter = new HangingAdapter()
    const test = await harness({ adapter, config: { provider: 'test', model: 'm', minNewEpisodes: 1, idleDelayMs: 1000 } })
    await seedRepeatedFact(test.memory, test.view, 'uses pnpm')
    const run = vi.spyOn(test.dream, 'run')
    turn(test.session, 'start')
    turn(test.session, 'end')
    await settleArm()
    await vi.advanceTimersByTimeAsync(1000)
    await adapter.started.promise
    expect(test.dream.isRunning).toBe(true)

    turn(test.session, 'start')
    const outcome = await run.mock.results[0]!.value as Awaited<ReturnType<typeof test.dream.run>>

    expect(outcome.status).toBe('skipped')
    expect(outcome.reason).toBe(DREAM_INTERRUPTED_REASON)
    expect(test.dream.getCursor().lastRunAt).toBe(0)
    expect(test.dream.isRunning).toBe(false)
    expect(runRecords(test.session)).toHaveLength(1)
  })

  it('clears the timer on disposal', async () => {
    fakeTimers()
    const adapter = new TextAdapter('{}')
    const test = await harness({ adapter, config: { provider: 'test', model: 'm', minNewEpisodes: 1, idleDelayMs: 1000 } })
    await seedRepeatedFact(test.memory, test.view, 'uses pnpm')
    turn(test.session, 'start')
    turn(test.session, 'end')
    await settleArm()
    expect(vi.getTimerCount()).toBeGreaterThan(0)

    await test.dreamFiber.dispose()
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(adapter.requests).toHaveLength(0)
  })
})

describe('manual runs', () => {
  it('runs while a turn is in flight and reports dry-run operations', async () => {
    const adapter = new TextAdapter('{}')
    const test = await harness({ adapter, config: { provider: 'test', model: 'm', minNewEpisodes: 1 } })
    const workspace = test.view.workspace
    if (workspace === undefined) throw new Error('view has no workspace')
    const scope = { kind: 'workspace' as const, workspaceId: workspace.id, path: workspace.path }
    const first = await test.memory.remember({
      owner: test.view.owner, scope, kind: 'preference', entity: 'user', key: 'reply-tone',
      value: 'Short direct replies please', status: 'active', pinned: false,
      source: { sessionId: test.session.id },
    })
    const second = await test.memory.remember({
      owner: test.view.owner, scope, kind: 'preference', entity: 'user', key: 'tone-reply',
      value: 'Short direct replies please now', status: 'active', pinned: false,
      source: { sessionId: test.session.id },
    })
    adapter.reply = JSON.stringify({
      pins: [second.id],
      notes: ['Pinned one record.'],
    })
    await test.memory.rememberEpisode({
      owner: test.view.owner,
      scope: { kind: 'project', workspaceId: workspace.id, path: workspace.path },
      kind: 'observation', type: 'command', title: 'Build', narrative: 'Ran the build.',
      facts: ['uses pnpm'], concepts: ['build'], fingerprint: 'manual-1',
      source: { sessionId: test.session.id },
    })
    turn(test.session, 'start')

    const outcome = await test.dream.run(test.session, test.view)

    expect(outcome.status).toBe('completed')
    expect(outcome.notes).toContain('Pinned one record.')
    expect(outcome.opResults).toEqual([
      { op: { kind: 'pin', ids: [second.id] }, status: 'reported', detail: `[report] would pin ${second.id}` },
    ])
    expect(adapter.requests).toHaveLength(1)
    expect(runRecords(test.session)).toHaveLength(1)
    expect(first.id).not.toBe(second.id)
  })

  it('refuses a second run while one is in progress', async () => {
    const adapter = new GatedAdapter()
    const test = await harness({ adapter, config: { provider: 'test', model: 'm', minNewEpisodes: 1 } })
    await seedRepeatedFact(test.memory, test.view, 'uses pnpm')
    turn(test.session, 'start')
    const first = test.dream.run(test.session, test.view)
    await adapter.started.promise
    expect(test.dream.isRunning).toBe(true)
    const second = await test.dream.run(test.session, test.view)
    expect(second.status).toBe('skipped')
    expect(second.reason).toBe('already running')

    adapter.release.resolve(true)
    const outcome = await first
    expect(outcome.status).toBe('completed')
    expect(test.dream.isRunning).toBe(false)
  })

  it('answers not-due states from the configuration and run history', async () => {
    const test = await harness({ config: { provider: 'test', model: 'm', minNewEpisodes: 1, minIntervalHours: 24 } })
    await seedRepeatedFact(test.memory, test.view, 'uses pnpm')

    expect(test.dream.isDue(test.view)).toBe(true)
    await test.dream.run(test.session, test.view)
    expect(test.dream.isDue(test.view)).toBe(false)
  })

  it('refuses an automatic run when dreaming is disabled', async () => {
    const test = await harness({ config: { provider: 'test', model: 'm', minNewEpisodes: 1, enabled: false } })
    await seedRepeatedFact(test.memory, test.view, 'uses pnpm')

    expect(test.dream.isDue(test.view)).toBe(false)
  })

  it('reports not-due while a run is in progress', async () => {
    const adapter = new GatedAdapter()
    const test = await harness({ adapter, config: { provider: 'test', model: 'm', minNewEpisodes: 1 } })
    await seedRepeatedFact(test.memory, test.view, 'uses pnpm')
    turn(test.session, 'start')
    const first = test.dream.run(test.session, test.view)
    await adapter.started.promise
    expect(test.dream.isDue(test.view)).toBe(false)

    adapter.release.resolve(true)
    await first
  })
})

describe('route resolution', () => {
  it("falls back to the session's latest request header", async () => {
    const adapter = new TextAdapter('{}')
    const test = await harness({ adapter, config: { minNewEpisodes: 1 } })
    test.session.append('request/header', {
      header: { config: { provider: 'test', model: 'header-model' } },
      reason: 'initial',
    })
    test.query.snapshots.set(String(test.session.id), {
      session: test.session.header,
      inheritedEventCount: SessionLogOffset(0),
      events: [...test.session.snapshotEvents()],
    })
    await seedRepeatedFact(test.memory, test.view, 'uses pnpm')

    const outcome = await test.dream.run(test.session, test.view)

    expect(outcome.status).toBe('completed')
    expect(outcome.modelRoute).toEqual({ provider: 'test', model: 'header-model' })
    expect(adapter.requests).toHaveLength(1)
  })

  it('skips a session with no model route', async () => {
    const adapter = new TextAdapter('{}')
    const test = await harness({ adapter, config: { minNewEpisodes: 1 } })
    test.query.snapshots.set(String(test.session.id), {
      session: test.session.header,
      inheritedEventCount: SessionLogOffset(0),
      events: [...test.session.snapshotEvents()],
    })

    const outcome = await test.dream.run(test.session, test.view)

    expect(outcome).toEqual({
      status: 'skipped',
      reason: 'no model route available',
      chunksProcessed: 0,
      chunksTotal: 0,
      targetsCovered: 0,
      targetsPending: 0,
      opResults: [],
      notes: [],
      inputTokens: 0,
      outputTokens: 0,
      modelRoute: { provider: 'memory', model: 'unavailable' },
    })
    expect(adapter.requests).toHaveLength(0)
  })
})

describe('run outcomes', () => {
  it('notes a reply that carries no valid plan', async () => {
    const adapter = new TextAdapter('not json')
    const test = await harness({ adapter, config: { provider: 'test', model: 'm', minNewEpisodes: 1 } })
    await seedRepeatedFact(test.memory, test.view, 'uses pnpm')

    const outcome = await test.dream.run(test.session, test.view)

    expect(outcome.status).toBe('completed')
    expect(outcome.notes).toEqual(['chunk 0: no valid JSON plan in reply'])
    expect(adapter.requests).toHaveLength(1)
  })

  it('keeps the notes of a zero-operation plan', async () => {
    const adapter = new TextAdapter('{"notes":["all evidence is one-off noise"]}')
    const test = await harness({ adapter, config: { provider: 'test', model: 'm', minNewEpisodes: 1 } })
    await seedRepeatedFact(test.memory, test.view, 'uses pnpm')

    const outcome = await test.dream.run(test.session, test.view)

    expect(outcome.status).toBe('completed')
    expect(outcome.notes).toEqual(['chunk 0: no operations planned', 'all evidence is one-off noise'])
  })

  it('counts every target in a processed chunk, not the chunk-size cap', async () => {
    const adapter = new TextAdapter('{}')
    const test = await harness({
      adapter,
      config: { provider: 'test', model: 'm', minNewEpisodes: 1, maxTargetsPerChunk: 1, maxChunksPerRun: 1 },
    })
    const workspace = test.view.workspace
    if (workspace === undefined) throw new Error('view has no workspace')
    const scope = { kind: 'workspace' as const, workspaceId: workspace.id, path: workspace.path }
    // One record pair that is both a duplicate cluster and an identity conflict:
    // the shared records keep the two targets in a single connected chunk.
    await test.memory.remember({
      owner: test.view.owner, scope, kind: 'constraint', entity: 'dream-test', key: 'call-timeout-ms',
      value: 'The dream call timeout is 30000 milliseconds by default.',
      status: 'active', pinned: false, source: { sessionId: SessionId('seed') },
    })
    await test.memory.remember({
      owner: test.view.owner, scope, kind: 'constraint', entity: 'dream-test', key: 'call-timeout-limit-ms',
      value: 'The dream call timeout is 120000 milliseconds by default.',
      status: 'active', pinned: false, source: { sessionId: SessionId('seed') },
    })

    const outcome = await test.dream.run(test.session, test.view)

    expect(outcome.chunksTotal).toBe(1)
    expect(outcome.chunksProcessed).toBe(1)
    expect(outcome.targetsCovered).toBe(2)
    expect(outcome.targetsPending).toBe(0)
  })

  it('reports a truncated model reply as a failed run', async () => {
    class Truncating extends LlmAdapter {
      override async *stream(): AsyncIterable<StreamChunk> {
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: '{"pins":' } }
        yield { type: 'finish', reason: { kind: 'max-tokens' } }
      }
    }
    const test = await harness({ adapter: new Truncating(), config: { provider: 'test', model: 'm', minNewEpisodes: 1 } })
    await seedRepeatedFact(test.memory, test.view, 'uses pnpm')

    const outcome = await test.dream.run(test.session, test.view)

    expect(outcome.status).toBe('failed')
    expect(outcome.reason).toContain('max-tokens')
  })

  it('completes an empty worklist without calling the model', async () => {
    const adapter = new TextAdapter('{}')
    const test = await harness({ adapter, config: { provider: 'test', model: 'm', minNewEpisodes: 1 } })
    const workspace = test.view.workspace
    if (workspace === undefined) throw new Error('view has no workspace')
    await test.memory.rememberEpisode({
      owner: test.view.owner,
      scope: { kind: 'project', workspaceId: workspace.id, path: workspace.path },
      kind: 'summary',
      type: 'summary',
      title: 'Tidied the workspace',
      narrative: 'Nothing durable beyond what records already state.',
      facts: [],
      fingerprint: 'summary-1',
      source: { sessionId: test.session.id },
    })

    const outcome = await test.dream.run(test.session, test.view)

    expect(outcome.status).toBe('completed')
    expect(outcome.chunksTotal).toBe(0)
    expect(outcome.notes).toEqual([])
    expect(adapter.requests).toHaveLength(0)
    expect(test.dream.getCursor().lastRunAt).toBeGreaterThan(0)
  })

  it('continues from the saved chunk and records token usage', async () => {
    class UsageAdapter extends LlmAdapter {
      calls = 0
      override async *stream(): AsyncIterable<StreamChunk> {
        this.calls += 1
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: '{}' } }
        yield { type: 'usage', usage: { inputTokens: 11, outputTokens: 3, cacheReadTokens: 2 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }
    const adapter = new UsageAdapter()
    const test = await harness({
      adapter,
      config: { provider: 'test', model: 'm', minNewEpisodes: 1, maxChunksPerRun: 1, maxTargetsPerChunk: 1 },
    })
    await seedRepeatedFact(test.memory, test.view, 'uses pnpm')
    await seedRepeatedFact(test.memory, test.view, 'runs the linter')
    await seedRepeatedFact(test.memory, test.view, 'installs with pnpm')

    const first = await test.dream.run(test.session, test.view)
    expect(first.chunksTotal).toBeGreaterThan(1)
    expect(first.chunksProcessed).toBe(1)
    expect(first.targetsCovered).toBe(1)
    expect(first.targetsPending).toBe(2)
    expect(first.inputTokens).toBe(13)
    expect(first.outputTokens).toBe(3)
    expect(test.dream.getCursor().index).toBe(1)

    const second = await test.dream.run(test.session, test.view)
    expect(second.chunksProcessed).toBe(1)
    expect(test.dream.getCursor().index).toBe(2)

    const third = await test.dream.run(test.session, test.view)
    expect(third.chunksProcessed).toBe(1)
    expect(third.targetsCovered).toBe(1)
    expect(third.targetsPending).toBe(0)
    expect(test.dream.getCursor().index).toBe(0)
    expect(adapter.calls).toBe(3)
  })
})

describe('resolveDreamLimits', () => {
  it('applies the documented defaults when a field is absent', () => {
    const limits = resolveDreamLimits({})
    expect(limits).toEqual({
      idleDelayMs: 20000,
      maxTokens: 1500,
      maxTokensPerChunk: 4000,
      timeoutMs: 30000,
      maxTargetsPerChunk: 12,
      maxPlanOps: 12,
      maxChunksPerRun: 1,
      minIntervalHours: 24,
      minNewEpisodes: 8,
      staleCandidateDays: 30,
      minRepeatedFactEvidence: 2,
      pinnedBudget: 20,
      maxChainChars: 10000,
      safetyTokens: 500,
    })
  })

  it('reads Loader-published volatile references', () => {
    const limits = resolveDreamLimits({
      idleDelayMs: { get: () => 5000 },
      maxTokens: { get: () => 999 },
      enabled: { get: () => false },
    })
    expect(limits.idleDelayMs).toBe(5000)
    expect(limits.maxTokens).toBe(999)
  })
})

describe('configuration', () => {
  it('rejects a route that names only one half', () => {
    expect(() => new MemoryDreamService(new Context(), { provider: 'test' }))
      .toThrow('memory-dream: provider and model must be supplied together')
  })
})

describe('run records', () => {
  it('logs the rendered input, replies, and bounded outcome', async () => {
    const reply = JSON.stringify({ notes: ['Nothing to change.'] })
    const adapter = new TextAdapter(reply)
    const test = await harness({ adapter, config: { provider: 'test', model: 'm', minNewEpisodes: 1 } })
    await seedRepeatedFact(test.memory, test.view, 'uses pnpm')

    await test.dream.run(test.session, test.view)

    const records = runRecords(test.session)
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({
      route: { provider: 'test', model: 'm' },
      replies: [reply],
      maxTokens: 1500,
    })
    expect(records[0]!.input).toContain('## target:')
    expect(records[0]!.outcome.status).toBe('completed')
  })
})

describe('model failures', () => {
  it('reports a provider error finish as a failed run with its reason', async () => {
    class Erroring extends LlmAdapter {
      override async *stream(): AsyncIterable<StreamChunk> {
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'finish', reason: { kind: 'error', failure: { message: 'provider exploded', code: 'UNKNOWN' } } }
      }
    }
    const test = await harness({ adapter: new Erroring(), config: { provider: 'test', model: 'm', minNewEpisodes: 1 } })
    await seedRepeatedFact(test.memory, test.view, 'uses pnpm')

    const outcome = await test.dream.run(test.session, test.view)

    expect(outcome.status).toBe('failed')
    expect(outcome.reason).toBe('provider exploded')
  })

  it('reports a deadline as a failed run', async () => {
    class Slow extends LlmAdapter {
      override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
        await new Promise((_resolve, reject) => {
          const signal = options.signal
          if (signal === undefined) return
          signal.addEventListener('abort', () => { reject(signal.reason as Error) }, { once: true })
        })
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }
    fakeTimers()
    const test = await harness({
      adapter: new Slow(),
      config: { provider: 'test', model: 'm', minNewEpisodes: 1, timeoutMs: 5000 },
    })
    await seedRepeatedFact(test.memory, test.view, 'uses pnpm')

    const pending = test.dream.run(test.session, test.view)
    await vi.advanceTimersByTimeAsync(5000)
    const outcome = await pending

    expect(outcome.status).toBe('failed')
    expect(outcome.reason).toBeDefined()
  })
})
describe('lookups that cannot produce a view', () => {
  it('does not arm when no account can read memory', async () => {
    fakeTimers()
    const test = await harness({ config: { minNewEpisodes: 1, idleDelayMs: 1000 } })
    vi.spyOn(test.memory, 'accessOf').mockResolvedValueOnce({ kind: 'sign-in-required' })
    turn(test.session, 'start')
    turn(test.session, 'end')
    await flush()
    await vi.advanceTimersByTimeAsync(60_000)

    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not arm when the view lookup throws', async () => {
    fakeTimers()
    const test = await harness({ config: { minNewEpisodes: 1, idleDelayMs: 1000 } })
    vi.spyOn(test.memory, 'accessOf').mockRejectedValueOnce(new Error('storage unavailable'))
    turn(test.session, 'start')
    turn(test.session, 'end')
    await flush()
    await vi.advanceTimersByTimeAsync(60_000)

    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('idle tick guards', () => {
  it('skips a run that is no longer due', async () => {
    fakeTimers()
    const adapter = new TextAdapter('{}')
    const test = await harness({ adapter, config: { provider: 'test', model: 'm', minNewEpisodes: 1, idleDelayMs: 500 } })
    await seedRepeatedFact(test.memory, test.view, 'uses pnpm')
    turn(test.session, 'start')
    turn(test.session, 'end')
    await settleArm()
    await vi.advanceTimersByTimeAsync(500)
    expect(adapter.requests).toHaveLength(1)

    turn(test.session, 'start')
    turn(test.session, 'end')
    await settleArm()
    await vi.advanceTimersByTimeAsync(500)

    expect(adapter.requests).toHaveLength(1)
  })

  it('contains a run that throws instead of leaving an unhandled rejection', async () => {
    fakeTimers()
    const test = await harness({ config: { provider: 'test', model: 'm', minNewEpisodes: 1, idleDelayMs: 500 } })
    await seedRepeatedFact(test.memory, test.view, 'uses pnpm')
    vi.spyOn(test.dream, 'run').mockRejectedValueOnce(new Error('consolidation crashed'))
    turn(test.session, 'start')
    turn(test.session, 'end')
    await settleArm()
    await vi.advanceTimersByTimeAsync(500)
    await flush()

    expect(test.dream.getCursor().lastRunAt).toBe(0)
  })
})

describe('dreamCall', () => {
  /** Minimal call options over the harness context. */
  function options(overrides: Partial<Parameters<typeof dreamCall>[1]> = {}) {
    return {
      provider: 'test',
      model: 'm',
      maxTokens: 500,
      timeoutMs: 5000,
      input: 'consolidate',
      knownIds: new Set<string>(),
      maxPlanOps: 5,
      signal: new AbortController().signal,
      ...overrides,
    }
  }

  it('reports a rejected prepare as a failed call', async () => {
    const test = await harness()
    vi.spyOn(test.ctx.llm, 'prepareCall').mockRejectedValueOnce(new Error('route missing'))

    const result = await dreamCall(test.ctx, options())

    expect(result).toMatchObject({ status: 'failed', reason: 'route missing' })
  })

  it('stringifies a rejection that is not an Error', async () => {
    const test = await harness()
    vi.spyOn(test.ctx.llm, 'prepareCall').mockRejectedValueOnce('boom')

    const result = await dreamCall(test.ctx, options())

    expect(result).toMatchObject({ status: 'failed', reason: 'boom' })
  })

  it('ignores non-text blocks and keeps the reply text', async () => {
    class Reasoned extends LlmAdapter {
      override async *stream(): AsyncIterable<StreamChunk> {
        yield { type: 'block-start', index: 0, blockType: 'reasoning' }
        yield { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'thinking' } }
        yield { type: 'block-start', index: 1, blockType: 'text' }
        yield { type: 'block-end', index: 1, block: { type: 'text', text: '{}' } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }
    const test = await harness({ adapter: new Reasoned() })

    const result = await dreamCall(test.ctx, options())

    expect(result.status).toBe('empty')
    expect(result).toMatchObject({ reply: '{}' })
  })

  it('records usage that carries no cached-input count', async () => {
    class UsageOnly extends LlmAdapter {
      override async *stream(): AsyncIterable<StreamChunk> {
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: '{}' } }
        yield { type: 'usage', usage: { inputTokens: 7, outputTokens: 2 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }
    const test = await harness({ adapter: new UsageOnly() })

    const result = await dreamCall(test.ctx, options())

    expect(result.status).toBe('empty')
    expect(result.usage).toEqual({ inputTokens: 7, outputTokens: 2 })
  })
})
