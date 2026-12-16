/**
 * Types for `@tomato/cua-live`: model slots, dual-trigger fallback, two-stage safeguards, and persisted run records.
 * @module @tomato/cua-live/types
 */
import type { JsonValue } from '@tomato/util-values'

/** One provider/model pair selected in the Computer Use detail page. */
export interface CuaLiveModelRoute {
  /** Registered provider route id used for model requests. */
  readonly provider: string
  /** Exact model id inside the provider route. */
  readonly model: string
}

/** Whether a live run is currently on primary realtime, a realtime fallback, or degraded vision-HTTP loop. */
export type CuaLiveRouteMode = 'primary-realtime' | 'fallback-realtime' | 'fallback-vision-http'

/** Stage 1 + Stage 2 safeguard outcome for one pending live desktop action. */
export interface SafeguardVerdict {
  readonly stage: 1 | 2
  readonly risk: 'low' | 'medium' | 'high'
  readonly decision: 'allow' | 'require_confirm' | 'block'
  readonly reason: string
  readonly targetSummary?: string | undefined
}

/** One compact recorded desktop action inside `plugin:cua-live/run` (raw pixels and audio are never persisted). */
export interface CuaLiveActionTrace {
  readonly timestampMs: number
  readonly action: string
  readonly route: CuaLiveModelRoute
  readonly routeMode: CuaLiveRouteMode
  readonly targetSummary?: string | undefined
  readonly groundedByFallback?: boolean | undefined
  readonly safeguard: SafeguardVerdict
  readonly executed: boolean
  readonly humanApproved?: boolean | undefined
  readonly frameChanged?: boolean | undefined
}

/** One persisted `plugin:cua-live/run` payload (`ignorable: true` on the Session envelope). */
export interface CuaLiveRunRecord {
  readonly version: 1
  readonly runId: string
  readonly startedAtMs: number
  readonly endedAtMs: number
  readonly endReason: string
  readonly activeRoute: CuaLiveModelRoute
  readonly routeMode: CuaLiveRouteMode
  readonly failoverCount: number
  readonly fallbackGroundingCount: number
  readonly userTranscripts: readonly string[]
  readonly assistantTranscripts: readonly string[]
  readonly actions: readonly CuaLiveActionTrace[]
  readonly summary: string
  readonly inputTokens: number
  readonly outputTokens: number
}

/** Snapshot exposed to UI control surfaces (floating bar, Computer Use detail page, Desktop tray). */
export interface CuaLiveStatus {
  readonly supported: boolean
  readonly active: boolean
  readonly runId?: string | undefined
  readonly sessionId?: string | undefined
  readonly route?: CuaLiveModelRoute | undefined
  readonly routeMode?: CuaLiveRouteMode | undefined
  readonly degraded: boolean
  readonly muted: boolean
  readonly cursorSpeed: number
  readonly displayId?: number | undefined
  readonly preempted: boolean
  readonly pendingConfirmation?: { readonly token: string; readonly message: string } | undefined
}

/** Input passed to `ctx.cuaLive.start()`. */
export interface CuaLiveStartOptions {
  /** Initial user instruction (text) when started from the chat composer or shortcut. */
  readonly initialInstruction?: string | undefined
  /** Whether to open the microphone audio stream immediately (defaults to config). */
  readonly enableAudio?: boolean | undefined
  /** Explicit override route selected from the floating bar. */
  readonly routeOverride?: CuaLiveModelRoute | undefined
  /** Display ID override; omitted targets the cursor's display. */
  readonly displayId?: number | undefined
  /** Optional cancellation signal. */
  readonly signal?: AbortSignal | undefined
}

/** Minimal hot-frame metadata returned by `liveReadFrame` from the Swift helper. */
export interface LiveHotFramePayload {
  readonly sequence: number
  readonly capturedAtMs: number
  readonly displayId: number
  readonly mimeType: 'image/jpeg'
  readonly data: string
  readonly pixelWidth: number
  readonly pixelHeight: number
  readonly digest: string
  readonly bounds: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
}

/** Single-point AX inspection result from `liveAction: inspectElementAt`. */
export interface LiveInspectedElement {
  readonly found: boolean
  readonly x: number
  readonly y: number
  readonly pid?: number | undefined
  readonly appName?: string | undefined
  readonly bundleId?: string | undefined
  readonly role?: string | undefined
  readonly subrole?: string | undefined
  readonly title?: string | undefined
  readonly description?: string | undefined
  readonly help?: string | undefined
  readonly value?: string | undefined
  readonly identifier?: string | undefined
}

/** Pending live tool call normalized before safeguard screening and execution. */
export interface PendingLiveAction {
  readonly action: string
  readonly args: Record<string, JsonValue>
  readonly irreversible?: boolean | undefined
}
