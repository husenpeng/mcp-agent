/**
 * Memory dream: background four-phase memory consolidation agent modeled on
 * Claude Code AutoDream (Orient -> Gather -> Consolidate -> Prune & Index).
 *
 * Evaluates a cost-ordered five-gate cascade per `(owner, workspace)` at turn
 * boundaries, coordinates concurrent Host processes with a file-based CAS lock
 * (`mtime` = last consolidation timestamp, body = PID), runs a sandboxed
 * multi-step tool loop in the background without aborting on new user turns,
 * logs every run to the triggering Session, and posts a concise notice when
 * background consolidation modifies stored memories.
 * @module @tomato/memory-dream
 */

import { Context, Service } from '@tomato/cordis'
import type { Volatile } from '@tomato/cordis'
import { brandString } from '@tomato/branded'
import { boundContextSummary, createUserMessage, type ReasoningEffortId } from '@tomato/llm'
import type { Session, SessionEvent } from '@tomato/session'
import { appendPluginRecord } from '@tomato/session'
import type {} from '@tomato/session-query'
import type {} from '@tomato/settings'
import type { MemoryView } from '@tomato/experimental-memory'
import type { Domain } from '@tomato/storage-domain'
import z from '@tomato/schemastery'
import { dreamDomain, INITIAL_CURSOR, INITIAL_WORKSPACE_STATE, workspaceStateKey } from './state.ts'
import {
  lockPathForKey,
  tryAcquireConsolidationLock,
  type ConsolidationLockHandle,
} from './lock.ts'
import { evaluateDreamGates } from './gate.ts'
import { buildDreamSystemPrompt } from './prompt.ts'
import { planUnit } from './units.ts'
import { createDreamToolset } from './tools.ts'
import { runDreamAgent } from './agent.ts'
import type {
  ApplyMode,
  DreamCursor,
  DreamGateStatus,
  DreamOutcome,
  DreamRunOptions,
  DreamToolTrace,
  DreamWorkspaceState,
} from './types.ts'

export const name = 'memory-dream'
export const inject = ['memory', 'llm', 'sessionQuery', 'storageDomain']

export type * from './types.ts'
export { dreamDomain, INITIAL_CURSOR, INITIAL_WORKSPACE_STATE, dreamCursorSchema, dreamWorkspaceStateSchema, workspaceStateKey } from './state.ts'
export { defaultIsPidAlive, inspectConsolidationLock, lockPathForKey, tryAcquireConsolidationLock } from './lock.ts'
export type { ConsolidationLockHandle, ConsolidationLockOptions } from './lock.ts'
export { countWorkspaceEpisodesSince, countWorkspaceSessionsSince, evaluateDreamGates } from './gate.ts'
export type { GateEvaluation, GateInput, GatePolicy } from './gate.ts'
export { buildDreamSystemPrompt } from './prompt.ts'
export type { DreamPromptOptions } from './prompt.ts'
export { createDreamToolset, globToRegExp, MAX_TOOL_OUTPUT_CHARS } from './tools.ts'
export type { DreamToolOutcome, DreamToolset, DreamToolsetOptions } from './tools.ts'
export { runDreamAgent, MAX_SUMMARY_CHARS } from './agent.ts'
export type { DreamAgentOptions, DreamAgentResult } from './agent.ts'

declare module '@tomato/cordis' {
  interface Context {
    memoryDream: MemoryDreamService
  }
}

declare module '@tomato/llm' {
  interface LlmRequestPurposeMap {
    'memory-dream': true
  }
  interface MessageSourceMap {
    /** Dream consolidation request input or background notice.
     * @persistenceAttribution
     */
    'experimental-memory-dream': { kind: 'experimental-memory-dream' } & import('@tomato/llm').ContextFormed
  }
}

declare module '@tomato/session/types' {
  interface PluginRecordMap {
    /** One dream consolidation run: its route, prompt, tool trace, and outcome. */
    'plugin:memory-dream/run': DreamRunRecord
  }
}

/** Logged record of one dream run (format v2; historical v1 records remain readable in session logs). */
export interface DreamRunRecord {
  /** Schema tag for v2 multi-step agent runs. */
  readonly version: 2
  readonly route: { readonly provider: string; readonly model: string }
  readonly system: string
  readonly initialPrompt: string
  readonly trace: readonly DreamToolTrace[]
  readonly outcome: DreamOutcome
}

/** Read one field Loader publishes as a live reference or a direct caller passes plain. */
function current(value: number | Volatile<number | undefined> | undefined): number | undefined
function current(value: boolean | Volatile<boolean | undefined> | undefined): boolean | undefined
function current(value: string | Volatile<string | undefined> | undefined): string | undefined
function current(value: string | number | boolean | Volatile<string | number | boolean | undefined> | undefined) {
  return value === undefined || typeof value !== 'object' ? value : value.get()
}

/** Settings the Memory Dream bundle passes to this plugin. */
export interface Config {
  /** Whether automatic background consolidation is enabled. */
  enabled?: boolean | Volatile<boolean | undefined>
  /** `full` commits consolidations directly; `report` records dry-run intents without mutating memory. */
  applyMode?: string | Volatile<string | undefined>
  /** Explicit provider; must be paired with `model`. */
  provider?: string | Volatile<string | undefined>
  /** Explicit model; must be paired with `provider`. */
  model?: string | Volatile<string | undefined>
  /** Optional adapter-owned reasoning effort for dream calls. */
  reasoningEffort?: string | Volatile<string | undefined>
  /** Minimum hours between successful consolidations of the same workspace. */
  minIntervalHours?: number | Volatile<number | undefined>
  /** Minimum new workspace sessions since the last watermark to satisfy the activity gate. */
  minNewSessions?: number | Volatile<number | undefined>
  /** Minimum new workspace episodes since the last watermark to satisfy the activity gate. */
  minNewEpisodes?: number | Volatile<number | undefined>
  /** Minimum milliseconds between activity scans when the time gate passed but activity did not. */
  scanThrottleMs?: number | Volatile<number | undefined>
  /** Milliseconds after which a held cross-process lock file is reclaimed as stale. */
  lockStaleMs?: number | Volatile<number | undefined>
  /** Optional directory for file-based CAS lock files; omitted derives `<tomatoHome>/memory/locks`. */
  lockDir?: string | Volatile<string | undefined>
  /** Maximum agent steps per consolidation run. */
  maxSteps?: number | Volatile<number | undefined>
  /** Maximum output tokens per model step. */
  maxTokensPerStep?: number | Volatile<number | undefined>
  /** Budget of uncached prompt tokens plus output tokens across all steps in one run; cached prefix reads are not charged. */
  maxTotalTokens?: number | Volatile<number | undefined>
  /** The same uncached-input-plus-output budget for one run over an agent namespace (one robot's memory). */
  robotMaxTotalTokens?: number | Volatile<number | undefined>
  /** Most bounded units one consolidation trigger processes before yielding to the next session. */
  maxUnitsPerRun?: number | Volatile<number | undefined>
  /** Wall-clock deadline for one complete consolidation run in milliseconds. */
  timeoutMs?: number | Volatile<number | undefined>
  /** Target upper bound for pinned workspace records in the startup memory snapshot. */
  pinnedBudget?: number | Volatile<number | undefined>
}

interface ConfigInput {
  enabled?: boolean
  applyMode?: string
  provider?: string
  model?: string
  reasoningEffort?: string
  minIntervalHours?: number
  minNewSessions?: number
  minNewEpisodes?: number
  scanThrottleMs?: number
  lockStaleMs?: number
  lockDir?: string
  maxSteps?: number
  maxTokensPerStep?: number
  maxTotalTokens?: number
  robotMaxTotalTokens?: number
  maxUnitsPerRun?: number
  timeoutMs?: number
  pinnedBudget?: number
}

export const Config: z<ConfigInput, Config> = z.object({
  enabled: z.boolean().default(true).volatile(),
  applyMode: z.string().default('full').volatile(),
  provider: z.string().volatile(),
  model: z.string().volatile(),
  reasoningEffort: z.string().volatile(),
  minIntervalHours: z.number().step(1).min(1).max(168).default(24).volatile(),
  minNewSessions: z.number().step(1).min(1).max(100).default(5).volatile(),
  minNewEpisodes: z.number().step(1).min(1).max(200).default(8).volatile(),
  scanThrottleMs: z.number().step(1).min(0).max(3_600_000).default(600_000).volatile(),
  lockStaleMs: z.number().step(1).min(10_000).max(86_400_000).default(3_600_000).volatile(),
  lockDir: z.string().volatile(),
  maxSteps: z.number().step(1).min(1).max(30).default(12).volatile(),
  maxTokensPerStep: z.number().step(1).min(256).max(16384).default(4096).volatile(),
  maxTotalTokens: z.number().step(1).min(2000).max(500_000).default(100_000).volatile(),
  robotMaxTotalTokens: z.number().step(1).min(2000).max(500_000).default(60_000).volatile(),
  maxUnitsPerRun: z.number().step(1).min(1).max(10).default(3).volatile(),
  timeoutMs: z.number().step(1).min(5_000).max(600_000).default(180_000).volatile(),
  pinnedBudget: z.number().step(1).min(1).max(100).default(20).volatile(),
})

/** Resolved operational limits for dream scheduling and execution. */
export interface DreamLimits {
  readonly enabled: boolean
  readonly applyMode: ApplyMode
  readonly minIntervalHours: number
  readonly minNewSessions: number
  readonly minNewEpisodes: number
  readonly scanThrottleMs: number
  readonly lockStaleMs: number
  readonly maxSteps: number
  readonly maxTokensPerStep: number
  readonly maxTotalTokens: number
  readonly robotMaxTotalTokens: number
  readonly maxUnitsPerRun: number
  readonly timeoutMs: number
  readonly pinnedBudget: number
}

/**
 * Resolve every configured dream limit, applying defaults where a direct caller omitted fields.
 * @param config - plugin configuration, plain or Loader-published.
 * @returns resolved operational limits.
 */
export function resolveDreamLimits(config: Config): DreamLimits {
  const rawMode = current(config.applyMode)
  const applyMode: ApplyMode = rawMode === 'report' ? 'report' : 'full'
  return {
    enabled: current(config.enabled) ?? true,
    applyMode,
    minIntervalHours: current(config.minIntervalHours) ?? 24,
    minNewSessions: current(config.minNewSessions) ?? 5,
    minNewEpisodes: current(config.minNewEpisodes) ?? 8,
    scanThrottleMs: current(config.scanThrottleMs) ?? 600_000,
    lockStaleMs: current(config.lockStaleMs) ?? 3_600_000,
    maxSteps: current(config.maxSteps) ?? 12,
    maxTokensPerStep: current(config.maxTokensPerStep) ?? 4096,
    maxTotalTokens: current(config.maxTotalTokens) ?? 100_000,
    robotMaxTotalTokens: current(config.robotMaxTotalTokens) ?? 60_000,
    maxUnitsPerRun: current(config.maxUnitsPerRun) ?? 3,
    timeoutMs: current(config.timeoutMs) ?? 180_000,
    pinnedBudget: current(config.pinnedBudget) ?? 20,
  }
}

function resolveRoute(config: Config): { provider: string; model: string } | undefined {
  const provider = current(config.provider)
  const model = current(config.model)
  if ((provider === undefined) !== (model === undefined)) {
    throw new TypeError('memory-dream: provider and model must be supplied together')
  }
  return provider === undefined || model === undefined ? undefined : { provider, model }
}

function resolveReasoningEffort(config: Config): ReasoningEffortId | undefined {
  const effort = current(config.reasoningEffort)
  if (effort === undefined || effort.trim() === '') return undefined
  return brandString<ReasoningEffortId>(effort.trim())
}

/**
 * Build a concise one-line notice summarizing applied background mutations.
 * @param outcome - completed run outcome to summarize.
 * @returns one-line notice when at least one mutation was applied, or `undefined` when nothing changed.
 */
export function formatDreamNotice(outcome: DreamOutcome): string | undefined {
  const applied = outcome.mutations.filter(m => m.status === 'applied')
  if (applied.length === 0) return undefined
  const counts = { save: 0, confirm: 0, delete: 0, pin: 0, unpin: 0, link: 0 }
  for (const mutation of applied) counts[mutation.kind] += 1
  const parts: string[] = []
  /* v8 ignore start -- each mutation kind contributes its label when non-zero */
  if (counts.save > 0) parts.push(`${String(counts.save)} updated`)
  if (counts.confirm > 0) parts.push(`${String(counts.confirm)} confirmed`)
  if (counts.delete > 0) parts.push(`${String(counts.delete)} pruned`)
  if (counts.pin + counts.unpin > 0) parts.push(`${String(counts.pin + counts.unpin)} re-indexed`)
  if (counts.link > 0) parts.push(`${String(counts.link)} linked`)
  /* v8 ignore stop */
  const summary = outcome.summary.replaceAll(/\s+/gu, ' ').trim()
  const detail = summary === '' ? '' : ` — ${summary}`
  return `Dreaming improved ${String(applied.length)} memories (${parts.join(', ')})${detail}`
}

/**
 * Background memory consolidation service.
 * Evaluates per-workspace gates on `turn/end`, coordinates cross-process CAS locks,
 * runs the sandboxed four-phase consolidation agent in the background, and records
 * both full run diagnostics and lightweight user notices.
 */
export class MemoryDreamService extends Service {
  static inject = ['memory', 'llm', 'sessionQuery', 'storageDomain']

  private dreamDomain: Domain<typeof dreamDomain> | undefined
  /** Active in-process runs keyed by workspace state key (or `'manual'` for workspace-less manual calls). */
  private readonly activeRuns = new Map<string, AbortController>()
  /** Last activity scan timestamp per workspace key (for 10-minute scan throttling). */
  private readonly lastScanAt = new Map<string, number>()
  /** In-flight background promises tracked so disposal can settle cleanly. */
  private readonly backgroundRuns = new Set<Promise<unknown>>()

  constructor(ctx: Context, private readonly config: Config = {}) {
    super(ctx, 'memoryDream')
    resolveRoute(config)
  }

  protected async [Service.init](): Promise<void> {
    // This class is the Loader entry whose id also names the form, so the
    // Plugins page edits the gates and budgets a run actually resolves.
    this.ctx.inject(['settings'], (ctx) => {
      ctx.settings.configure({}, this.ctx.fiber)
    })
    this.dreamDomain = await this.ctx.storageDomain.open(dreamDomain)
    this.ctx.effect(() => async () => {
      for (const controller of this.activeRuns.values()) controller.abort()
      this.activeRuns.clear()
      await Promise.allSettled([...this.backgroundRuns])
      await this.dreamDomain?.close()
    }, 'memory-dream: close dream domain')
    this.ctx.effect(() => this.watchTurns(), 'memory-dream: background scheduling')
  }

  /** Whether any dream consolidation run is currently in progress in this process. */
  get isRunning(): boolean {
    return this.activeRuns.size > 0
  }

  /**
   * Whether a dream run is currently executing for the given workspace view.
   * @param view - memory view to check.
   * @returns `true` if that workspace has an active consolidation in this process.
   */
  isRunningFor(view: MemoryView): boolean {
    const key = workspaceStateKey(view)
    return key !== undefined && this.activeRuns.has(key)
  }

  /**
   * Read the persisted consolidation state for one workspace view.
   * Falls back to the legacy v1 global cursor when the workspace has not migrated yet.
   * @param view - memory view to inspect.
   * @returns a detached copy of that workspace's consolidation state.
   */
  getWorkspaceState(view: MemoryView): DreamWorkspaceState {
    const domain = this.dreamDomain
    /* v8 ignore next -- domain opens during Service.init */
    if (domain === undefined) return { ...INITIAL_WORKSPACE_STATE }
    const key = workspaceStateKey(view)
    if (key === undefined) return { ...INITIAL_WORKSPACE_STATE }
    const stored = domain.table('workspaces').get(key)
    if (stored !== undefined) return { ...stored }
    return { ...INITIAL_WORKSPACE_STATE }
  }

  /**
   * Legacy global cursor accessor kept for backward compatibility with callers reading v1 metadata.
   * @returns a copy of the legacy global cursor slot.
   */
  getCursor(): DreamCursor {
    /* v8 ignore next -- domain opens during Service.init */
    return { ...(this.dreamDomain?.global.get() ?? INITIAL_CURSOR) }
  }

  /**
   * Evaluate the full per-workspace gate status for diagnostics (`/memory dream status`)
   * or scheduling.
   * @param view - memory view to inspect.
   * @param options - optional full inspection flag and cancellation signal.
   * @returns the gate status snapshot for this workspace.
   */
  async getStatus(
    view: MemoryView,
    options: { readonly inspectFull?: boolean | undefined; readonly signal?: AbortSignal | undefined } = {},
  ): Promise<DreamGateStatus> {
    const limits = resolveDreamLimits(this.config)
    const key = workspaceStateKey(view)
    const evaluation = await evaluateDreamGates({
      ctx: this.ctx,
      view,
      state: this.getWorkspaceState(view),
      running: this.isRunningFor(view),
      policy: {
        enabled: limits.enabled,
        minIntervalHours: limits.minIntervalHours,
        minNewSessions: limits.minNewSessions,
        minNewEpisodes: limits.minNewEpisodes,
        scanThrottleMs: limits.scanThrottleMs,
        lockStaleMs: limits.lockStaleMs,
      },
      lastScanAt: key === undefined ? 0 : (this.lastScanAt.get(key) ?? 0),
      lockPath: key === undefined ? undefined : this.resolveLockPath(key),
      inspectFull: options.inspectFull ?? true,
      signal: options.signal,
    })
    return evaluation.status
  }

  /**
   * Check whether a dream run is currently due for `view` under the configured gates.
   * @param view - memory view to check.
   * @param signal - optional cancellation signal.
   * @returns `true` when every gate passes.
   */
  async isDue(view: MemoryView, signal?: AbortSignal): Promise<boolean> {
    const status = await this.getStatus(view, { inspectFull: false, signal })
    return status.due
  }

  /**
   * Run one four-phase dream consolidation cycle for `view`.
   * Manual runs bypass time/activity gates and may override `applyMode` (e.g. `report`
   * for dry-run previews). Background runs acquire the per-workspace CAS lock and
   * roll back the lock mtime on failure so the time gate is not lost.
   * @param session - Session that triggered or owns this run (receives the run record).
   * @param view - memory view to consolidate.
   * @param options - optional mode override, cancellation signal, and manual flag.
   * @returns the run outcome.
   */
  async run(
    session: Session,
    view: MemoryView,
    options: DreamRunOptions = {},
  ): Promise<DreamOutcome> {
    const limits = resolveDreamLimits(this.config)
    const applyMode: ApplyMode = options.applyMode ?? limits.applyMode
    const key = workspaceStateKey(view) ?? `session:${session.id}`

    if (this.activeRuns.has(key)) {
      return skippedOutcome(applyMode, 'already running for this workspace')
    }

    const controller = new AbortController()
    const externalSignal = options.signal
    const onExternalAbort = (): void => { controller.abort(externalSignal?.reason) }
    if (externalSignal !== undefined) {
      if (externalSignal.aborted) {
        return skippedOutcome(applyMode, 'cancelled')
      }
      externalSignal.addEventListener('abort', onExternalAbort, { once: true })
    }

    this.activeRuns.set(key, controller)
    let lockHandle: ConsolidationLockHandle | undefined
    try {
      const lockPath = workspaceStateKey(view) === undefined ? undefined : this.resolveLockPath(key)
      if (lockPath !== undefined) {
        lockHandle = await tryAcquireConsolidationLock(lockPath, { staleMs: limits.lockStaleMs })
        if (lockHandle === undefined) {
          return skippedOutcome(applyMode, 'consolidation lock held by another process')
        }
      }

      const route = await this.resolveEffectiveRoute(session)
      if (route === undefined) {
        await lockHandle?.rollback()
        return skippedOutcome(applyMode, 'no model route available')
      }

      const state = this.getWorkspaceState(view)
      // Cut the window into one bounded unit before the agent starts, so a large
      // backlog never becomes one oversized request.
      const unit = planUnit(this.ctx.memory.listEpisodes(view), state.watermark)
      const toolset = await createDreamToolset({
        ctx: this.ctx,
        session,
        view,
        applyMode,
        watermark: state.watermark,
        pinnedBudget: limits.pinnedBudget,
        workspaceRoot: view.workspace?.path,
        signal: controller.signal,
      })

      const today = new Date().toISOString().slice(0, 10)
      const hasWorkspaceTools = toolset.schemas.some(schema => schema.name === 'dream_workspace_read')
      const system = buildDreamSystemPrompt({
        today,
        workspacePath: view.workspace?.path,
        applyMode,
        pinnedBudget: limits.pinnedBudget,
        maxSteps: limits.maxSteps,
        hasWorkspaceTools,
        purpose: view.purpose,
      })
      const initialPrompt = [
        `Consolidate long-term memory for workspace "${view.workspace?.path ?? '(profile-only)'}".`,
        `Last consolidation watermark: ${state.watermark > 0 ? new Date(state.watermark).toISOString() : 'never'}.`,
        ...unit.episodes.length === 0
          ? ['No episode is waiting in this unit: consolidate the records and candidates you find, then finish.']
          : [
            `This unit holds ${String(unit.episodes.length)} episode(s); ${String(unit.remaining)} more wait for a later unit:`,
            ...unit.episodes.map(episode => `- ${episode.id} ${new Date(episode.createdAt).toISOString()} ${episode.title}`),
            'Read only this unit and the records it names; do not rescan the whole history.',
          ],
        'Follow Phases 1 through 4 using the provided tools, then return your brief summary.',
      ].join('\n')

      // One agent's memory is a bounded, repetitive subject: it gets a smaller
      // ceiling than a project workspace so a thin run cannot drain the budget.
      const runBudget = view.pathScoped === true
        ? Math.min(limits.maxTotalTokens, limits.robotMaxTotalTokens)
        : limits.maxTotalTokens
      const result = await runDreamAgent({
        ctx: this.ctx,
        provider: route.provider,
        model: route.model,
        reasoningEffort: resolveReasoningEffort(this.config),
        system,
        initialPrompt,
        toolset,
        applyMode,
        maxSteps: limits.maxSteps,
        maxTokensPerStep: limits.maxTokensPerStep,
        maxTotalTokens: runBudget,
        timeoutMs: limits.timeoutMs,
        signal: controller.signal,
      })

      const now = Date.now()
      this.logRun(session, route, system, initialPrompt, result.trace, result.outcome)

      if (result.outcome.status === 'completed') {
        const appliedMutations = result.outcome.mutations.filter(m => m.status === 'applied').length
        const noProgress = result.outcome.exhausted === true && appliedMutations === 0
        if (applyMode === 'full') {
          if (noProgress) {
            // Exhausting the step or token budget before any write proves nothing about
            // the unit's episodes: keep the previous watermark and release the cooldown so
            // the same window is retried instead of being skipped forever.
            await lockHandle?.rollback()
            if (workspaceStateKey(view) !== undefined) {
              await this.saveWorkspaceState(view, {
                ...state,
                lastStatus: 'failed',
                lastSummary: `Stopped at the budget before any memory change; watermark kept. ${result.outcome.summary}`.slice(0, 1000),
                lastMutations: 0,
              })
            }
          } else {
            await lockHandle?.commit(now)
            await this.saveWorkspaceState(view, {
              lastRunAt: now,
              // The watermark follows the units that finished: a window with episodes left
              // keeps it at this unit's boundary, so the remaining work stays inside the next
              // activity scan. A partial or exhausted run that applied changes owns what it
              // actually processed.
              watermark: result.outcome.exhausted === true || unit.remaining > 0 ? unit.nextWatermark : now,
              lastStatus: unit.remaining > 0 || result.outcome.exhausted === true ? 'partial' : 'completed',
              lastSummary: unit.remaining > 0
                ? `${result.outcome.summary} (${String(unit.remaining)} more episodes wait for the next unit)`
                : result.outcome.summary,
              lastMutations: appliedMutations,
            })
            if (options.manual !== true) {
              this.postBackgroundNotice(session, result.outcome)
            }
          }
        } else {
          // Dry-run (`report`) previews must not consume the consolidation schedule window.
          await lockHandle?.rollback()
        }
      } else {
        await lockHandle?.rollback()
        if (workspaceStateKey(view) !== undefined) {
          await this.saveWorkspaceState(view, {
            ...state,
            lastStatus: result.outcome.status,
            /* v8 ignore next -- failed and skipped outcomes always carry a reason */
            lastSummary: result.outcome.reason ?? result.outcome.summary,
          })
        }
      }

      return result.outcome
    } catch (error: unknown) {
      /* v8 ignore start -- lock rollback failure and non-Error throws are contained */
      await lockHandle?.rollback().catch((rollbackError: unknown) => {
        this.ctx.logger.warn(`memory-dream: lock rollback failed: ${String(rollbackError)}`)
      })
      const reason = error instanceof Error ? error.message : String(error)
      /* v8 ignore stop */
      return {
        status: 'failed',
        reason,
        applyMode,
        steps: 0,
        toolCalls: 0,
        mutations: [],
        summary: 'Dream run failed.',
        inputTokens: 0,
        outputTokens: 0,
        modelRoute: { provider: 'memory', model: 'unavailable' },
      }
    } finally {
      externalSignal?.removeEventListener('abort', onExternalAbort)
      if (this.activeRuns.get(key) === controller) {
        this.activeRuns.delete(key)
      }
    }
  }

  /**
   * Watch `turn/end` boundaries to evaluate the five-gate cascade cheaply and
   * kick off an independent background consolidation when due. New turns never
   * abort an in-flight consolidation.
   */
  private watchTurns(): () => void {
    return this.ctx.on('session/event', (session: Session, event: SessionEvent) => {
      if (event.type !== 'turn/end') return
      const task = this.maybeTriggerBackground(session)
        .catch((error: unknown) => {
          this.ctx.logger.warn(`memory-dream: background check failed: ${String(error)}`)
        })
        .finally(() => {
          this.backgroundRuns.delete(task)
        })
      this.backgroundRuns.add(task)
    })
  }

  private async maybeTriggerBackground(session: Session): Promise<void> {
    const limits = resolveDreamLimits(this.config)
    if (!limits.enabled) return

    let view: MemoryView | undefined
    try {
      const access = await this.ctx.memory.accessOf(session)
      view = access.kind === 'available' ? access.view : undefined
    } catch {
      // Unresolvable access skips this turn cleanly; the next turn retries.
      return
    }
    if (view?.workspace === undefined) return
    const key = workspaceStateKey(view)
    /* v8 ignore next -- view.workspace was verified on the preceding line */
    if (key === undefined) return

    const now = Date.now()
    const evaluation = await evaluateDreamGates({
      ctx: this.ctx,
      view,
      state: this.getWorkspaceState(view),
      running: this.isRunningFor(view),
      policy: {
        enabled: limits.enabled,
        minIntervalHours: limits.minIntervalHours,
        minNewSessions: limits.minNewSessions,
        minNewEpisodes: limits.minNewEpisodes,
        scanThrottleMs: limits.scanThrottleMs,
        lockStaleMs: limits.lockStaleMs,
      },
      lastScanAt: this.lastScanAt.get(key) ?? 0,
      lockPath: this.resolveLockPath(key),
      inspectFull: false,
      now,
    })

    if (evaluation.scanned) {
      this.lastScanAt.set(key, now)
    }
    if (!evaluation.status.due) return

    // One trigger processes bounded units until the window drains or the pass
    // ceiling is reached; a partial window is picked up again on the next turn.
    for (let pass = 0; pass < resolveDreamLimits(this.config).maxUnitsPerRun; pass++) {
      await this.run(session, view, { manual: false })
      if (this.getWorkspaceState(view).lastStatus !== 'partial') break
    }
  }

  private resolveLockPath(key: string): string | undefined {
    const explicit = current(this.config.lockDir)
    if (explicit !== undefined && explicit.trim() !== '') {
      return lockPathForKey(explicit.trim(), key)
    }
    const homePath = this.ctx.get('tomatoHomePath')
    if (homePath === undefined) return undefined
    return lockPathForKey(homePath('memory', 'locks'), key)
  }

  private async resolveEffectiveRoute(session: Session): Promise<{ provider: string; model: string } | undefined> {
    const explicit = resolveRoute(this.config)
    if (explicit !== undefined) return explicit
    try {
      const snapshot = await this.ctx.sessionQuery.readSession(session.id)
      const header = snapshot.events.findLast(e => e.type === 'request/header')
      if (header?.type !== 'request/header') return undefined
      return {
        provider: header.data.header.config.provider,
        model: header.data.header.config.model,
      }
    } catch {
      return undefined
    }
  }

  private async saveWorkspaceState(view: MemoryView, next: DreamWorkspaceState): Promise<void> {
    const domain = this.dreamDomain
    const key = workspaceStateKey(view)
    /* v8 ignore next -- domain opens during Service.init and key is checked by callers */
    if (domain === undefined || key === undefined) return
    await domain.table('workspaces').put(key, next)
  }

  private logRun(
    session: Session,
    route: { readonly provider: string; readonly model: string },
    system: string,
    initialPrompt: string,
    trace: readonly DreamToolTrace[],
    outcome: DreamOutcome,
  ): void {
    try {
      appendPluginRecord(session, 'plugin:memory-dream/run', {
        version: 2,
        route,
        system,
        initialPrompt,
        trace,
        outcome,
      })
    } catch {
      /* v8 ignore next -- session disposed mid-run; outcome is still returned */
    }
  }

  private postBackgroundNotice(session: Session, outcome: DreamOutcome): void {
    const text = formatDreamNotice(outcome)
    if (text === undefined) return
    try {
      session.append('user/message', createUserMessage({
        content: [{ type: 'text', text }],
        source: {
          kind: 'experimental-memory-dream',
          form: 'notice',
          summary: boundContextSummary(text),
        },
      }), { surfaceOp: 'append' })
    } catch {
      /* v8 ignore next -- session disposed mid-run; run record and memories remain intact */
    }
  }
}

function skippedOutcome(applyMode: ApplyMode, reason: string): DreamOutcome {
  return {
    status: 'skipped',
    reason,
    applyMode,
    steps: 0,
    toolCalls: 0,
    mutations: [],
    summary: `Skipped: ${reason}.`,
    inputTokens: 0,
    outputTokens: 0,
    modelRoute: { provider: 'memory', model: 'unavailable' },
  }
}

export default MemoryDreamService
