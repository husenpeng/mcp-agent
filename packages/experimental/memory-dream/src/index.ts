/**
 * Memory dream: offline memory consolidation.
 * Collects a session window, backfills missing summaries, integrates across
 * sessions via structured model calls, and curates the injection layer. A
 * scheduled run waits until no turn is in flight and yields to the first turn
 * that starts, so consolidation never competes with conversation.
 * @module @tomato/memory-dream
 */

import { Context, Service } from '@tomato/cordis'
import type { Volatile } from '@tomato/cordis'
import type { Session, SessionEvent } from '@tomato/session'
import { appendPluginRecord } from '@tomato/session'
import type {} from '@tomato/session-query'
import type { MemoryView } from '@tomato/experimental-memory'
import type { Domain } from '@tomato/storage-domain'
import z from '@tomato/schemastery'
import { dreamDomain, INITIAL_CURSOR } from './cursor.ts'
import type { DreamCursor, DreamOpResult, DreamOutcome, DreamTarget } from './types.ts'
import { collectWindowSessions, assembleSummaryChains } from './collect.ts'
import { detectBackfillGaps } from './backfill.ts'
import { buildWorklist } from './worklist.ts'
import { chunkWorklist, worklistDigest } from './chunk.ts'
import { renderChunk } from './render.ts'
import { dreamCall } from './call.ts'
import type { DreamCallResult } from './call.ts'
import { applyPlan } from './apply.ts'
import type { ApplyMode } from './apply.ts'
import { DREAM_SYSTEM } from './prompt.ts'

/** Between the rendered inputs of two chunks in the logged record. */
export const DREAM_INPUT_SEPARATOR = '\n\n── next chunk ──\n\n'

/** Reason an idle run reports when a turn started while it was consolidating. */
export const DREAM_INTERRUPTED_REASON = 'interrupted by a new turn'

export const name = 'memory-dream'
export const inject = ['memory', 'llm', 'sessionQuery', 'storageDomain']

export type * from './types.ts'
export { DREAM_SYSTEM } from './prompt.ts'
export { parseDreamPlan, validatePlanOps } from './plan.ts'
export { estimateTokens } from './render.ts'
export { buildWorklist } from './worklist.ts'
export { chunkWorklist, worklistDigest } from './chunk.ts'
export { collectWindowSessions, assembleSummaryChains } from './collect.ts'
export { detectBackfillGaps, formatSummaryChain } from './backfill.ts'
export { dreamDomain, INITIAL_CURSOR } from './cursor.ts'
export { dreamCall } from './call.ts'
export { applyPlan } from './apply.ts'
export type { ApplyMode } from './apply.ts'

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
    /** Dream consolidation request input; never part of a conversation surface.
     * @persistenceAttribution
     */
    'experimental-memory-dream': { kind: 'experimental-memory-dream' } & import('@tomato/llm').ContextFormed
  }
}

declare module '@tomato/session/types' {
  interface PluginRecordMap {
    /** One dream run: its route, input, plan, and outcome. */
    'plugin:memory-dream/run': DreamRunRecord
  }
}

/** Logged record of one dream run. */
export interface DreamRunRecord {
  readonly route: { readonly provider: string; readonly model: string }
  readonly system: string
  readonly input: string
  /** Raw model replies of this run, in chunk order. */
  readonly replies: readonly string[]
  readonly maxTokens: number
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
  /** Whether automatic idle runs are enabled. */
  enabled?: boolean | Volatile<boolean | undefined>
  /** Quiet time after the last turn ends before an automatic run starts. */
  idleDelayMs?: number | Volatile<number | undefined>
  /** How aggressively to apply plans. */
  applyMode?: string | Volatile<string | undefined>
  /** Explicit provider; must be paired with `model`. */
  provider?: string | Volatile<string | undefined>
  /** Explicit model; must be paired with `provider`. */
  model?: string | Volatile<string | undefined>
  /** Output-token cap per call. */
  maxTokens?: number | Volatile<number | undefined>
  /** Maximum estimated input tokens one chunk may carry. */
  maxTokensPerChunk?: number | Volatile<number | undefined>
  /** Deadline per call in milliseconds. */
  timeoutMs?: number | Volatile<number | undefined>
  /** Maximum targets per chunk. */
  maxTargetsPerChunk?: number | Volatile<number | undefined>
  /** Maximum plan operations per call. */
  maxPlanOps?: number | Volatile<number | undefined>
  /** Maximum chunks to process per run. */
  maxChunksPerRun?: number | Volatile<number | undefined>
  /** Hours between automatic runs. */
  minIntervalHours?: number | Volatile<number | undefined>
  /** Minimum new episodes since last run to trigger. */
  minNewEpisodes?: number | Volatile<number | undefined>
  /** Age in days after which a lone-evidence candidate becomes a worklist target. */
  staleCandidateDays?: number | Volatile<number | undefined>
  /** Repetitions across episodes before a fact becomes a promotion target. */
  minRepeatedFactEvidence?: number | Volatile<number | undefined>
  /** Pinned workspace records above which the pin list becomes a worklist target. */
  pinnedBudget?: number | Volatile<number | undefined>
  /** Maximum characters a session summary chain can carry before backfill. */
  maxChainChars?: number | Volatile<number | undefined>
  /** Safety margin in tokens subtracted from the context window. */
  safetyTokens?: number | Volatile<number | undefined>
}

interface ConfigInput {
  enabled?: boolean
  idleDelayMs?: number
  applyMode?: string
  provider?: string
  model?: string
  maxTokens?: number
  maxTokensPerChunk?: number
  timeoutMs?: number
  maxTargetsPerChunk?: number
  maxPlanOps?: number
  maxChunksPerRun?: number
  minIntervalHours?: number
  minNewEpisodes?: number
  staleCandidateDays?: number
  minRepeatedFactEvidence?: number
  pinnedBudget?: number
  maxChainChars?: number
  safetyTokens?: number
}

export const Config: z<ConfigInput, Config> = z.object({
  enabled: z.boolean().default(true).volatile(),
  idleDelayMs: z.number().step(1).min(1000).max(600000).default(20000).volatile(),
  applyMode: z.string().default('report').volatile(),
  provider: z.string().volatile(),
  model: z.string().volatile(),
  maxTokens: z.number().step(1).min(256).max(8192).default(1500).volatile(),
  maxTokensPerChunk: z.number().step(1).min(1000).max(32000).default(4000).volatile(),
  timeoutMs: z.number().step(1).min(5000).max(120000).default(30000).volatile(),
  maxTargetsPerChunk: z.number().step(1).min(1).max(50).default(12).volatile(),
  maxPlanOps: z.number().step(1).min(1).max(30).default(12).volatile(),
  maxChunksPerRun: z.number().step(1).min(1).max(10).default(1).volatile(),
  minIntervalHours: z.number().step(1).min(1).max(168).default(24).volatile(),
  minNewEpisodes: z.number().step(1).min(1).max(100).default(8).volatile(),
  staleCandidateDays: z.number().step(1).min(1).max(3650).default(30).volatile(),
  minRepeatedFactEvidence: z.number().step(1).min(1).max(10).default(2).volatile(),
  pinnedBudget: z.number().step(1).min(1).max(100).default(20).volatile(),
  maxChainChars: z.number().step(1).min(1000).max(50000).default(10000).volatile(),
  safetyTokens: z.number().step(1).min(100).max(5000).default(500).volatile(),
})

/** Resolved limits from config; a field left out of a direct `Config` takes its default. */
export interface DreamLimits {
  readonly idleDelayMs: number
  readonly maxTokens: number
  readonly maxTokensPerChunk: number
  readonly timeoutMs: number
  readonly maxTargetsPerChunk: number
  readonly maxPlanOps: number
  readonly maxChunksPerRun: number
  readonly minIntervalHours: number
  readonly minNewEpisodes: number
  readonly staleCandidateDays: number
  readonly minRepeatedFactEvidence: number
  readonly pinnedBudget: number
  readonly maxChainChars: number
  readonly safetyTokens: number
}

/**
 * Resolve every configured limit, applying the documented default where a
 * direct caller left a field out.
 * @param config - plugin configuration, plain or Loader-published.
 * @returns the resolved limits.
 */
export function resolveDreamLimits(config: Config): DreamLimits {
  return {
    idleDelayMs: current(config.idleDelayMs) ?? 20000,
    maxTokens: current(config.maxTokens) ?? 1500,
    maxTokensPerChunk: current(config.maxTokensPerChunk) ?? 4000,
    timeoutMs: current(config.timeoutMs) ?? 30000,
    maxTargetsPerChunk: current(config.maxTargetsPerChunk) ?? 12,
    maxPlanOps: current(config.maxPlanOps) ?? 12,
    maxChunksPerRun: current(config.maxChunksPerRun) ?? 1,
    minIntervalHours: current(config.minIntervalHours) ?? 24,
    minNewEpisodes: current(config.minNewEpisodes) ?? 8,
    staleCandidateDays: current(config.staleCandidateDays) ?? 30,
    minRepeatedFactEvidence: current(config.minRepeatedFactEvidence) ?? 2,
    pinnedBudget: current(config.pinnedBudget) ?? 20,
    maxChainChars: current(config.maxChainChars) ?? 10000,
    safetyTokens: current(config.safetyTokens) ?? 500,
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

/** Tally one run reports back, including the bounded input and replies it logged. */
interface RunState {
  chunksProcessed: number
  chunksTotal: number
  targetsCovered: number
  readonly opResults: DreamOpResult[]
  readonly notes: string[]
  inputTokens: number
  outputTokens: number
  readonly renderedInputs: string[]
  readonly replies: string[]
}

/** The session and view a scheduled run consolidates. */
interface IdleCandidate {
  readonly session: Session
  readonly view: MemoryView
}

/** Dream consolidation service: checks when a run is due and consolidates memory episodes. */
export class MemoryDreamService extends Service {
  static inject = ['memory', 'llm', 'sessionQuery', 'storageDomain']
  private cursor: DreamCursor = INITIAL_CURSOR
  private dreamDomain: Domain<typeof dreamDomain> | undefined
  private running = false
  private turnsInFlight = 0
  /** Bumped by every turn start, so a pending arm from an earlier turn is dropped. */
  private generation = 0
  private idleTimer: ReturnType<typeof setTimeout> | undefined
  private idleCandidate: IdleCandidate | undefined
  private runController: AbortController | undefined

  constructor(ctx: Context, private readonly config: Config = {}) {
    super(ctx, 'memoryDream')
    resolveRoute(config)
  }

  protected async [Service.init](): Promise<void> {
    this.dreamDomain = await this.ctx.storageDomain.open(dreamDomain)
    this.cursor = this.dreamDomain.global.get()
    this.ctx.effect(() => async () => {
      this.clearIdleTimer()
      this.abortRun()
      await this.dreamDomain?.close()
    }, 'memory-dream: close dream domain')
    this.ctx.effect(() => this.watchTurns(), 'memory-dream: idle scheduling')
  }

  /** Whether a dream run is currently in progress. */
  get isRunning(): boolean {
    return this.running
  }

  /** Current cursor state.
   * @returns a copy of the cursor the next run starts from.
   */
  getCursor(): DreamCursor {
    return { ...this.cursor }
  }

  /**
   * Check whether a dream run is due based on time and episode count.
   * @param view - memory view to check.
   * @returns whether a run should start.
   */
  isDue(view: MemoryView): boolean {
    const enabled = current(this.config.enabled) ?? true
    if (!enabled) return false
    if (this.running) return false

    const limits = resolveDreamLimits(this.config)
    const now = Date.now()
    const hoursSinceLastRun = (now - this.cursor.lastRunAt) / 3600000
    if (hoursSinceLastRun < limits.minIntervalHours) return false

    const episodes = this.ctx.memory.listEpisodes(view)
    const newEpisodes = episodes.filter(e => e.createdAt > this.cursor.watermark)
    return newEpisodes.length >= limits.minNewEpisodes
  }

  /**
   * Run one dream consolidation cycle. Manual runs may start at any time; an
   * idle run passes the signal that a turn start aborts.
   * @param session - session that triggered this run (for logging).
   * @param view - memory view to consolidate.
   * @param signal - cancellation of the in-flight model call.
   * @returns the run outcome.
   */
  async run(session: Session, view: MemoryView, signal?: AbortSignal): Promise<DreamOutcome> {
    if (this.running) {
      return skippedOutcome('already running')
    }

    this.running = true
    try {
      return await this.runInner(session, view, signal)
    } finally {
      this.running = false
    }
  }

  /**
   * Watch turn boundaries so an idle run starts only after the last turn ends
   * and yields as soon as a new one begins.
   * @returns the listener disposer.
   */
  private watchTurns(): () => void {
    return this.ctx.on('session/event', (session: Session, event: SessionEvent) => {
      if (event.type === 'turn/start') {
        this.turnsInFlight += 1
        this.generation += 1
        this.clearIdleTimer()
        this.abortRun()
        return
      }
      if (event.type !== 'turn/end') return
      this.turnsInFlight = Math.max(0, this.turnsInFlight - 1)
      if (this.turnsInFlight > 0) return
      this.clearIdleTimer()
      void this.armIdle(session, this.generation)
    })
  }

  /** Drop a pending idle timer, if any. */
  private clearIdleTimer(): void {
    if (this.idleTimer === undefined) return
    clearTimeout(this.idleTimer)
    this.idleTimer = undefined
  }

  /** Cancel the model call of an in-flight idle run, if any. */
  private abortRun(): void {
    this.runController?.abort()
    this.runController = undefined
  }

  /**
   * Remember the session that just ended and arm the idle timer for it.
   * @param session - session whose last turn ended.
   * @param generation - turn generation the arm belongs to.
   */
  private async armIdle(session: Session, generation: number): Promise<void> {
    let view: MemoryView | undefined
    try {
      const access = await this.ctx.memory.accessOf(session)
      view = access.kind === 'available' ? access.view : undefined
    } catch (error: unknown) {
      // A view that cannot be resolved must not arm a run; the next turn end retries.
      void error
    }
    if (view?.workspace === undefined) return
    if (this.generation !== generation || this.turnsInFlight !== 0) return
    this.idleCandidate = { session, view }
    this.clearIdleTimer()
    const timer = setTimeout(() => {
      this.idleTimer = undefined
      void this.runIdleTurn()
    }, resolveDreamLimits(this.config).idleDelayMs)
    // A pending consolidation must not keep a finishing Host process alive.
    timer.unref()
    this.idleTimer = timer
  }

  /** Run one consolidation cycle for the remembered session when nothing is in flight. */
  private async runIdleTurn(): Promise<void> {
    const candidate = this.idleCandidate
    /* v8 ignore start -- a turn start clears the timer, so it cannot fire while one is in flight */
    if (candidate === undefined || this.turnsInFlight !== 0) return
    /* v8 ignore stop */
    if (!this.isDue(candidate.view)) return
    const controller = new AbortController()
    this.runController = controller
    try {
      await this.run(candidate.session, candidate.view, controller.signal)
    } catch (error: unknown) {
      // An idle run has no caller to rethrow to; its logged run record is the report.
      void error
    } finally {
      if (this.runController === controller) this.runController = undefined
    }
  }

  private async runInner(session: Session, view: MemoryView, signal?: AbortSignal): Promise<DreamOutcome> {
    const limits = resolveDreamLimits(this.config)
    const applyMode = (current(this.config.applyMode) ?? 'report') as ApplyMode
    const route = resolveRoute(this.config)

    let provider: string
    let model: string
    if (route !== undefined) {
      provider = route.provider
      model = route.model
    } else {
      const snapshot = await this.ctx.sessionQuery.readSession(session.id)
      const header = snapshot.events.findLast(e => e.type === 'request/header')
      if (header?.type !== 'request/header') return skippedOutcome('no model route available')
      provider = header.data.header.config.provider
      model = header.data.header.config.model
    }

    // Phase 1: Collect window sessions and assemble summary chains
    const since = this.cursor.watermark > 0 ? this.cursor.watermark : Date.now() - 90 * 86400000
    const sessions = await collectWindowSessions(this.ctx, view, since)
    const chains = assembleSummaryChains(this.ctx, view, sessions)

    // Phase 2: Detect backfill gaps. A gap is reported, never summarized here.
    const gaps = detectBackfillGaps(chains, limits.maxChainChars)

    // Phase 3: Build worklist
    const targets = buildWorklist(this.ctx, view, {
      maxPinnedRecords: limits.pinnedBudget,
      staleCandidateDays: limits.staleCandidateDays,
      minRepeatedFactEvidence: limits.minRepeatedFactEvidence,
    })

    const state: RunState = {
      chunksProcessed: 0,
      chunksTotal: 0,
      targetsCovered: 0,
      opResults: [],
      notes: [],
      inputTokens: 0,
      outputTokens: 0,
      renderedInputs: [],
      replies: [],
    }

    if (targets.length === 0 && gaps.length === 0) {
      const outcome: DreamOutcome = {
        status: 'completed', chunksProcessed: 0, chunksTotal: 0, targetsCovered: 0, targetsPending: 0,
        opResults: [], notes: [], inputTokens: 0, outputTokens: 0, modelRoute: { provider, model },
      }
      await this.advanceCursor([], Date.now())
      return outcome
    }

    // Phase 4: Chunk the worklist
    const chunks = chunkWorklist(targets, {
      maxTargetsPerChunk: limits.maxTargetsPerChunk,
      maxTokensPerChunk: limits.maxTokensPerChunk,
    })
    state.chunksTotal = chunks.length

    // Phase 5: Process chunks
    const digest = worklistDigest(targets)
    const startIndex = this.cursor.targetDigest === digest ? this.cursor.index : 0
    const maxChunks = Math.min(startIndex + limits.maxChunksPerRun, chunks.length)
    // Pending work is what the cursor position after this run still faces;
    // connected components can pack several targets into one chunk.
    const targetsBetween = (from: number, to: number): number =>
      chunks.slice(from, to).reduce((sum, chunk) => sum + chunk.targets.length, 0)

    for (let i = startIndex; i < maxChunks; i++) {
      /* v8 ignore start -- `i` never reaches `chunks.length` under the loop bound */
      const chunk = chunks[i]
      if (chunk === undefined) continue
      /* v8 ignore stop */

      const knownIds = new Set<string>()
      for (const target of chunk.targets) {
        for (const id of target.recordIds) knownIds.add(id)
        for (const id of target.episodeIds) knownIds.add(id)
      }

      const rendered = renderChunk(this.ctx, view, chunk.targets, chains, limits.maxTokensPerChunk)
      state.renderedInputs.push(rendered.input)

      const callResult: DreamCallResult = await dreamCall(this.ctx, {
        provider, model,
        maxTokens: limits.maxTokens,
        timeoutMs: limits.timeoutMs,
        input: rendered.input,
        knownIds,
        maxPlanOps: limits.maxPlanOps,
        signal: signal ?? new AbortController().signal,
      })

      if (callResult.usage !== undefined) {
        state.inputTokens += callResult.usage.inputTokens
        state.outputTokens += callResult.usage.outputTokens
      }
      if (signal?.aborted === true) {
        return this.finishInterrupted(session, provider, model, limits, state, targetsBetween(startIndex, chunks.length))
      }

      if (callResult.status === 'failed') {
        const outcome: DreamOutcome = {
          status: 'failed', reason: callResult.reason,
          chunksProcessed: state.chunksProcessed, chunksTotal: chunks.length,
          targetsCovered: state.targetsCovered, targetsPending: targetsBetween(startIndex, chunks.length),
          opResults: state.opResults, notes: state.notes,
          inputTokens: state.inputTokens, outputTokens: state.outputTokens,
          modelRoute: { provider, model },
        }
        this.logRun(session, provider, model, state.renderedInputs.join(DREAM_INPUT_SEPARATOR), state.replies, limits.maxTokens, outcome)
        return outcome
      }

      state.replies.push(callResult.reply)
      if (callResult.status === 'empty') {
        state.notes.push(`chunk ${i}: ${callResult.reason ?? 'no operations planned'}`)
        if (callResult.plan !== undefined) state.notes.push(...callResult.plan.notes)
      } else {
        state.notes.push(...callResult.plan.notes)
        const opResults = await applyPlan(this.ctx, view, callResult.plan, applyMode, session.id)
        state.opResults.push(...opResults)
      }

      state.chunksProcessed++
      state.targetsCovered += chunk.targets.length
    }

    // Advance the cursor past the processed chunks
    const nextIndex = maxChunks >= chunks.length ? 0 : maxChunks
    await this.advanceCursor(targets, Date.now(), nextIndex)

    const outcome: DreamOutcome = {
      status: 'completed', chunksProcessed: state.chunksProcessed, chunksTotal: chunks.length,
      targetsCovered: state.targetsCovered,
      targetsPending: targetsBetween(maxChunks, chunks.length),
      opResults: state.opResults, notes: state.notes,
      inputTokens: state.inputTokens, outputTokens: state.outputTokens,
      modelRoute: { provider, model },
    }
    this.logRun(session, provider, model, state.renderedInputs.join(DREAM_INPUT_SEPARATOR), state.replies, limits.maxTokens, outcome)
    return outcome
  }

  /**
   * Report a run that a new turn cancelled. The cursor keeps the same chunk, so
   * the next idle window retries it.
   * @param session - session the run logs to.
   * @param provider - resolved route provider.
   * @param model - resolved route model.
   * @param limits - resolved run limits.
   * @param state - counters collected before the interruption.
   * @param pendingTargets - targets the unchanged cursor still faces.
   * @returns the interrupted outcome.
   */
  private finishInterrupted(
    session: Session,
    provider: string,
    model: string,
    limits: DreamLimits,
    state: RunState,
    pendingTargets: number,
  ): DreamOutcome {
    const outcome: DreamOutcome = {
      status: 'skipped', reason: DREAM_INTERRUPTED_REASON,
      chunksProcessed: state.chunksProcessed,
      chunksTotal: state.chunksTotal,
      targetsCovered: state.targetsCovered,
      targetsPending: pendingTargets,
      opResults: state.opResults, notes: state.notes,
      inputTokens: state.inputTokens, outputTokens: state.outputTokens,
      modelRoute: { provider, model },
    }
    this.logRun(session, provider, model, state.renderedInputs.join(DREAM_INPUT_SEPARATOR), state.replies, limits.maxTokens, outcome)
    return outcome
  }

  private async advanceCursor(targets: readonly DreamTarget[], now: number, index = 0): Promise<void> {
    const next: DreamCursor = {
      index,
      targetDigest: worklistDigest(targets),
      shrinkStreak: 0,
      lastRunAt: now,
      watermark: now,
    }
    this.cursor = next
    const domain = this.dreamDomain
    /* v8 ignore start -- the domain opens during service initialization */
    if (domain === undefined) return
    /* v8 ignore stop */
    await domain.global.set(next)
  }

  private logRun(
    session: Session,
    provider: string,
    model: string,
    input: string,
    replies: readonly string[],
    maxTokens: number,
    outcome: DreamOutcome,
  ): void {
    try {
      appendPluginRecord(session, 'plugin:memory-dream/run', {
        route: { provider, model },
        system: DREAM_SYSTEM,
        input,
        replies,
        maxTokens,
        outcome,
      })
    } catch {
      // Session disposed mid-run; the outcome is still returned.
    }
  }
}

/**
 * Outcome of a run that never reached a model call.
 * @param reason - why the run did not proceed.
 * @returns a skipped outcome with zeroed counters.
 */
function skippedOutcome(reason: string): DreamOutcome {
  return {
    status: 'skipped', reason, chunksProcessed: 0, chunksTotal: 0, targetsCovered: 0, targetsPending: 0,
    opResults: [], notes: [], inputTokens: 0, outputTokens: 0,
    modelRoute: { provider: 'memory', model: 'unavailable' },
  }
}

export default MemoryDreamService
