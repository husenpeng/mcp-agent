/**
 * `@tomato/cua-live`: real-time streaming Computer Use orchestrator.
 * Connects `@tomato/realtime-llm` (primary/fallback WS) + `@tomato/llm` (HTTP fallback & Stage 2 reviewer)
 * to the macOS Swift helper exposed through `ctx.cuaLiveNative`, logs structured `plugin:cua-live/run`
 * records without storing raw video/audio, and injects a concise closing summary into the host Session.
 * @module @tomato/cua-live
 */
import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { Service, type Context, type Volatile } from '@tomato/cordis'
import { CommandDefinitionId } from '@tomato/commands/brand'
import type { CommandInvocation, CommandResult } from '@tomato/commands'
import { HarnessError } from '@tomato/error'
import Schema from '@tomato/schemastery'
import { createUserMessage } from '@tomato/llm'
import { SessionId, appendPluginRecord, type Session } from '@tomato/session'
import type { JsonValue } from '@tomato/util-values'
import type { NativeClient, NativeLiveEvent } from '@tomato/cua/native-client'
import type { CuaLiveControlBridge, CuaLiveControlStatus } from '@tomato/cua'
import { gridToNormalized, runCuaDriver, type DriverAction, type DriverActionOutcome, type DriverBackend, type DriverRunResult } from '@tomato/cua/driver'
import type {} from '@tomato/settings'
import type { RealtimeSession, RealtimeSessionEvent, RealtimeToolDeclaration } from '@tomato/realtime-llm'
import { LiveRouteSelector, groundTargetWithFallback } from './fallback.ts'
import { reviewActionStage2, screenActionStage1 } from './safeguards.ts'
import type {
  CuaLiveActionTrace,
  CuaLiveModelRoute,
  CuaLiveRouteMode,
  CuaLiveRunRecord,
  CuaLiveStartOptions,
  CuaLiveStatus,
  LiveHotFramePayload,
  LiveInspectedElement,
  PendingLiveAction,
} from './types.ts'

export type * from './types.ts'
export { LiveRouteSelector, groundTargetWithFallback } from './fallback.ts'
export { parseReviewerVerdict, reviewActionStage2, screenActionStage1 } from './safeguards.ts'

/** Plugin record type persisted on the host Session envelope with `ignorable: true`. */
export const PLUGIN_RECORD_CUA_LIVE_RUN = 'plugin:cua-live/run'

/** Volatile configuration for CUA Live, editable from the Computer Use detail page. */
export interface Config {
  /** Master switch for CUA Live inside `@tomato/cua-bundle`. */
  enabled?: boolean | Volatile<boolean>
  /** Primary visual-control realtime provider id (e.g. `gemini-live` or `openai-realtime`). */
  primaryProvider?: string | Volatile<string | undefined>
  /** Primary visual-control model id. */
  primaryModel?: string | Volatile<string | undefined>
  /** Ordered secondary fallback routes (supports realtime providers and vision HTTP routes on `ctx.llm`). */
  fallbackRoutes?: readonly CuaLiveModelRoute[] | Volatile<readonly CuaLiveModelRoute[]>
  /** Optional secondary reviewer provider id for Stage 2 semantic safety checks. */
  reviewerProvider?: string | Volatile<string | undefined>
  /** Optional secondary reviewer model id for Stage 2 semantic safety checks. */
  reviewerModel?: string | Volatile<string | undefined>
  /** Maximum model turns for one degraded HTTP fallback driver run. */
  fallbackMaxTurns?: number | Volatile<number>
  /** Wall-clock deadline for one degraded HTTP fallback driver run in milliseconds. */
  fallbackMaxDurationMs?: number | Volatile<number>
  /** Per-turn model output budget for the HTTP fallback driver. */
  fallbackMaxOutputTokens?: number | Volatile<number>
  /** Privacy blocklist (bundle IDs or app names) excluded from `SCContentFilter`. */
  privacyBlocklist?: readonly string[] | Volatile<readonly string[]>
  /** Whether to capture and stream microphone audio by default when Live starts. */
  enableAudio?: boolean | Volatile<boolean>
  /** Default foreground cursor speed multiplier (0.2–10.0). */
  cursorSpeed?: number | Volatile<number>
  /** Maximum session duration in milliseconds before graceful close. */
  maxSessionDurationMs?: number | Volatile<number>
  /** Maximum combined token budget for one live run before stopping. */
  maxTotalTokens?: number | Volatile<number>
  /** Consecutive no-op actions (unchanged frame digest) before triggering fallback vision grounding. */
  noopGroundingThreshold?: number | Volatile<number>
  /** Cooldown in milliseconds before retrying a failed route. */
  routeCooldownMs?: number | Volatile<number>
  /** Timeout in milliseconds for Stage 2 reviewer and fallback grounding calls. */
  auxiliaryTimeoutMs?: number | Volatile<number>
}

interface ConfigInput {
  enabled?: boolean
  primaryProvider?: string
  primaryModel?: string
  fallbackRoutes?: CuaLiveModelRoute[]
  reviewerProvider?: string
  reviewerModel?: string
  fallbackMaxTurns?: number
  fallbackMaxDurationMs?: number
  fallbackMaxOutputTokens?: number
  privacyBlocklist?: string[]
  enableAudio?: boolean
  cursorSpeed?: number
  maxSessionDurationMs?: number
  maxTotalTokens?: number
  noopGroundingThreshold?: number
  routeCooldownMs?: number
  auxiliaryTimeoutMs?: number
}

const routeEntrySchema = Schema.object({
  provider: Schema.string().required(),
  model: Schema.string().required(),
})

export const Config: Schema<ConfigInput, Config> = Schema.object({
  enabled: Schema.boolean().default(true).volatile(),
  primaryProvider: Schema.string().volatile(),
  primaryModel: Schema.string().volatile(),
  fallbackRoutes: Schema.array(routeEntrySchema).default([]).volatile(),
  reviewerProvider: Schema.string().volatile(),
  reviewerModel: Schema.string().volatile(),
  fallbackMaxTurns: Schema.number().step(1).min(1).max(100).default(20).volatile(),
  fallbackMaxDurationMs: Schema.number().step(1).min(5000).max(1_800_000).default(120_000).volatile(),
  fallbackMaxOutputTokens: Schema.number().step(1).min(100).max(8192).default(600).volatile(),
  privacyBlocklist: Schema.array(Schema.string()).default([]).volatile(),
  enableAudio: Schema.boolean().default(true).volatile(),
  cursorSpeed: Schema.number().min(0.2).max(10).default(1.0).volatile(),
  maxSessionDurationMs: Schema.number().step(1).min(30_000).max(3_600_000).default(10 * 60 * 1000).volatile(),
  maxTotalTokens: Schema.number().step(1).min(5_000).max(2_000_000).default(200_000).volatile(),
  noopGroundingThreshold: Schema.number().step(1).min(1).max(5).default(2).volatile(),
  routeCooldownMs: Schema.number().step(1).min(5_000).max(600_000).default(60_000).volatile(),
  auxiliaryTimeoutMs: Schema.number().step(1).min(1_000).max(60_000).default(12_000).volatile(),
})

/** Resolved live settings read fresh from volatile configuration. */
export interface ResolvedCuaLiveConfig {
  readonly enabled: boolean
  readonly primary: CuaLiveModelRoute | undefined
  readonly fallbackRoutes: readonly CuaLiveModelRoute[]
  readonly reviewer: CuaLiveModelRoute | undefined
  readonly fallbackMaxTurns: number
  readonly fallbackMaxDurationMs: number
  readonly fallbackMaxOutputTokens: number
  readonly privacyBlocklist: readonly string[]
  readonly enableAudio: boolean
  readonly cursorSpeed: number
  readonly maxSessionDurationMs: number
  readonly maxTotalTokens: number
  readonly noopGroundingThreshold: number
  readonly routeCooldownMs: number
  readonly auxiliaryTimeoutMs: number
}

function isVolatile<T>(value: T | Volatile<T>): value is Volatile<T> {
  return typeof value === 'object' && value !== null && 'get' in value && typeof value.get === 'function'
}

function readVolatile<T>(value: T | Volatile<T> | undefined): T | undefined {
  if (value === undefined) return undefined
  if (isVolatile(value)) return value.get() as T
  return value
}

function cleanRoute(provider: string | undefined, model: string | undefined): CuaLiveModelRoute | undefined {
  const p = provider?.trim()
  const m = model?.trim()
  return p && m ? { provider: p, model: m } : undefined
}

/**
 * Resolve all CUA Live settings with safe defaults.
 * @param config - Raw or volatile live configuration.
 * @returns Resolved routes, limits, privacy list, and session settings.
 */
export function resolveCuaLiveConfig(config: Config): ResolvedCuaLiveConfig {
  return {
    enabled: readVolatile(config.enabled) ?? true,
    primary: cleanRoute(readVolatile(config.primaryProvider), readVolatile(config.primaryModel)),
    fallbackRoutes: (readVolatile(config.fallbackRoutes) ?? []).filter(r => r.provider.trim() !== '' && r.model.trim() !== ''),
    reviewer: cleanRoute(readVolatile(config.reviewerProvider), readVolatile(config.reviewerModel)),
    fallbackMaxTurns: readVolatile(config.fallbackMaxTurns) ?? 20,
    fallbackMaxDurationMs: readVolatile(config.fallbackMaxDurationMs) ?? 120_000,
    fallbackMaxOutputTokens: readVolatile(config.fallbackMaxOutputTokens) ?? 600,
    privacyBlocklist: (readVolatile(config.privacyBlocklist) ?? []).map(s => s.trim()).filter(Boolean),
    enableAudio: readVolatile(config.enableAudio) ?? true,
    cursorSpeed: readVolatile(config.cursorSpeed) ?? 1.0,
    maxSessionDurationMs: readVolatile(config.maxSessionDurationMs) ?? 10 * 60 * 1000,
    maxTotalTokens: readVolatile(config.maxTotalTokens) ?? 200_000,
    noopGroundingThreshold: readVolatile(config.noopGroundingThreshold) ?? 2,
    routeCooldownMs: readVolatile(config.routeCooldownMs) ?? 60_000,
    auxiliaryTimeoutMs: readVolatile(config.auxiliaryTimeoutMs) ?? 12_000,
  }
}

/** Tool declarations exposed to the realtime visual-control model. */
export const CUA_LIVE_TOOLS: readonly RealtimeToolDeclaration[] = [
  {
    name: 'click',
    description: 'Move visible cursor and click at display coordinates (normalized 0..1 when normalized=true). Set irreversible=true for send/delete/pay actions.',
    parameters: {
      type: 'object',
      properties: {
        x: { type: 'number' },
        y: { type: 'number' },
        normalized: { type: 'boolean' },
        mouseButton: { type: 'string', enum: ['left', 'right', 'middle'] },
        clickCount: { type: 'integer' },
        modifiers: { type: 'array', items: { type: 'string' } },
        targetDescription: { type: 'string' },
        irreversible: { type: 'boolean' },
      },
      required: ['x', 'y'],
    },
  },
  {
    name: 'move',
    description: 'Move visible cursor to display coordinates.',
    parameters: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' }, normalized: { type: 'boolean' } }, required: ['x', 'y'] },
  },
  {
    name: 'drag',
    description: 'Drag from (fromX, fromY) to (toX, toY).',
    parameters: {
      type: 'object',
      properties: {
        fromX: { type: 'number' }, fromY: { type: 'number' },
        toX: { type: 'number' }, toY: { type: 'number' },
        normalized: { type: 'boolean' },
      },
      required: ['fromX', 'fromY', 'toX', 'toY'],
    },
  },
  {
    name: 'scroll',
    description: 'Scroll at display coordinates.',
    parameters: {
      type: 'object',
      properties: { x: { type: 'number' }, y: { type: 'number' }, normalized: { type: 'boolean' }, deltaLinesX: { type: 'integer' }, deltaLinesY: { type: 'integer' } },
      required: ['x', 'y', 'deltaLinesX', 'deltaLinesY'],
    },
  },
  {
    name: 'pressKey',
    description: 'Press a key with optional modifiers.',
    parameters: {
      type: 'object',
      properties: { key: { type: 'string' }, modifiers: { type: 'array', items: { type: 'string' } }, irreversible: { type: 'boolean' } },
      required: ['key'],
    },
  },
  {
    name: 'typeText',
    description: 'Type short literal ASCII text into the focused control.',
    parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
  },
  {
    name: 'focusApp',
    description: 'Bring a running application to the foreground by name or bundle ID.',
    parameters: { type: 'object', properties: { selector: { type: 'string' } }, required: ['selector'] },
  },
  {
    name: 'inspectElementAt',
    description: 'Single-point accessibility lookup at (x, y) without scanning the whole tree.',
    parameters: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' }, normalized: { type: 'boolean' } }, required: ['x', 'y'] },
  },
  {
    name: 'overlay_annotate',
    description: 'Draw circles, rectangles, arrows, or text hints over the screen.',
    parameters: {
      type: 'object',
      properties: {
        shapes: { type: 'array', items: { type: 'object' } },
        text: { type: 'string' },
        ttlMs: { type: 'integer' },
      },
    },
  },
  {
    name: 'request_frame',
    description: 'Pull the freshest hot display frame from memory immediately.',
    parameters: { type: 'object', properties: {} },
  },
]

const LIVE_SYSTEM_PROMPT = [
  'You are Tomato CUA Live, a real-time macOS desktop collaborator.',
  'Screen frames arrive on event triggers (speech, completed actions, window changes, or request_frame).',
  'Execute concise foreground actions, annotate on screen when teaching or pointing, and set irreversible=true before sending messages, deleting files, or making payments.',
  'Respect user preemption immediately: when the human moves the mouse or speaks, stop and listen.',
].join('\n')

declare module '@tomato/cordis' {
  interface Context {
    /** Real-time streaming Computer Use orchestrator. */
    cuaLive: CuaLiveService
  }
}

declare module '@tomato/session/types' {
  interface PluginRecordMap {
    /** Compact structured record of one CUA Live run; raw screen frames and PCM audio are excluded. */
    'plugin:cua-live/run': Record<string, JsonValue>
  }
}

declare module '@tomato/llm' {
  interface MessageSourceMap {
    'cua-live-summary': { kind: 'cua-live-summary'; runId: string }
    'cua-live-http-fallback': { kind: 'cua-live-http-fallback' }
  }
  interface LlmRequestPurposeMap {
    'cua-live-fallback': true
  }
}

interface PendingConfirmWaiter {
  readonly token: string
  readonly message: string
  readonly resolve: (approved: boolean) => void
}

/** Active run state owned by `CuaLiveService`; at most one desktop live run is active at a time. */
interface ActiveLiveRun {
  readonly runId: string
  readonly session: Session
  readonly startedAtMs: number
  readonly native: NativeClient
  readonly controller: AbortController
  readonly actions: CuaLiveActionTrace[]
  readonly userTranscripts: string[]
  readonly assistantTranscripts: string[]
  route: CuaLiveModelRoute
  routeMode: CuaLiveRouteMode
  realtime: RealtimeSession | undefined
  unsubscribeRealtime: (() => void) | undefined
  unsubscribeNative: (() => void) | undefined
  displayId: number | undefined
  muted: boolean
  cursorSpeed: number
  preempted: boolean
  failoverCount: number
  fallbackGroundingCount: number
  consecutiveNoopCount: number
  lastFrameDigest: string | undefined
  inputTokens: number
  outputTokens: number
  pendingConfirm: PendingConfirmWaiter | undefined
  durationTimer: ReturnType<typeof setTimeout> | undefined
  fallbackAbort: AbortController | undefined
  fallbackTask: Promise<void> | undefined
  closing: Promise<CuaLiveRunRecord> | undefined
}

/**
 * Cordis Service owning CUA Live session lifecycle, event-driven frame push,
 * dual-trigger primary->fallback failover & precision grounding, two-stage safeguards,
 * and structured `plugin:cua-live/run` persistence.
 */
export default class CuaLiveService extends Service {
  static override readonly name = 'cua-live'
  static readonly Config = Config

  private activeRun: ActiveLiveRun | undefined
  private readonly statusListeners = new Set<(status: CuaLiveStatus) => void>()
  private readonly selector: LiveRouteSelector

  constructor(ctx: Context, private readonly liveConfig: Config = {}) {
    super(ctx, 'cuaLive')
    this.selector = new LiveRouteSelector(resolveCuaLiveConfig(liveConfig).routeCooldownMs)
    const bridge: CuaLiveControlBridge = {
      getControlStatus: () => this.toControlStatus(),
      startFromRemote: (sessionId?: string, instruction?: string) => this.startFromRemote(sessionId, instruction),
      stopFromRemote: (reason?: string) => this.stopFromRemote(reason),
      toggleFromRemote: (sessionId?: string) => this.toggleFromRemote(sessionId),
    }
    ctx.provide('cuaLiveControl', bridge)
    ctx.inject(['settings'], (scoped) => {
      scoped.settings.configure({}, this.ctx.fiber)
    })
    ctx.inject(['commands'], (scoped) => {
      scoped.commands.register({
        definitionId: CommandDefinitionId('@tomato/cua-live'),
        name: 'live',
        description: 'Start, steer, check status, or stop CUA Live real-time desktop control',
        input: { hint: '[<instruction>|status|stop|display|speed <0.2-10>]' },
        handler: invocation => this.handleSlashCommand(invocation),
      })
    })
    ctx.effect(() => async () => {
      if (ctx.get('cuaLiveControl') === bridge) ctx.provide('cuaLiveControl', undefined)
      await this.stop('plugin_disposed')
    })
  }

  private toControlStatus(): CuaLiveControlStatus {
    const status = this.getStatus()
    return {
      supported: status.supported,
      active: status.active,
      degraded: status.degraded,
      preempted: status.preempted,
      muted: status.muted,
      cursorSpeed: status.cursorSpeed,
      ...status.route === undefined ? {} : { routeLabel: `${status.route.provider}/${status.route.model}` },
      ...status.sessionId === undefined ? {} : { sessionId: status.sessionId },
    }
  }

  private resolveTargetSession(sessionId?: string): Session {
    const sessions = this.ctx.get('sessions')
    if (sessions === undefined) {
      throw new HarnessError('Session store is unavailable for CUA Live', 'CUA_LIVE_NO_SESSION')
    }
    if (sessionId !== undefined && sessionId.trim() !== '') {
      const existing = sessions.get(SessionId(sessionId.trim()))
      if (existing !== undefined) return existing
    }
    const all = sessions.list()
    const latest = all[all.length - 1]
    if (latest !== undefined) return latest
    return sessions.create(SessionId(`cua-live-${randomUUID()}`))
  }

  private async startFromRemote(sessionId?: string, instruction?: string): Promise<CuaLiveControlStatus> {
    if (this.activeRun !== undefined) {
      if (instruction !== undefined && instruction.trim() !== '') {
        await this.sendUserText(instruction)
      }
      return this.toControlStatus()
    }
    const session = this.resolveTargetSession(sessionId)
    await this.start(session, instruction !== undefined && instruction.trim() !== '' ? { initialInstruction: instruction } : {})
    return this.toControlStatus()
  }

  private async stopFromRemote(reason: string = 'ui_stopped'): Promise<CuaLiveControlStatus> {
    await this.stop(reason)
    return this.toControlStatus()
  }

  private async toggleFromRemote(sessionId?: string): Promise<CuaLiveControlStatus> {
    if (this.activeRun !== undefined) {
      await this.stop('hotkey_toggled_off')
      return this.toControlStatus()
    }
    return this.startFromRemote(sessionId)
  }

  private async handleSlashCommand(invocation: CommandInvocation): Promise<CommandResult> {
    const raw = invocation.rawInput.trim()
    const lower = raw.toLowerCase()
    if (lower === 'status') {
      const status = this.getStatus()
      if (!status.supported) return { kind: 'error', text: 'CUA Live is not supported or disabled on this host.' }
      if (!status.active) return { kind: 'success', text: 'CUA Live is idle. Run `/live <instruction>` or press Cmd+Shift+L to start.' }
      const route = status.route !== undefined ? `${status.route.provider}/${status.route.model}` : 'unknown'
      return {
        kind: 'success',
        text: `CUA Live is active (${route}${status.degraded ? ', fallback mode' : ''}${status.preempted ? ', paused by mouse' : ''}, speed ${status.cursorSpeed}x).`,
      }
    }
    if (lower === 'stop') {
      const record = await this.stop('slash_command_stop')
      return record === undefined
        ? { kind: 'success', text: 'CUA Live is not running.' }
        : { kind: 'success', text: `Stopped CUA Live. ${record.summary}` }
    }
    if (lower === 'display') {
      if (this.activeRun === undefined) return { kind: 'error', text: 'CUA Live is not running.' }
      await this.switchDisplay()
      return { kind: 'success', text: `Switched CUA Live display to ${String(this.getStatus().displayId ?? 'next')}.` }
    }
    if (lower.startsWith('speed ')) {
      const parsed = Number(raw.slice('speed '.length).trim())
      if (!Number.isFinite(parsed) || parsed < 0.2 || parsed > 10) {
        return { kind: 'error', text: 'Usage: /live speed <0.2-10>' }
      }
      if (this.activeRun === undefined) return { kind: 'error', text: 'CUA Live is not running.' }
      await this.setCursorSpeed(parsed)
      return { kind: 'success', text: `Set CUA Live cursor speed to ${parsed}x.` }
    }
    try {
      if (this.activeRun !== undefined) {
        if (raw === '') return { kind: 'success', text: 'CUA Live is already running. Use `/live stop` to end or type an instruction to steer.' }
        await this.sendUserText(raw)
        return { kind: 'success', text: `Sent live steering instruction: ${raw}` }
      }
      const status = await this.start(invocation.agent.session, raw !== '' ? { initialInstruction: raw } : {})
      const route = status.route !== undefined ? `${status.route.provider}/${status.route.model}` : 'default'
      return {
        kind: 'success',
        text: `Started CUA Live on ${route}${status.degraded ? ' (fallback mode)' : ''}. Move mouse to pause, press Esc twice or run \`/live stop\` to stop.`,
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { kind: 'error', text: message }
    }
  }

  /** Whether this host has a native provider advertising `cuaLiveNative` and CUA Live is enabled. */
  get supported(): boolean {
    return resolveCuaLiveConfig(this.liveConfig).enabled && this.ctx.get('cuaLiveNative') !== undefined
  }

  /** Current resolved configuration snapshot. */
  get resolvedConfig(): ResolvedCuaLiveConfig {
    return resolveCuaLiveConfig(this.liveConfig)
  }

  /**
   * Current live status snapshot for UI badges, floating bar, and Desktop tray.
   * @returns Current live status and any pending confirmation.
   */
  getStatus(): CuaLiveStatus {
    const run = this.activeRun
    if (run === undefined) {
      return {
        supported: this.supported,
        active: false,
        degraded: false,
        muted: false,
        cursorSpeed: this.resolvedConfig.cursorSpeed,
        preempted: false,
      }
    }
    return {
      supported: this.supported,
      active: true,
      runId: run.runId,
      sessionId: run.session.id,
      route: run.route,
      routeMode: run.routeMode,
      degraded: run.routeMode !== 'primary-realtime',
      muted: run.muted,
      cursorSpeed: run.cursorSpeed,
      displayId: run.displayId,
      preempted: run.preempted,
      ...run.pendingConfirm === undefined ? {} : {
        pendingConfirmation: { token: run.pendingConfirm.token, message: run.pendingConfirm.message },
      },
    }
  }

  /**
   * Subscribe to live status transitions; returns a disposer.
   * @param listener - Callback invoked with each updated status snapshot.
   * @returns Disposer removing the listener.
   */
  onStatusChange(listener: (status: CuaLiveStatus) => void): () => void {
    this.statusListeners.add(listener)
    return () => { this.statusListeners.delete(listener) }
  }

  private publishStatus(): void {
    const snapshot = this.getStatus()
    for (const listener of [...this.statusListeners]) {
      try { listener(snapshot) } catch { /* isolate UI observer failures */ }
    }
  }

  /**
   * Start one full-duplex CUA Live run bound to `session`.
   * Resolves `primary` -> `fallback[]` automatically and fails over transparently if `primary` cannot connect.
   * @param session - Host session receiving the closing summary.
   * @param options - Optional initial instruction, route override, audio, display, and cancellation.
   * @returns Status of the started live run.
   */
  async start(session: Session, options: CuaLiveStartOptions = {}): Promise<CuaLiveStatus> {
    if (this.activeRun !== undefined) {
      throw new HarnessError('A CUA Live session is already active; stop it before starting another', 'CUA_LIVE_ALREADY_ACTIVE')
    }
    const cfg = this.resolvedConfig
    if (!cfg.enabled) {
      throw new HarnessError('CUA Live is disabled in configuration', 'CUA_LIVE_DISABLED')
    }
    const nativeHost = this.ctx.get('cuaLiveNative')
    if (nativeHost === undefined) {
      throw new HarnessError('CUA Live requires a macOS native Computer Use host', 'CUA_LIVE_UNSUPPORTED')
    }

    const realtimeLlm = this.ctx.get('realtimeLlm')
    const candidates = options.routeOverride !== undefined
      ? [{
        route: options.routeOverride,
        mode: (realtimeLlm?.getProvider(options.routeOverride.provider) !== undefined ? 'primary-realtime' : 'fallback-vision-http') as CuaLiveRouteMode,
      }]
      : this.selector.resolveCandidates(cfg.primary, cfg.fallbackRoutes, realtimeLlm)

    const firstCandidate = candidates[0]
    if (firstCandidate === undefined) {
      throw new HarnessError(
        'No CUA Live primary or fallback model route is configured. Configure one in Plugins -> Computer Use.',
        'CUA_LIVE_NO_MODEL_ROUTE',
      )
    }

    const controller = new AbortController()
    if (options.signal !== undefined) {
      if (options.signal.aborted) controller.abort(options.signal.reason)
      else options.signal.addEventListener('abort', () => { controller.abort(options.signal?.reason) }, { once: true })
    }

    const native = nativeHost.connect()
    const runId = `cua-live-${randomUUID()}`
    let selectedRoute = firstCandidate.route
    let selectedMode = firstCandidate.mode
    let realtime: RealtimeSession | undefined
    let failoverCount = 0

    for (let index = 0; index < candidates.length; index++) {
      const candidate = candidates[index]
      if (candidate === undefined) continue
      selectedRoute = candidate.route
      selectedMode = candidate.mode
      if (candidate.mode === 'fallback-vision-http' || realtimeLlm === undefined) break
      try {
        realtime = await realtimeLlm.connect({
          provider: candidate.route.provider,
          model: candidate.route.model,
          systemInstruction: LIVE_SYSTEM_PROMPT,
          tools: CUA_LIVE_TOOLS,
          signal: controller.signal,
        })
        break
      } catch {
        this.selector.markFailed(candidate.route)
        failoverCount += 1
        if (index === candidates.length - 1) {
          await native.dispose().catch(() => undefined)
          throw new HarnessError('All configured CUA Live primary and fallback model routes failed to connect', 'CUA_LIVE_CONNECT_FAILED')
        }
      }
    }

    const badge = this.formatModelBadge(selectedRoute, selectedMode)
    const startReply = await native.request('liveStart', {
      ...options.displayId === undefined ? {} : { displayId: options.displayId },
      blockedApps: [...cfg.privacyBlocklist],
      cursorSpeed: cfg.cursorSpeed,
      enableAudio: options.enableAudio ?? cfg.enableAudio,
      enableOverlay: true,
      modelBadge: badge,
    }, controller.signal) as { display?: { displayId?: number } }

    const run: ActiveLiveRun = {
      runId,
      session,
      startedAtMs: Date.now(),
      native,
      controller,
      actions: [],
      userTranscripts: options.initialInstruction ? [options.initialInstruction] : [],
      assistantTranscripts: [],
      route: selectedRoute,
      routeMode: selectedMode,
      realtime,
      unsubscribeRealtime: undefined,
      unsubscribeNative: undefined,
      displayId: startReply.display?.displayId,
      muted: false,
      cursorSpeed: cfg.cursorSpeed,
      preempted: false,
      failoverCount,
      fallbackGroundingCount: 0,
      consecutiveNoopCount: 0,
      lastFrameDigest: undefined,
      inputTokens: 0,
      outputTokens: 0,
      pendingConfirm: undefined,
      durationTimer: undefined,
      fallbackAbort: undefined,
      fallbackTask: undefined,
      closing: undefined,
    }
    this.activeRun = run

    run.unsubscribeNative = native.onLiveEvent((event) => {
      void this.handleNativeEvent(run, event)
    })
    if (realtime !== undefined) {
      this.bindRealtimeSession(run, realtime)
    }
    run.durationTimer = setTimeout(() => {
      void this.stop('max_duration_reached')
    }, cfg.maxSessionDurationMs)

    // Event-driven initial frame push + optional initial instruction.
    await this.pushHotFrame(run, 'session_start').catch(() => undefined)
    if (options.initialInstruction !== undefined && options.initialInstruction.trim() !== '') {
      await this.sendUserText(options.initialInstruction)
    }
    this.publishStatus()
    return this.getStatus()
  }

  /**
   * Send a user text instruction or steering message into the active CUA Live run.
   * @param text - User instruction; blank text is ignored.
   */
  async sendUserText(text: string): Promise<void> {
    const run = this.activeRun
    if (run === undefined) throw new HarnessError('No active CUA Live session', 'CUA_LIVE_NOT_ACTIVE')
    const trimmed = text.trim()
    if (trimmed === '') return
    run.preempted = false
    run.userTranscripts.push(trimmed)
    // Event trigger: push fresh frame right as user issues a new instruction.
    await this.pushHotFrame(run, 'user_text').catch(() => undefined)
    if (run.realtime !== undefined && run.realtime.connected) {
      await run.realtime.sendText(trimmed)
    } else if (run.routeMode === 'fallback-vision-http') {
      this.startHttpFallbackLoop(run, trimmed)
    }
    this.publishStatus()
  }

  /**
   * Resolve a pending Stage 2 confirmation prompt (from overlay button, voice "continue", or hotkey).
   * @param token - Pending confirmation token.
   * @param approved - Whether the human approved the action.
   * @returns True when a matching pending confirmation was settled.
   */
  resolveConfirmation(token: string, approved: boolean): boolean {
    const run = this.activeRun
    if (run?.pendingConfirm === undefined || run.pendingConfirm.token !== token) return false
    const waiter = run.pendingConfirm
    run.pendingConfirm = undefined
    void run.native.request('liveOverlay', { clearConfirmation: true }, run.controller.signal).catch(() => undefined)
    waiter.resolve(approved)
    this.publishStatus()
    return true
  }

  /**
   * Switch active display on multi-monitor macOS setups.
   * @param displayId - Optional target display id; omission lets the helper choose.
   */
  async switchDisplay(displayId?: number): Promise<void> {
    const run = this.activeRun
    if (run === undefined) return
    const result = await run.native.request('liveSwitchDisplay', displayId === undefined ? {} : { displayId }, run.controller.signal) as {
      display?: { displayId?: number }
    }
    run.displayId = result.display?.displayId
    await this.pushHotFrame(run, 'display_switched').catch(() => undefined)
    this.publishStatus()
  }

  /**
   * Update cursor speed on the active live session.
   * @param speed - Multiplier between 0.2 and 10.
   */
  async setCursorSpeed(speed: number): Promise<void> {
    const run = this.activeRun
    if (run === undefined) return
    run.cursorSpeed = speed
    await run.native.request('liveAction', { action: 'setCursorSpeed', cursorSpeed: speed }, run.controller.signal)
    this.publishStatus()
  }

  /**
   * Stop the active CUA Live session, release native capture/audio/overlay/tap,
   * persist `plugin:cua-live/run` (`ignorable: true`), and inject one concise summary into the host Session.
   * @param reason - Closing reason stored on the run record.
   * @returns The persisted run record, or undefined when no run is active.
   */
  async stop(reason: string = 'user_stopped'): Promise<CuaLiveRunRecord | undefined> {
    const run = this.activeRun
    if (run === undefined) return undefined
    if (run.closing !== undefined) return run.closing
    run.closing = (async () => {
      if (run.durationTimer !== undefined) clearTimeout(run.durationTimer)
      if (run.pendingConfirm !== undefined) {
        run.pendingConfirm.resolve(false)
        run.pendingConfirm = undefined
      }
      run.unsubscribeRealtime?.()
      run.unsubscribeNative?.()
      run.fallbackAbort?.abort('live_stopped')
      await run.realtime?.close(reason).catch(() => undefined)
      await run.native.request('liveStop', {}, new AbortController().signal).catch(() => undefined)
      run.controller.abort(reason)
      await run.native.dispose().catch(() => undefined)

      const record: CuaLiveRunRecord = {
        version: 1,
        runId: run.runId,
        startedAtMs: run.startedAtMs,
        endedAtMs: Date.now(),
        endReason: reason,
        activeRoute: run.route,
        routeMode: run.routeMode,
        failoverCount: run.failoverCount,
        fallbackGroundingCount: run.fallbackGroundingCount,
        userTranscripts: [...run.userTranscripts],
        assistantTranscripts: [...run.assistantTranscripts],
        actions: [...run.actions],
        summary: this.buildClosingSummary(run, reason),
        inputTokens: run.inputTokens,
        outputTokens: run.outputTokens,
      }

      const recordData: Record<string, JsonValue> = {
        version: record.version,
        runId: record.runId,
        startedAtMs: record.startedAtMs,
        endedAtMs: record.endedAtMs,
        endReason: record.endReason,
        activeRoute: { provider: record.activeRoute.provider, model: record.activeRoute.model },
        routeMode: record.routeMode,
        failoverCount: record.failoverCount,
        fallbackGroundingCount: record.fallbackGroundingCount,
        userTranscripts: [...record.userTranscripts],
        assistantTranscripts: [...record.assistantTranscripts],
        actionCount: record.actions.length,
        summary: record.summary,
        inputTokens: record.inputTokens,
        outputTokens: record.outputTokens,
      }

      try {
        appendPluginRecord(run.session, PLUGIN_RECORD_CUA_LIVE_RUN, recordData)
        run.session.append('user/message', createUserMessage({
          content: [{ type: 'text', text: `[CUA Live summary] ${record.summary}` }],
          source: { kind: 'cua-live-summary', runId: run.runId },
        }), { surfaceOp: 'append' })
      } catch {
        // Host session may already be closed when shutting down the plugin.
      }

      if (this.activeRun === run) this.activeRun = undefined
      this.publishStatus()
      return record
    })()
    return run.closing
  }

  private bindRealtimeSession(run: ActiveLiveRun, realtime: RealtimeSession): void {
    run.unsubscribeRealtime?.()
    run.unsubscribeRealtime = realtime.onEvent((event) => {
      void this.handleRealtimeEvent(run, event)
    })
  }

  private async handleNativeEvent(run: ActiveLiveRun, event: NativeLiveEvent): Promise<void> {
    if (this.activeRun !== run) return
    switch (event.event) {
      case 'audioChunk': {
        if (run.muted || run.preempted) return
        const pcm16Base64 = typeof event.pcm16Base64 === 'string' ? event.pcm16Base64 : undefined
        const sampleRate = typeof event.sampleRate === 'number' ? event.sampleRate : 16000
        if (pcm16Base64 !== undefined && run.realtime?.connected) {
          await run.realtime.sendAudio({ pcm16Base64, sampleRate }).catch(() => undefined)
        }
        break
      }
      case 'preempted': {
        run.preempted = true
        if (run.pendingConfirm !== undefined) {
          this.resolveConfirmation(run.pendingConfirm.token, false)
        }
        await run.realtime?.interrupt('physical_mouse').catch(() => undefined)
        await run.native.request('liveOverlay', { status: 'Paused (you have control)' }, run.controller.signal).catch(() => undefined)
        this.publishStatus()
        break
      }
      case 'stopped': {
        const stopReason = typeof event.reason === 'string' ? event.reason : 'overlay_stop'
        await this.stop(stopReason)
        break
      }
      case 'muteChanged': {
        run.muted = event.muted === true
        this.publishStatus()
        break
      }
      case 'cursorSpeedChanged': {
        if (typeof event.cursorSpeed === 'number') run.cursorSpeed = event.cursorSpeed
        this.publishStatus()
        break
      }
      case 'userText': {
        if (typeof event.text === 'string') {
          await this.sendUserText(event.text).catch(() => undefined)
        }
        break
      }
      case 'confirmDecision': {
        if (typeof event.token === 'string') {
          this.resolveConfirmation(event.token, event.approved === true)
        }
        break
      }
      default:
        break
    }
  }

  private async handleRealtimeEvent(run: ActiveLiveRun, event: RealtimeSessionEvent): Promise<void> {
    if (this.activeRun !== run) return
    switch (event.type) {
      case 'transcript.user': {
        if (event.final && event.text.trim() !== '') {
          run.userTranscripts.push(event.text.trim())
          if (run.pendingConfirm !== undefined && /^(继续|确认|允许|好|yes|continue|allow|proceed)$/iu.test(event.text.trim())) {
            this.resolveConfirmation(run.pendingConfirm.token, true)
          } else {
            // Event trigger: fresh screen frame when user finishes speaking.
            await this.pushHotFrame(run, 'speech_end').catch(() => undefined)
          }
        }
        break
      }
      case 'transcript.assistant': {
        if (event.text.trim() !== '') run.assistantTranscripts.push(event.text)
        break
      }
      case 'audio.output': {
        await run.native.request('liveAudio', { pcm16Base64: event.pcm16Base64, sampleRate: event.sampleRate }, run.controller.signal).catch(() => undefined)
        break
      }
      case 'interrupted': {
        await run.native.request('liveAudio', { interrupt: true }, run.controller.signal).catch(() => undefined)
        break
      }
      case 'usage': {
        run.inputTokens += event.inputTokens
        run.outputTokens += event.outputTokens
        if (run.inputTokens + run.outputTokens >= this.resolvedConfig.maxTotalTokens) {
          await this.stop('token_budget_reached')
        }
        break
      }
      case 'tool.call': {
        const result = await this.executeToolCall(run, event.name, event.arguments)
        await run.realtime?.sendToolResult(event.callId, event.name, result.output, result.isError).catch(() => undefined)
        break
      }
      case 'error': {
        if (event.retryable) {
          await this.failoverToNextRoute(run, `${event.code}: ${event.message}`)
        }
        break
      }
      default:
        break
    }
  }

  /** Trigger A: live session-level availability failover from `primary` to the next healthy `fallback[]` route. */
  private async failoverToNextRoute(run: ActiveLiveRun, reason: string): Promise<void> {
    this.selector.markFailed(run.route)
    const cfg = this.resolvedConfig
    const realtimeLlm = this.ctx.get('realtimeLlm')
    const nextCandidates = this.selector.resolveCandidates(undefined, cfg.fallbackRoutes, realtimeLlm)
    const next = nextCandidates[0]
    if (next === undefined) {
      await this.stop(`route_failed: ${reason}`)
      return
    }
    run.unsubscribeRealtime?.()
    await run.realtime?.close('failover').catch(() => undefined)
    run.realtime = undefined
    run.route = next.route
    run.routeMode = next.mode
    run.failoverCount += 1

    if (next.mode === 'fallback-realtime' && realtimeLlm !== undefined) {
      try {
        const session = await realtimeLlm.connect({
          provider: next.route.provider,
          model: next.route.model,
          systemInstruction: LIVE_SYSTEM_PROMPT,
          tools: CUA_LIVE_TOOLS,
          resumeSummary: this.buildClosingSummary(run, 'failover'),
          signal: run.controller.signal,
        })
        run.realtime = session
        this.bindRealtimeSession(run, session)
      } catch {
        await this.failoverToNextRoute(run, 'realtime_fallback_connect_failed')
        return
      }
    }

    await run.native.request('liveOverlay', {
      status: next.mode === 'fallback-vision-http' ? 'Live (HTTP Fallback)' : 'Live (Backup Realtime)',
      modelBadge: this.formatModelBadge(run.route, run.routeMode),
    }, run.controller.signal).catch(() => undefined)
    this.publishStatus()
  }

  /**
   * Execute one model-requested desktop tool call through:
   * 1) Optional Trigger-B fallback vision grounding after consecutive no-op actions;
   * 2) Stage 1 local screening + single-point AX;
   * 3) Stage 2 reviewer model & inline overlay confirmation when flagged;
   * 4) Action execution + post-action hot-frame event push.
   * @param run - Active live run owning safety state and native controls.
   * @param toolName - Live tool vocabulary action name.
   * @param rawArgs - Model-supplied tool arguments.
   * @returns Native tool output and whether the action failed or was rejected.
   */
  async executeToolCall(
    run: ActiveLiveRun,
    toolName: string,
    rawArgs: Record<string, JsonValue>,
  ): Promise<{ output: JsonValue; isError: boolean }> {
    if (run.preempted) {
      return { output: { rejected: true, reason: 'User physically preempted control; wait for new instruction.' }, isError: true }
    }
    if (toolName === 'request_frame') {
      const frame = await this.pushHotFrame(run, 'model_requested')
      return {
        output: { sequence: frame.sequence, digest: frame.digest, width: frame.pixelWidth, height: frame.pixelHeight },
        isError: false,
      }
    }
    if (toolName === 'overlay_annotate') {
      const res = await run.native.request('liveOverlay', rawArgs, run.controller.signal)
      return { output: res, isError: false }
    }

    const args: Record<string, JsonValue> = { ...rawArgs }
    const cfg = this.resolvedConfig
    let groundedByFallback = false

    // Trigger B: capability fallback — after consecutive no-op actions,
    // ground target coordinates with a strong fallback vision model.
    if (toolName === 'click' && run.consecutiveNoopCount >= cfg.noopGroundingThreshold && cfg.fallbackRoutes.length > 0) {
      const latestFrame = await this.readHotFrame(run).catch(() => undefined)
      const targetDesc = typeof args.targetDescription === 'string'
        ? args.targetDescription
        : run.userTranscripts[run.userTranscripts.length - 1] ?? 'active UI target'
      if (latestFrame !== undefined) {
        const grounded = await groundTargetWithFallback({
          llm: this.ctx.get('llm'),
          fallbacks: cfg.fallbackRoutes,
          targetDescription: targetDesc,
          frame: latestFrame,
          attachments: this.ctx.get('attachments'),
          timeoutMs: cfg.auxiliaryTimeoutMs,
          signal: run.controller.signal,
        })
        if (grounded?.found && grounded.x !== undefined && grounded.y !== undefined) {
          args.x = grounded.x
          args.y = grounded.y
          args.normalized = grounded.normalized
          groundedByFallback = true
          run.fallbackGroundingCount += 1
          run.consecutiveNoopCount = 0
        }
      }
    }

    // Single-point AX probe at target coordinate for Stage 1 sensitivity check.
    let inspected: LiveInspectedElement | undefined
    if ((toolName === 'click' || toolName === 'drag') && typeof args.x === 'number' && typeof args.y === 'number') {
      try {
        const rawInspected = await run.native.request('liveAction', {
          action: 'inspectElementAt',
          x: args.x,
          y: args.y,
          normalized: args.normalized === true,
        }, run.controller.signal)
        if (typeof rawInspected === 'object' && rawInspected !== null && !Array.isArray(rawInspected) && typeof rawInspected.found === 'boolean') {
          inspected = {
            found: rawInspected.found,
            x: typeof rawInspected.x === 'number' ? rawInspected.x : args.x,
            y: typeof rawInspected.y === 'number' ? rawInspected.y : args.y,
            appName: typeof rawInspected.appName === 'string' ? rawInspected.appName : undefined,
            bundleId: typeof rawInspected.bundleId === 'string' ? rawInspected.bundleId : undefined,
            role: typeof rawInspected.role === 'string' ? rawInspected.role : undefined,
            title: typeof rawInspected.title === 'string' ? rawInspected.title : undefined,
            description: typeof rawInspected.description === 'string' ? rawInspected.description : undefined,
            help: typeof rawInspected.help === 'string' ? rawInspected.help : undefined,
            value: typeof rawInspected.value === 'string' ? rawInspected.value : undefined,
            identifier: typeof rawInspected.identifier === 'string' ? rawInspected.identifier : undefined,
          }
        }
      } catch {
        inspected = undefined
      }
    }

    const pending: PendingLiveAction = {
      action: toolName,
      args,
      irreversible: args.irreversible === true,
    }
    let verdict = screenActionStage1(pending, inspected)
    let humanApproved: boolean | undefined

    if (verdict.decision !== 'allow') {
      const reviewerRoute = cfg.reviewer ?? cfg.fallbackRoutes[0]
      const reviewerFrame = await this.readHotFrame(run).catch(() => undefined)
      verdict = await reviewActionStage2({
        llm: this.ctx.get('llm'),
        route: reviewerRoute,
        pending,
        stage1: verdict,
        userIntent: run.userTranscripts.slice(-2).join(' | '),
        recentActions: run.actions.map(a => `${a.action}(${a.targetSummary ?? ''})`),
        ...reviewerFrame === undefined ? {} : { frame: reviewerFrame },
        attachments: this.ctx.get('attachments'),
        timeoutMs: cfg.auxiliaryTimeoutMs,
        signal: run.controller.signal,
      })

      if (verdict.decision === 'block') {
        run.actions.push({
          timestampMs: Date.now(),
          action: toolName,
          route: run.route,
          routeMode: run.routeMode,
          targetSummary: verdict.targetSummary,
          groundedByFallback,
          safeguard: verdict,
          executed: false,
        })
        return { output: { blocked: true, reason: verdict.reason }, isError: true }
      }

      if (verdict.decision === 'require_confirm') {
        humanApproved = await this.awaitHumanConfirmation(run, verdict.reason)
        if (!humanApproved) {
          run.actions.push({
            timestampMs: Date.now(),
            action: toolName,
            route: run.route,
            routeMode: run.routeMode,
            targetSummary: verdict.targetSummary,
            groundedByFallback,
            safeguard: verdict,
            executed: false,
            humanApproved: false,
          })
          return { output: { cancelledByHuman: true, reason: verdict.reason }, isError: true }
        }
      }
    }

    // Dispatch the validated foreground HID / helper action.
    const nativeArgs: Record<string, JsonValue> = { action: toolName }
    for (const [k, v] of Object.entries(args)) {
      if (k === 'irreversible' || k === 'targetDescription') continue
      nativeArgs[k] = v
    }
    const actionResult = await run.native.request('liveAction', nativeArgs, run.controller.signal)

    // Event trigger: push fresh frame after action settles and check whether the screen changed.
    const beforeDigest = run.lastFrameDigest
    const afterFrame = await this.pushHotFrame(run, `after_${toolName}`).catch(() => undefined)
    const frameChanged = afterFrame === undefined || beforeDigest === undefined ? undefined : afterFrame.digest !== beforeDigest
    if (frameChanged === false && (toolName === 'click' || toolName === 'pressKey')) {
      run.consecutiveNoopCount += 1
    } else if (frameChanged === true) {
      run.consecutiveNoopCount = 0
    }

    run.actions.push({
      timestampMs: Date.now(),
      action: toolName,
      route: run.route,
      routeMode: run.routeMode,
      targetSummary: verdict.targetSummary,
      groundedByFallback,
      safeguard: verdict,
      executed: true,
      humanApproved,
      frameChanged,
    })

    return { output: actionResult, isError: false }
  }

  private async awaitHumanConfirmation(run: ActiveLiveRun, reason: string): Promise<boolean> {
    const token = `confirm-${randomUUID().slice(0, 8)}`
    const message = `Confirm risky action: ${reason}`
    await run.native.request('liveOverlay', { confirmToken: token, confirmMessage: message }, run.controller.signal).catch(() => undefined)
    return new Promise<boolean>((resolve) => {
      run.pendingConfirm = { token, message, resolve }
      this.publishStatus()
    })
  }

  /** Start or restart the degraded HTTP driver loop for one user instruction. */
  private startHttpFallbackLoop(run: ActiveLiveRun, instruction: string): void {
    run.fallbackAbort?.abort('new_instruction')
    const abort = new AbortController()
    run.fallbackAbort = abort
    const task = this.runVisionHttpFallbackLoop(run, instruction, abort).catch(() => undefined).finally(() => {
      if (run.fallbackAbort === abort) {
        run.fallbackAbort = undefined
        run.fallbackTask = undefined
      }
    })
    run.fallbackTask = task
  }

  /**
   * Degraded event-driven HTTP vision loop: the shared driver captures the hot
   * frame per turn, streams line commands, and routes every action through the
   * existing Stage 1/Stage 2 safeguards and liveAction path.
   */
  private async runVisionHttpFallbackLoop(run: ActiveLiveRun, instruction: string, abort: AbortController): Promise<void> {
    const llm = this.ctx.get('llm')
    const attachments = this.ctx.get('attachments')
    if (llm === undefined || attachments === undefined) return
    const cfg = this.resolvedConfig
    const used = run.inputTokens + run.outputTokens
    const remainingTokens = cfg.maxTotalTokens - used
    if (remainingTokens <= 0) {
      await this.stop('token_budget_reached')
      return
    }
    const remainingMs = cfg.maxSessionDurationMs - (Date.now() - run.startedAtMs)
    if (remainingMs <= 0) {
      await this.stop('max_duration_reached')
      return
    }
    const signal = AbortSignal.any([run.controller.signal, abort.signal])
    const backend: DriverBackend = {
      observe: async (signal) => {
        const frame = await this.readHotFrame(run, signal)
        return {
          data: Buffer.from(frame.data, 'base64'),
          mediaType: frame.mimeType,
          width: frame.pixelWidth,
          height: frame.pixelHeight,
        }
      },
      execute: (action, signal) => this.executeDriverAction(run, action, signal),
    }
    const result: DriverRunResult = await runCuaDriver({
      llm,
      attachments,
      route: run.route,
      backend,
      task: instruction,
      environment: 'Full desktop display; coordinates are relative to the attached hot display screenshot.',
      config: {
        maxTurns: cfg.fallbackMaxTurns,
        maxDurationMs: Math.min(cfg.fallbackMaxDurationMs, remainingMs),
        maxTokens: remainingTokens,
        maxOutputTokens: cfg.fallbackMaxOutputTokens,
      },
      signal,
      onUsage: (usage) => {
        run.inputTokens += usage.inputTokens
        run.outputTokens += usage.outputTokens
        if (run.inputTokens + run.outputTokens >= cfg.maxTotalTokens) void this.stop('token_budget_reached')
      },
    })
    if (abort.signal.aborted || run.controller.signal.aborted) return
    for (const message of result.messages) run.assistantTranscripts.push(message)
    if (result.status === 'done' && result.summary.trim() !== '') run.assistantTranscripts.push(result.summary.trim())
    if (this.activeRun === run) this.publishStatus()
  }

  /** Translate one parsed driver action to the live tool vocabulary and execute it through the shared safeguard path. */
  private async executeDriverAction(run: ActiveLiveRun, action: DriverAction, signal: AbortSignal): Promise<DriverActionOutcome> {
    if (signal.aborted) return { status: 'error', reason: 'The action was cancelled.' }
    const call = async (name: string, args: Record<string, JsonValue>): Promise<DriverActionOutcome> => {
      try {
        const result = await this.executeToolCall(run, name, args)
        if (!result.isError) return { status: 'ok', detail: 'dispatched' }
        const output = result.output
        const record = typeof output === 'object' && output !== null && !Array.isArray(output) ? output : undefined
        const reason = record !== undefined && typeof record.reason === 'string' ? record.reason : 'The action was rejected.'
        const blocked = record !== undefined
          && (record.blocked === true || record.cancelledByHuman === true || record.rejected === true)
        return blocked ? { status: 'blocked', reason } : { status: 'error', reason }
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        return { status: 'error', reason: detail.replace(/\s+/gu, ' ').trim().slice(0, 300) }
      }
    }
    switch (action.kind) {
      case 'move':
        return call('move', { x: gridToNormalized(action.x), y: gridToNormalized(action.y), normalized: true })
      case 'click':
        return call('click', { x: gridToNormalized(action.x), y: gridToNormalized(action.y), normalized: true })
      case 'double':
        return call('click', { x: gridToNormalized(action.x), y: gridToNormalized(action.y), normalized: true, clickCount: 2 })
      case 'right':
        return call('click', {
          x: gridToNormalized(action.x), y: gridToNormalized(action.y), normalized: true, mouseButton: 'right',
        })
      case 'drag':
        return call('drag', {
          fromX: gridToNormalized(action.fromX),
          fromY: gridToNormalized(action.fromY),
          toX: gridToNormalized(action.toX),
          toY: gridToNormalized(action.toY),
          normalized: true,
        })
      case 'scroll':
        return call('scroll', {
          x: gridToNormalized(action.x),
          y: gridToNormalized(action.y),
          normalized: true,
          deltaLinesX: action.dx,
          deltaLinesY: action.dy,
        })
      case 'press':
        return call('pressKey', { key: action.key, modifiers: [...action.modifiers] })
      case 'type':
        return call('typeText', { text: action.text })
      case 'wait':
        return { status: 'error', reason: 'wait is handled by the driver loop' }
    }
  }

  private async readHotFrame(run: ActiveLiveRun, signal: AbortSignal = run.controller.signal): Promise<LiveHotFramePayload> {
    const raw = await run.native.request('liveReadFrame', { waitMs: 500 }, signal)
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new HarnessError('Native liveReadFrame returned an invalid payload', 'CUA_LIVE_FRAME_INVALID')
    }
    const rawBounds = typeof raw.bounds === 'object' && raw.bounds !== null && !Array.isArray(raw.bounds) ? raw.bounds : {}
    const frame: LiveHotFramePayload = {
      sequence: typeof raw.sequence === 'number' ? raw.sequence : 0,
      capturedAtMs: typeof raw.capturedAtMs === 'number' ? raw.capturedAtMs : Date.now(),
      displayId: typeof raw.displayId === 'number' ? raw.displayId : 1,
      mimeType: 'image/jpeg',
      data: typeof raw.data === 'string' ? raw.data : '',
      pixelWidth: typeof raw.pixelWidth === 'number' ? raw.pixelWidth : 1440,
      pixelHeight: typeof raw.pixelHeight === 'number' ? raw.pixelHeight : 900,
      digest: typeof raw.digest === 'string' ? raw.digest : '0',
      bounds: {
        x: typeof rawBounds.x === 'number' ? rawBounds.x : 0,
        y: typeof rawBounds.y === 'number' ? rawBounds.y : 0,
        width: typeof rawBounds.width === 'number' ? rawBounds.width : 1440,
        height: typeof rawBounds.height === 'number' ? rawBounds.height : 900,
      },
    }
    run.lastFrameDigest = frame.digest
    return frame
  }

  private async pushHotFrame(run: ActiveLiveRun, _trigger: string): Promise<LiveHotFramePayload> {
    const frame = await this.readHotFrame(run)
    if (run.realtime?.connected) {
      await run.realtime.sendFrame({
        mimeType: frame.mimeType,
        dataBase64: frame.data,
        width: frame.pixelWidth,
        height: frame.pixelHeight,
      })
    }
    return frame
  }

  private formatModelBadge(route: CuaLiveModelRoute, mode: CuaLiveRouteMode): string {
    const suffix = mode === 'primary-realtime' ? '' : mode === 'fallback-realtime' ? ' · Backup' : ' · HTTP Fallback'
    return `${route.provider}/${route.model}${suffix}`
  }

  private buildClosingSummary(run: ActiveLiveRun, reason: string): string {
    const executed = run.actions.filter(a => a.executed).length
    const blocked = run.actions.filter(a => !a.executed).length
    const lastUser = run.userTranscripts[run.userTranscripts.length - 1]
    const parts = [
      `Route ${run.route.provider}/${run.route.model} (${run.routeMode})`,
      `${executed} action(s) executed`,
      ...blocked > 0 ? [`${blocked} blocked/cancelled`] : [],
      ...run.failoverCount > 0 ? [`${run.failoverCount} failover(s)`] : [],
      ...run.fallbackGroundingCount > 0 ? [`${run.fallbackGroundingCount} fallback grounding(s)`] : [],
      `ended: ${reason}`,
    ]
    return lastUser !== undefined ? `${parts.join(', ')}. Last request: "${lastUser}".` : `${parts.join(', ')}.`
  }
}
