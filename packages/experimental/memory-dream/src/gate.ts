/**
 * Five-gate cost-ordered cascade for automatic dreaming, scoped per `(owner, workspace)`:
 * 1. enabled flag (in-memory)
 * 2. in-process running check (in-memory)
 * 3. time interval since last successful consolidation (in-memory/state)
 * 4. scan throttle to avoid repeated session directory scans when time passed but activity did not (in-memory)
 * 5. activity threshold: `newSessions >= minNewSessions || newEpisodes >= minNewEpisodes`
 * 6. cross-process lock availability check
 * @module @tomato/memory-dream/gate
 */

import type { Context } from '@tomato/cordis'
import type {} from '@tomato/session-query'
import type { MemoryView } from '@tomato/experimental-memory'
import { inspectConsolidationLock } from './lock.ts'
import type { DreamGateStatus, DreamWorkspaceState } from './types.ts'

/** Parameters controlling the per-workspace gate evaluation. */
export interface GatePolicy {
  readonly enabled: boolean
  readonly minIntervalHours: number
  readonly minNewSessions: number
  readonly minNewEpisodes: number
  readonly scanThrottleMs: number
  readonly lockStaleMs: number
}

/** Inputs to one gate evaluation. */
export interface GateInput {
  readonly ctx: Context
  readonly view: MemoryView
  readonly state: DreamWorkspaceState
  readonly running: boolean
  readonly policy: GatePolicy
  readonly lastScanAt: number
  readonly lockPath?: string | undefined
  /** When true (for `/memory dream status`), evaluate activity and lock even if throttled/interval failed. */
  readonly inspectFull?: boolean | undefined
  readonly now?: number | undefined
  readonly signal?: AbortSignal | undefined
}

/** Result of evaluating the gate cascade, plus whether an activity scan occurred. */
export interface GateEvaluation {
  readonly status: DreamGateStatus
  readonly scanned: boolean
}

/**
 * Count sessions belonging to `workspacePath` whose creation time is strictly newer than `since`.
 * @param ctx - context carrying `ctx.sessionQuery`.
 * @param workspacePath - canonical workspace path.
 * @param since - epoch millisecond watermark.
 * @param signal - cancellation signal.
 * @returns count of matching sessions.
 */
export async function countWorkspaceSessionsSince(
  ctx: Context,
  workspacePath: string,
  since: number,
  signal?: AbortSignal,
): Promise<number> {
  const records = await ctx.sessionQuery.listSessions(signal)
  let count = 0
  for (const record of records) {
    if (record.header.createdAt <= since) continue
    const cwd = record.header.cwd
    if (cwd === undefined) continue
    if (cwd === workspacePath || cwd.startsWith(`${workspacePath}/`)) count += 1
  }
  return count
}

/**
 * Count episodes in `view` created strictly after `since`.
 * @param ctx - context carrying `ctx.memory`.
 * @param view - memory view for one `(owner, workspace)`.
 * @param since - epoch millisecond watermark.
 * @returns count of newer episodes.
 */
export function countWorkspaceEpisodesSince(
  ctx: Context,
  view: MemoryView,
  since: number,
): number {
  const episodes = ctx.memory.listEpisodes(view)
  let count = 0
  for (const episode of episodes) {
    if (episode.createdAt > since) count += 1
  }
  return count
}

/**
 * Evaluate the five-gate cascade for one workspace.
 * Fast-path callers (`inspectFull: false`) bail at the first failed cheap gate so
 * ordinary turns pay only in-memory checks; `/memory dream status` passes `inspectFull: true`
 * to display current session/episode counts and lock state regardless of which gate failed.
 * @param input - workspace view, persisted state, policy, and optional lock path.
 * @returns the gate status and whether an activity scan ran.
 */
export async function evaluateDreamGates(input: GateInput): Promise<GateEvaluation> {
  const { ctx, view, state, running, policy, lastScanAt, lockPath, inspectFull = false, signal } = input
  const now = input.now ?? Date.now()
  const baseMeta = {
    enabled: policy.enabled,
    lastRunAt: state.lastRunAt,
    hoursSinceLastRun: state.lastRunAt > 0 ? (now - state.lastRunAt) / 3_600_000 : Number.POSITIVE_INFINITY,
    ...state.lastSummary === undefined ? {} : { lastSummary: state.lastSummary },
    ...state.lastMutations === undefined ? {} : { lastMutations: state.lastMutations },
  }

  if (view.workspace === undefined) {
    return {
      scanned: false,
      status: { ...baseMeta, due: false, reason: 'no-workspace', newSessions: 0, newEpisodes: 0, locked: false },
    }
  }

  if (view.disabled === true) {
    return {
      scanned: false,
      status: { ...baseMeta, due: false, reason: 'disabled', newSessions: 0, newEpisodes: 0, locked: false },
    }
  }

  const workspacePath = view.workspace.path
  const robotScoped = view.pathScoped === true
  const computeActivity = async (): Promise<{ newSessions: number; newEpisodes: number; locked: boolean }> => {
    const newEpisodes = countWorkspaceEpisodesSince(ctx, view, state.watermark)
    // A robot namespace shares its directory with the project Sessions beside it,
    // so counting Sessions by path would let another run's work trigger this one.
    const newSessions = robotScoped ? 0 : await countWorkspaceSessionsSince(ctx, workspacePath, state.watermark, signal)
    const locked = lockPath === undefined
      ? false
      : (await inspectConsolidationLock(lockPath, { staleMs: policy.lockStaleMs, now: () => now })).locked
    return { newSessions, newEpisodes, locked }
  }

  if (!policy.enabled) {
    const extra = inspectFull ? await computeActivity() : { newSessions: 0, newEpisodes: 0, locked: false }
    return {
      scanned: inspectFull,
      status: { ...baseMeta, due: false, reason: 'disabled', ...extra },
    }
  }

  if (running) {
    const extra = inspectFull ? await computeActivity() : { newSessions: 0, newEpisodes: 0, locked: false }
    return {
      scanned: inspectFull,
      status: { ...baseMeta, due: false, reason: 'running', ...extra },
    }
  }

  // A partial window already knows it has work left, so it continues on the next
  // turn boundary instead of waiting for the interval and activity gates again.
  if (state.lastStatus === 'partial') {
    const extra = inspectFull ? await computeActivity() : { newSessions: 0, newEpisodes: 0, locked: false }
    return {
      scanned: inspectFull,
      status: { ...baseMeta, due: true, reason: 'due', ...extra },
    }
  }

  if (baseMeta.hoursSinceLastRun < policy.minIntervalHours) {
    const extra = inspectFull ? await computeActivity() : { newSessions: 0, newEpisodes: 0, locked: false }
    return {
      scanned: inspectFull,
      status: { ...baseMeta, due: false, reason: 'interval', ...extra },
    }
  }

  if (!inspectFull && lastScanAt > 0 && now - lastScanAt < policy.scanThrottleMs) {
    return {
      scanned: false,
      status: { ...baseMeta, due: false, reason: 'throttled', newSessions: 0, newEpisodes: 0, locked: false },
    }
  }

  const { newSessions, newEpisodes, locked } = await computeActivity()
  // One robot run is one conversation: the deployment-wide session and episode
  // thresholds would leave a robot consolidating only on an explicit request.
  // A single recorded episode is real work, so it is enough on its own.
  const minSessions = robotScoped ? 1 : policy.minNewSessions
  const minEpisodes = robotScoped ? 1 : policy.minNewEpisodes
  const enoughActivity = newSessions >= minSessions || newEpisodes >= minEpisodes
  if (!enoughActivity) {
    return {
      scanned: true,
      status: { ...baseMeta, due: false, reason: 'activity', newSessions, newEpisodes, locked },
    }
  }

  if (locked) {
    return {
      scanned: true,
      status: { ...baseMeta, due: false, reason: 'locked', newSessions, newEpisodes, locked: true },
    }
  }

  return {
    scanned: true,
    status: { ...baseMeta, due: true, reason: 'due', newSessions, newEpisodes, locked: false },
  }
}
