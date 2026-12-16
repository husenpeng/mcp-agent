/**
 * Pure types of the memory-dream domain: workspace state, gate inspection,
 * consolidation mutations, tool trace entries, and run outcomes.
 * @module @tomato/memory-dream/types
 */

import type { Branded } from '@tomato/branded'

/** Stable identity of one dream run. */
export type DreamRunId = Branded<'DreamRunId'>

/** How a dream run handles write tools: `full` commits directly, `report` records dry-run intents. */
export type ApplyMode = 'report' | 'full'

/** Persisted per-workspace consolidation state. */
export interface DreamWorkspaceState {
  /** Epoch milliseconds when the latest successful consolidation settled, or 0 if never run. */
  readonly lastRunAt: number
  /** Epoch milliseconds of the latest episode/session watermark covered by that run. */
  readonly watermark: number
  /** Outcome status of the latest run for this workspace. */
  readonly lastStatus?: 'completed' | 'partial' | 'failed' | 'skipped' | undefined
  /** Short human-readable summary from the latest run. */
  readonly lastSummary?: string | undefined
  /** Number of memory mutations applied in the latest run. */
  readonly lastMutations?: number | undefined
}

/** Legacy v1 global cursor shape preserved for smooth v1 -> v2 domain opens. */
export interface DreamCursor {
  readonly index: number
  readonly targetDigest: string
  readonly shrinkStreak: number
  readonly lastRunAt: number
  readonly watermark: number
}

/** Snapshot of one workspace's gate evaluation, used by scheduling and `/memory dream status`. */
export interface DreamGateStatus {
  /** Whether automatic dreaming is enabled in config. */
  readonly enabled: boolean
  /** Whether a consolidation run is currently due under the configured gates. */
  readonly due: boolean
  /** Why a run is not due, or `'due'` when every gate passes. */
  readonly reason: 'due' | 'disabled' | 'running' | 'interval' | 'throttled' | 'activity' | 'locked' | 'no-workspace'
  /** Epoch milliseconds of the latest successful consolidation for this workspace. */
  readonly lastRunAt: number
  /** Hours elapsed since `lastRunAt`, or `Infinity` if never run. */
  readonly hoursSinceLastRun: number
  /** Distinct sessions updated/created in this workspace since the watermark. */
  readonly newSessions: number
  /** Episodes recorded in this workspace since the watermark. */
  readonly newEpisodes: number
  /** Whether a cross-process consolidation lock is currently held by a live holder. */
  readonly locked: boolean
  /** Most recent run summary stored for this workspace, if any. */
  readonly lastSummary?: string
  /** Most recent run mutation count stored for this workspace, if any. */
  readonly lastMutations?: number
}

/** One memory mutation executed (or dry-run reported) by the dream agent. */
export interface DreamMutation {
  /** Kind of change performed against the memory store. */
  readonly kind: 'save' | 'confirm' | 'delete' | 'pin' | 'unpin' | 'link'
  /** Target or newly created memory record id, when available. */
  readonly recordId?: string
  /** Scope touched (`profile` or `workspace`). */
  readonly scope?: 'profile' | 'workspace'
  /** Normalized subject/attribute label, when applicable. */
  readonly label?: string
  /** `applied` wrote to storage, `reported` was a dry-run preview, `rejected`/`failed` did not mutate. */
  readonly status: 'applied' | 'reported' | 'rejected' | 'failed'
  /** Concise human-readable explanation of the operation result. */
  readonly detail: string
}

/** Compact trace of one tool call executed during a dream run. */
export interface DreamToolTrace {
  /** 1-based step index inside the agent loop. */
  readonly step: number
  /** Tool name invoked by the model. */
  readonly tool: string
  /** Bounded JSON arguments passed by the model. */
  readonly arguments: string
  /** Whether the tool returned an error result. */
  readonly isError: boolean
  /** Bounded excerpt of the tool result returned to the model. */
  readonly resultExcerpt: string
}

/** Outcome of one dream consolidation run. */
export interface DreamOutcome {
  /** Terminal state of the run. */
  readonly status: 'completed' | 'failed' | 'skipped'
  /** Failure or skip explanation when `status !== 'completed'`. */
  readonly reason?: string
  /** Effective apply mode used by this run. */
  readonly applyMode: ApplyMode
  /** Number of model steps executed. */
  readonly steps: number
  /** Number of tool calls executed across all steps. */
  readonly toolCalls: number
  /** Every mutation attempted during the run. */
  readonly mutations: readonly DreamMutation[]
  /** Whether the run stopped because its step, token, or time limit ran out before the work finished. */
  readonly exhausted?: boolean
  /** Final consolidation summary authored by the model (or brief status note). */
  readonly summary: string
  /** Total uncached prompt tokens consumed across all steps; cached prefix reads are excluded. */
  readonly inputTokens: number
  /** Total completion tokens consumed across all steps. */
  readonly outputTokens: number
  /** Route used for the run, or `memory/unavailable` when skipped before calling a model. */
  readonly modelRoute: { readonly provider: string; readonly model: string }
}

/** Options for triggering a manual or scheduled dream run. */
export interface DreamRunOptions {
  /** Override the configured `applyMode` for this run (for example `report` for `/memory dream dry-run`). */
  readonly applyMode?: ApplyMode
  /** Cancellation signal for this run. */
  readonly signal?: AbortSignal
  /** Whether this run was explicitly requested by a person (bypasses gates and posts no background notice). */
  readonly manual?: boolean
}
