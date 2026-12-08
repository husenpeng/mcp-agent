/** File-based CAS lock and five-gate cascade tests. */
import { readFile, stat, utimes, writeFile } from 'node:fs/promises'
import { afterEach, describe, expect, it } from 'vitest'
import { SessionId } from '@tomato/session'
import {
  defaultIsPidAlive,
  inspectConsolidationLock,
  lockPathForKey,
  tryAcquireConsolidationLock,
} from '../src/lock.ts'
import {
  countWorkspaceEpisodesSince,
  countWorkspaceSessionsSince,
  evaluateDreamGates,
} from '../src/gate.ts'
import { INITIAL_WORKSPACE_STATE } from '../src/state.ts'
import { cleanup, harness, makeTempDir, seedEpisodes } from './harness.ts'

afterEach(cleanup)

describe('consolidation CAS lock', () => {
  it('acquires, commits timestamp, and clears PID body', async () => {
    const dir = await makeTempDir('dream-lock-')
    const path = lockPathForKey(dir, 'local|ws-1')

    const before = await inspectConsolidationLock(path, { staleMs: 60_000 })
    expect(before).toEqual({ locked: false, mtimeMs: 0 })

    const handle = await tryAcquireConsolidationLock(path, { staleMs: 60_000, pid: process.pid })
    expect(handle).toBeDefined()
    expect(handle!.priorMtimeMs).toBe(0)

    const held = await inspectConsolidationLock(path, { staleMs: 60_000 })
    expect(held.locked).toBe(true)
    expect(held.holderPid).toBe(process.pid)

    // Second contender fails while held by live PID.
    const blocked = await tryAcquireConsolidationLock(path, { staleMs: 60_000, pid: process.pid + 1 })
    expect(blocked).toBeUndefined()

    const stamped = Date.now() - 5_000
    await handle!.commit(stamped)
    // Calling commit twice is a no-op.
    await handle!.commit(stamped + 1_000)

    expect(await readFile(path, 'utf8')).toBe('')
    const after = await inspectConsolidationLock(path, { staleMs: 60_000 })
    expect(after.locked).toBe(false)
    expect(Math.abs(after.mtimeMs - stamped)).toBeLessThan(2000)
  })

  it('rolls back by deleting a brand-new lock or rewinding prior mtime', async () => {
    const dir = await makeTempDir('dream-lock-rb-')
    const path = lockPathForKey(dir, 'local|ws-rb')

    // First run had no prior file -> rollback deletes it.
    const first = await tryAcquireConsolidationLock(path, { staleMs: 60_000 })
    expect(first).toBeDefined()
    await first!.rollback()
    await first!.rollback() // idempotent
    await expect(stat(path)).rejects.toMatchObject({ code: 'ENOENT' })

    // Create a committed prior lock at a known earlier time.
    const prior = Date.now() - 86_400_000
    const second = await tryAcquireConsolidationLock(path, { staleMs: 60_000 })
    await second!.commit(prior)

    // Acquire and roll back -> mtime rewinds to prior and body is empty.
    const third = await tryAcquireConsolidationLock(path, { staleMs: 60_000 })
    expect(third).toBeDefined()
    await third!.rollback()
    expect(await readFile(path, 'utf8')).toBe('')
    const info = await stat(path)
    expect(Math.abs(info.mtimeMs - prior)).toBeLessThan(2000)
  })

  it('reclaims dead PIDs, stale locks, and malformed lock bodies', async () => {
    const dir = await makeTempDir('dream-lock-reclaim-')
    const path = lockPathForKey(dir, 'local|ws-reclaim')

    // Dead PID is reclaimed immediately.
    await writeFile(path, '999999\n', 'utf8')
    const dead = await inspectConsolidationLock(path, { staleMs: 60_000, isPidAlive: () => false })
    expect(dead.locked).toBe(false)

    // Live PID whose lock is older than staleMs is reclaimed.
    await writeFile(path, `${String(process.pid)}\n`, 'utf8')
    const oldTime = new Date(Date.now() - 120_000)
    await utimes(path, oldTime, oldTime)
    const stale = await inspectConsolidationLock(path, { staleMs: 60_000, isPidAlive: () => true })
    expect(stale.locked).toBe(false)

    // Malformed body is treated as unlocked.
    await writeFile(path, 'not-a-pid\n', 'utf8')
    const invalid = await inspectConsolidationLock(path, { staleMs: 60_000 })
    expect(invalid.locked).toBe(false)

    // Reacquire succeeds over unlocked file.
    const acquired = await tryAcquireConsolidationLock(path, { staleMs: 60_000 })
    expect(acquired).toBeDefined()
    await acquired!.rollback()
  })

  it('checks PID liveness safely for invalid, live, and dead PIDs', () => {
    expect(defaultIsPidAlive(0)).toBe(false)
    expect(defaultIsPidAlive(-1)).toBe(false)
    expect(defaultIsPidAlive(process.pid)).toBe(true)
    expect(defaultIsPidAlive(2_147_483_640)).toBe(false)
  })

  it('throws non-ENOENT inspection errors cleanly', async () => {
    const dir = await makeTempDir('dream-lock-err-')
    // Passing a directory path to readFile yields EISDIR.
    await expect(inspectConsolidationLock(dir, { staleMs: 60_000 })).rejects.toThrow()
  })
})

describe('five-gate cascade', () => {
  const basePolicy = {
    enabled: true,
    minIntervalHours: 24,
    minNewSessions: 5,
    minNewEpisodes: 8,
    scanThrottleMs: 600_000,
    lockStaleMs: 3_600_000,
  }

  it('checks disabled, running, interval, throttle, activity, and lock in cost order', async () => {
    const test = await harness({ config: { enabled: false } })
    const now = Date.now()

    // 1. no-workspace
    const noWs = await evaluateDreamGates({
      ctx: test.ctx,
      view: { owner: test.view.owner },
      state: INITIAL_WORKSPACE_STATE,
      running: false,
      policy: basePolicy,
      lastScanAt: 0,
      now,
    })
    expect(noWs.status.due).toBe(false)
    expect(noWs.status.reason).toBe('no-workspace')

    // A namespace that switched memory off never consolidates, even when the
    // deployment enables dreaming.
    const memoryOff = await evaluateDreamGates({
      ctx: test.ctx,
      view: { ...test.view, disabled: true },
      state: INITIAL_WORKSPACE_STATE,
      running: false,
      policy: basePolicy,
      lastScanAt: 0,
      inspectFull: true,
      now,
    })
    expect(memoryOff.status.reason).toBe('disabled')
    expect(memoryOff.scanned).toBe(false)

    // A partial window already knows it has work left: it continues at the next
    // turn boundary even though the interval and activity gates are unsatisfied.
    const partial = await evaluateDreamGates({
      ctx: test.ctx,
      view: test.view,
      state: { lastRunAt: now, watermark: 0, lastStatus: 'partial', lastSummary: 'x' },
      running: false,
      policy: basePolicy,
      lastScanAt: 0,
      now,
    })
    expect(partial.status.due).toBe(true)

    // 2. disabled (fast path does not scan; inspectFull does)
    const disabled = await evaluateDreamGates({
      ctx: test.ctx,
      view: test.view,
      state: INITIAL_WORKSPACE_STATE,
      running: false,
      policy: { ...basePolicy, enabled: false },
      lastScanAt: 0,
      now,
    })
    expect(disabled.status.reason).toBe('disabled')
    expect(disabled.scanned).toBe(false)

    const disabledFull = await evaluateDreamGates({
      ctx: test.ctx,
      view: test.view,
      state: { lastRunAt: now - 3_600_000, watermark: now - 3_600_000, lastSummary: 'ok', lastMutations: 2 },
      running: false,
      policy: { ...basePolicy, enabled: false },
      lastScanAt: 0,
      inspectFull: true,
      now,
    })
    expect(disabledFull.scanned).toBe(true)
    expect(disabledFull.status.lastSummary).toBe('ok')

    // 3. running (fast path and full)
    const runningFast = await evaluateDreamGates({
      ctx: test.ctx,
      view: test.view,
      state: INITIAL_WORKSPACE_STATE,
      running: true,
      policy: basePolicy,
      lastScanAt: 0,
      now,
    })
    expect(runningFast.scanned).toBe(false)

    const running = await evaluateDreamGates({
      ctx: test.ctx,
      view: test.view,
      state: INITIAL_WORKSPACE_STATE,
      running: true,
      policy: basePolicy,
      lastScanAt: 0,
      inspectFull: true,
      now,
    })
    expect(running.status.reason).toBe('running')
    expect(running.scanned).toBe(true)

    // 4. interval not elapsed (fast and full)
    const recent = await evaluateDreamGates({
      ctx: test.ctx,
      view: test.view,
      state: { lastRunAt: now - 3_600_000, watermark: now - 3_600_000 },
      running: false,
      policy: basePolicy,
      lastScanAt: 0,
      now,
    })
    expect(recent.status.reason).toBe('interval')
    expect(recent.scanned).toBe(false)

    const recentFull = await evaluateDreamGates({
      ctx: test.ctx,
      view: test.view,
      state: { lastRunAt: now - 3_600_000, watermark: now - 3_600_000 },
      running: false,
      policy: basePolicy,
      lastScanAt: 0,
      inspectFull: true,
      now,
    })
    expect(recentFull.scanned).toBe(true)

    // 5. throttled when time passed but scanned recently
    const throttled = await evaluateDreamGates({
      ctx: test.ctx,
      view: test.view,
      state: INITIAL_WORKSPACE_STATE,
      running: false,
      policy: basePolicy,
      lastScanAt: now - 60_000,
      now,
    })
    expect(throttled.status.reason).toBe('throttled')
    expect(throttled.scanned).toBe(false)

    // 6. activity too low
    const lowActivity = await evaluateDreamGates({
      ctx: test.ctx,
      view: test.view,
      state: INITIAL_WORKSPACE_STATE,
      running: false,
      policy: basePolicy,
      lastScanAt: 0,
      now,
    })
    expect(lowActivity.status.reason).toBe('activity')
    expect(lowActivity.scanned).toBe(true)

    // 7. activity satisfied via episodes OR sessions
    await seedEpisodes(test.memory, test.view, 8)
    const lockPath = lockPathForKey(test.lockDir!, 'test-lock')
    const held = await tryAcquireConsolidationLock(lockPath, { staleMs: 60_000 })
    const locked = await evaluateDreamGates({
      ctx: test.ctx,
      view: test.view,
      state: INITIAL_WORKSPACE_STATE,
      running: false,
      policy: basePolicy,
      lastScanAt: 0,
      lockPath,
      now,
    })
    expect(locked.status.due).toBe(false)
    expect(locked.status.reason).toBe('locked')
    expect(locked.status.locked).toBe(true)
    await held!.rollback()

    // 8. unlocked -> due!
    const due = await evaluateDreamGates({
      ctx: test.ctx,
      view: test.view,
      state: INITIAL_WORKSPACE_STATE,
      running: false,
      policy: basePolicy,
      lastScanAt: 0,
      lockPath,
      now,
    })
    expect(due.status.due).toBe(true)
    expect(due.status.reason).toBe('due')
    expect(due.status.newEpisodes).toBe(8)
  })

  it('satisfies activity gate by new sessions alone and counts workspace prefixes accurately', async () => {
    const test = await harness({ config: { enabled: false } })
    const now = Date.now()
    test.query.records = [
      { header: { id: SessionId('s1'), createdAt: now - 1000, cwd: test.view.workspace!.path, version: 4, isSeeded: false }, live: false, persisted: true },
      { header: { id: SessionId('s2'), createdAt: now - 900, cwd: `${test.view.workspace!.path}/sub`, version: 4, isSeeded: false }, live: false, persisted: true },
      { header: { id: SessionId('s3'), createdAt: now - 800, cwd: `${test.view.workspace!.path}-other`, version: 4, isSeeded: false }, live: false, persisted: true },
      { header: { id: SessionId('s4'), createdAt: now - 700, version: 4, isSeeded: false }, live: false, persisted: true },
      { header: { id: SessionId('s5'), createdAt: 100, cwd: test.view.workspace!.path, version: 4, isSeeded: false }, live: false, persisted: true },
    ]
    expect(await countWorkspaceSessionsSince(test.ctx, test.view.workspace!.path, 500)).toBe(2)
    expect(countWorkspaceEpisodesSince(test.ctx, test.view, 0)).toBe(0)

    const result = await evaluateDreamGates({
      ctx: test.ctx,
      view: test.view,
      state: { lastRunAt: 0, watermark: 500 },
      running: false,
      policy: { ...basePolicy, minNewSessions: 2, minNewEpisodes: 100 },
      lastScanAt: 0,
      now,
    })
    expect(result.status.due).toBe(true)
    expect(result.status.newSessions).toBe(2)
  })

  it('treats one robot episode as enough activity and ignores Sessions beside it', async () => {
    const test = await harness({ config: { enabled: false } })
    const now = Date.now()
    const robotView = { ...test.view, pathScoped: true }
    await seedEpisodes(test.memory, robotView, 1)
    // Another Session in the same directory belongs to the project scope, not to
    // this robot; it must not be what makes the robot consolidate.
    test.query.records = [
      { header: { id: SessionId('p1'), createdAt: now - 1000, cwd: test.view.workspace!.path, version: 4, isSeeded: false }, live: false, persisted: true },
    ]

    const result = await evaluateDreamGates({
      ctx: test.ctx,
      view: robotView,
      state: INITIAL_WORKSPACE_STATE,
      running: false,
      policy: basePolicy,
      lastScanAt: 0,
      now,
    })
    expect(result.status.due).toBe(true)
    expect(result.status.newEpisodes).toBe(1)
    expect(result.status.newSessions).toBe(0)
  })
})
