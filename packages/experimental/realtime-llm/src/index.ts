/**
 * Service Definition for full-duplex multimodal realtime LLM providers (Gemini Live, OpenAI Realtime).
 * @module @tomato/realtime-llm
 */
import { Service, type Context } from '@tomato/cordis'
import { HarnessError } from '@tomato/error'
import type {
  RealtimeConnectOptions,
  RealtimeModelDescriptor,
  RealtimeProvider,
  RealtimeSession,
  RealtimeSessionEvent,
} from './types.ts'

export type * from './types.ts'

/** Typed failure raised by the realtime LLM registry or provider transports. */
export class RealtimeLlmError extends HarnessError {
  /**
   * @param code - Stable machine-readable error code.
   * @param message - Human-readable diagnostic.
   * @param retryable - Whether switching to a backup or retrying may succeed.
   * @param options - Optional underlying cause.
   */
  constructor(code: string, message: string, readonly retryable: boolean = false, options?: ErrorOptions) {
    super(message, code, options)
  }
}

declare module '@tomato/cordis' {
  interface Context {
    /** Full-duplex multimodal realtime LLM provider registry. */
    realtimeLlm: RealtimeLlmService
  }
}

/** Reconnectable session wrapper that hands off a state summary before upstream duration ceilings or on drop. */
export interface ReconnectPolicy {
  readonly maxRetries: number
  readonly baseDelayMs: number
  readonly buildResumeSummary: () => string
}

/**
 * Cordis Service Definition owning registered realtime providers, route discovery, and session admission.
 */
export default class RealtimeLlmService extends Service {
  static override readonly name = 'realtime-llm'
  private readonly providers = new Map<string, RealtimeProvider>()

  constructor(ctx: Context) {
    super(ctx, 'realtimeLlm')
  }

  /**
   * Register one realtime provider for its plugin lifetime.
   * @param provider - Provider implementation declaring its unique id and models.
   * @returns Disposer unregistering the exact provider instance.
   */
  register(provider: RealtimeProvider): () => void {
    if (this.providers.has(provider.id)) {
      throw new RealtimeLlmError('REALTIME_PROVIDER_DUPLICATE', `Realtime provider "${provider.id}" is already registered`)
    }
    this.providers.set(provider.id, provider)
    return () => {
      if (this.providers.get(provider.id) === provider) {
        this.providers.delete(provider.id)
      }
    }
  }

  /** List every credential-ready realtime model across all registered providers. */
  listModels(): RealtimeModelDescriptor[] {
    const models: RealtimeModelDescriptor[] = []
    for (const provider of this.providers.values()) {
      models.push(...provider.listModels())
    }
    return models
  }

  /** Look up one registered provider by id. */
  getProvider(id: string): RealtimeProvider | undefined {
    return this.providers.get(id)
  }

  /**
   * Open one full-duplex realtime session through the named provider.
   * @param options - Provider, model, system prompt, tools, and cancellation signal.
   * @returns Connected session handle owned by the caller.
   */
  async connect(options: RealtimeConnectOptions): Promise<RealtimeSession> {
    options.signal?.throwIfAborted()
    const provider = this.providers.get(options.provider)
    if (provider === undefined) {
      throw new RealtimeLlmError('REALTIME_PROVIDER_NOT_FOUND', `No realtime provider registered for "${options.provider}"`, true)
    }
    const available = provider.listModels()
    if (available.length > 0 && !available.some(item => item.model === options.model)) {
      throw new RealtimeLlmError(
        'REALTIME_MODEL_UNAVAILABLE',
        `Realtime provider "${options.provider}" does not advertise model "${options.model}"`,
        true,
      )
    }
    return provider.connect(options)
  }

  /**
   * Open a session with transparent summary-handoff reconnect when the upstream socket drops retryably.
   * @param options - Base connection parameters.
   * @param policy - Retry bounds and summary builder for seamless handoff.
   * @param onSession - Callback invoked with each active underlying session.
   * @returns Controller allowing the caller to stop reconnection cleanly.
   */
  async connectWithReconnect(
    options: RealtimeConnectOptions,
    policy: ReconnectPolicy,
    onSession: (session: RealtimeSession, attempt: number) => void,
    onEvent: (event: RealtimeSessionEvent) => void,
  ): Promise<{ current: () => RealtimeSession; close: (reason?: string) => Promise<void> }> {
    let closed = false
    const isClosed = (): boolean => closed || options.signal?.aborted === true
    let attempt = 0
    let active: RealtimeSession = await this.connect(options)
    let unsubscribe: (() => void) | undefined

    const bind = (session: RealtimeSession): void => {
      unsubscribe?.()
      onSession(session, attempt)
      unsubscribe = session.onEvent((event) => {
        onEvent(event)
        if (isClosed()) return
        if (event.type === 'error' && event.retryable && attempt < policy.maxRetries) {
          attempt += 1
          const delay = policy.baseDelayMs * attempt
          void (async () => {
            await session.close('reconnecting').catch(() => undefined)
            await new Promise(resolve => setTimeout(resolve, delay))
            if (isClosed()) return
            try {
              const next = await this.connect({ ...options, resumeSummary: policy.buildResumeSummary() })
              if (isClosed()) {
                await next.close('caller_closed').catch(() => undefined)
                return
              }
              active = next
              bind(next)
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error)
              onEvent({ type: 'error', code: 'REALTIME_RECONNECT_FAILED', message, retryable: false })
              onEvent({ type: 'closed', reason: 'reconnect_failed' })
            }
          })()
        }
      })
    }

    bind(active)

    return {
      current: () => active,
      close: async (reason?: string) => {
        closed = true
        unsubscribe?.()
        unsubscribe = undefined
        await active.close(reason)
      },
    }
  }
}

/** Shared helper validating and attaching listeners to a browser/Node WebSocket implementation. */
export function createNativeWebSocket(url: string, headers?: Record<string, string>): import('./types.ts').RealtimeWebSocketLike {
  if (typeof globalThis.WebSocket !== 'function') {
    throw new RealtimeLlmError('REALTIME_WS_UNAVAILABLE', 'Global WebSocket is unavailable in this Node runtime')
  }
  const Ctor = globalThis.WebSocket as new (u: string, protocolsOrOptions?: string | string[] | { headers?: Record<string, string> }) => import('./types.ts').RealtimeWebSocketLike
  return headers !== undefined ? new Ctor(url, { headers }) : new Ctor(url)
}
