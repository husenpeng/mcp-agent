/**
 * Shared contracts for the HTTP CUA driver used by `cua_task` and the CUA Live
 * HTTP fallback. The driver owns the streaming line protocol and per-turn loop;
 * backends own observation, authorization, and execution.
 * @module @tomato/cua/driver/types
 */
import type { AttachmentStore } from '@tomato/attachment'
import type { LlmRuntime } from '@tomato/llm'

declare module '@tomato/llm' {
  interface LlmRequestPurposeMap {
    'cua-driver': true
  }
}

/** Registered provider route used for one driver run. */
export interface DriverRoute {
  readonly provider: string
  readonly model: string
}

/** Turn, duration, and token bounds for one driver run. */
export interface DriverConfig {
  /** Maximum model turns, including the turn that reports `done`. */
  readonly maxTurns: number
  /** Wall-clock deadline for the entire run in milliseconds. */
  readonly maxDurationMs: number
  /** Total input and output tokens admitted across all turns. */
  readonly maxTokens: number
  /** Per-turn model output budget. */
  readonly maxOutputTokens: number
}

/** Raw backend frame before the driver normalizes it to JPEG for the request. */
export interface DriverRawFrame {
  readonly data: Uint8Array
  readonly mediaType: 'image/jpeg' | 'image/png'
  readonly width: number
  readonly height: number
}

/** Normalized JPEG frame attached to one model request. */
export interface DriverFrame {
  readonly data: Uint8Array
  readonly mediaType: 'image/jpeg'
  readonly width: number
  readonly height: number
}

/** One executable action parsed from a model command line. Grid coordinates are 0..1000. */
export type DriverAction =
  | { readonly kind: 'move'; readonly x: number; readonly y: number }
  | { readonly kind: 'click'; readonly x: number; readonly y: number }
  | { readonly kind: 'double'; readonly x: number; readonly y: number }
  | { readonly kind: 'right'; readonly x: number; readonly y: number }
  | { readonly kind: 'drag'; readonly fromX: number; readonly fromY: number; readonly toX: number; readonly toY: number }
  | { readonly kind: 'scroll'; readonly x: number; readonly y: number; readonly dx: number; readonly dy: number }
  | { readonly kind: 'type'; readonly text: string }
  | { readonly kind: 'press'; readonly key: string; readonly modifiers: readonly string[] }
  | { readonly kind: 'wait'; readonly ms: number }

/** One parsed command line. */
export type DriverParsedLine =
  | { readonly type: 'action'; readonly action: DriverAction; readonly raw: string }
  | { readonly type: 'say'; readonly text: string; readonly raw: string }
  | { readonly type: 'done'; readonly summary: string; readonly raw: string }
  | { readonly type: 'invalid'; readonly reason: string; readonly raw: string }

/** Deterministic pre-execution screening outcome. */
export interface DriverSafetyVerdict {
  readonly decision: 'allow' | 'require_confirm' | 'block'
  readonly reason?: string
}

/** Result of one backend action attempt. */
export type DriverActionOutcome =
  | { readonly status: 'ok'; readonly detail?: string }
  | { readonly status: 'error'; readonly reason: string }
  | { readonly status: 'blocked'; readonly reason: string }
  | { readonly status: 'needs_confirmation'; readonly reason: string }

/** Observation, optional pre-check, and execution surface for one driver run. */
export interface DriverBackend {
  /** Capture the freshest frame for the next model turn. */
  observe(signal: AbortSignal): Promise<DriverRawFrame>
  /** Deterministic screen-stage check before dispatch; omission delegates safety to execute. */
  authorize?(action: DriverAction, signal: AbortSignal): Promise<DriverSafetyVerdict> | DriverSafetyVerdict
  /** Execute one parsed action through the backend's authorized path. */
  execute(action: DriverAction, signal: AbortSignal): Promise<DriverActionOutcome>
}

/** Terminal reason of one driver run. */
export type DriverStatus =
  | 'done'
  | 'needs_confirmation'
  | 'max_turns'
  | 'timeout'
  | 'token_budget'
  | 'no_progress'
  | 'no_screen_change'
  | 'aborted'
  | 'error'

/** Pending risky action reported to the caller for confirmation. */
export interface DriverPendingAction {
  readonly action: string
  readonly reason: string
}

/** Final outcome of one driver run. */
export interface DriverRunResult {
  readonly status: DriverStatus
  /** Model summary for `done`, concatenated `say` lines, or the terminal explanation. */
  readonly summary: string
  readonly turns: number
  /** Executed raw command lines in order. */
  readonly actions: readonly string[]
  /** Text emitted through `say` command lines. */
  readonly messages: readonly string[]
  readonly pending?: DriverPendingAction
  readonly usage: {
    readonly inputTokens: number
    readonly outputTokens: number
  }
  readonly error?: string
}

/** Caller-supplied inputs for one run. */
export interface DriverRunOptions {
  readonly llm: LlmRuntime
  /** Attachment store owning the request-local transient image registry. */
  readonly attachments: AttachmentStore
  readonly route: DriverRoute
  readonly backend: DriverBackend
  readonly task: string
  /** Optional target description included in each turn's context. */
  readonly environment?: string
  readonly config: DriverConfig
  readonly signal: AbortSignal
  /** Receives each completed turn's token usage for live budgets and telemetry. */
  readonly onUsage?: (usage: { readonly inputTokens: number; readonly outputTokens: number }) => void
}
