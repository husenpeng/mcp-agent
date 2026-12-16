/**
 * OpenAI Realtime API WebSocket provider for `@tomato/realtime-llm`.
 * @module @tomato/realtime-llm-openai
 */
import type { Context } from '@tomato/cordis'
import Schema from '@tomato/schemastery'
import type { JsonValue } from '@tomato/util-values'
import {
  RealtimeLlmError,
  createNativeWebSocket,
  type RealtimeAudioInput,
  type RealtimeConnectOptions,
  type RealtimeFrameInput,
  type RealtimeModelDescriptor,
  type RealtimeProvider,
  type RealtimeSession,
  type RealtimeSessionEvent,
  type RealtimeWebSocketFactory,
  type RealtimeWebSocketLike,
} from '@tomato/realtime-llm'

export const name = 'realtime-llm-openai'
export const inject = ['realtimeLlm']

const DEFAULT_ENDPOINT = 'wss://api.openai.com/v1/realtime'
const DEFAULT_MODELS = ['gpt-realtime', 'gpt-6.1-terra-realtime']

/** Configuration for the OpenAI Realtime API provider. */
export interface Config {
  /** Provider id registered under `ctx.realtimeLlm`. */
  providerId?: string
  /** Optional explicit API key; when omitted, reads `apiKeyEnv` from `process.env`. */
  apiKey?: string
  /** Environment variable holding the OpenAI API key. */
  apiKeyEnv?: string
  /** Override WebSocket endpoint (e.g. a compatible relay gateway). */
  endpoint?: string
  /** Model ids advertised by this provider. */
  models?: string[]
  /** Single-connection duration budget in milliseconds before handoff reconnect. */
  maxSessionDurationMs?: number
  /** Test/runtime hook replacing the global WebSocket constructor. */
  createWebSocket?: RealtimeWebSocketFactory
}

export const Config = Schema.object({
  providerId: Schema.string().default('openai-realtime'),
  apiKey: Schema.string(),
  apiKeyEnv: Schema.string().default('OPENAI_API_KEY'),
  endpoint: Schema.string().default(DEFAULT_ENDPOINT),
  models: Schema.array(Schema.string()).default(DEFAULT_MODELS),
  maxSessionDurationMs: Schema.number().step(1).min(60_000).max(3_600_000).default(14 * 60 * 1000),
})

function extractMessageText(event: unknown): string | undefined {
  if (typeof event !== 'object' || event === null || !('data' in event)) return undefined
  const { data } = event
  if (typeof data === 'string') return data
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data)
  if (ArrayBuffer.isView(data)) return new TextDecoder().decode(data)
  return undefined
}

class OpenAIRealtimeSession implements RealtimeSession {
  readonly provider: string
  readonly model: string
  private readonly listeners = new Set<(event: RealtimeSessionEvent) => void>()
  private isOpen = false
  private closed = false

  constructor(
    provider: string,
    model: string,
    private readonly socket: RealtimeWebSocketLike,
    private readonly options: RealtimeConnectOptions,
  ) {
    this.provider = provider
    this.model = model
  }

  get connected(): boolean { return this.isOpen && !this.closed }

  async open(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const abort = (): void => {
        cleanupInit()
        this.socket.close(1000, 'aborted')
        reject(new RealtimeLlmError('REALTIME_ABORTED', 'OpenAI Realtime connection aborted', false))
      }
      const onOpen = (): void => {
        cleanupInit()
        this.isOpen = true
        this.bindRuntime()
        this.sendSessionUpdate()
        this.emit({ type: 'ready', sessionId: `openai-${Date.now()}` })
        resolve()
      }
      const onError = (): void => {
        cleanupInit()
        reject(new RealtimeLlmError('REALTIME_CONNECT_FAILED', 'OpenAI Realtime WebSocket failed to connect', true))
      }
      const cleanupInit = (): void => {
        this.socket.removeEventListener('open', onOpen)
        this.socket.removeEventListener('error', onError)
        this.options.signal?.removeEventListener('abort', abort)
      }
      this.socket.addEventListener('open', onOpen)
      this.socket.addEventListener('error', onError)
      this.options.signal?.addEventListener('abort', abort, { once: true })
    })
  }

  private sendSessionUpdate(): void {
    const instructions = this.options.resumeSummary !== undefined
      ? `${this.options.systemInstruction}\n\n[Session handoff summary]\n${this.options.resumeSummary}`
      : this.options.systemInstruction
    this.socket.send(JSON.stringify({
      type: 'session.update',
      session: {
        instructions,
        modalities: ['text', 'audio'],
        ...this.options.voice === undefined ? {} : { voice: this.options.voice },
        input_audio_format: 'pcm16',
        output_audio_format: 'pcm16',
        tools: this.options.tools.map(tool => ({
          type: 'function',
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        })),
        tool_choice: 'auto',
      },
    }))
  }

  private bindRuntime(): void {
    this.socket.addEventListener('message', (raw) => {
      const text = extractMessageText(raw)
      if (text === undefined) return
      let payload: Record<string, unknown>
      try { payload = JSON.parse(text) as Record<string, unknown> } catch { return }
      this.handleServerEvent(payload)
    })
    this.socket.addEventListener('error', () => {
      if (!this.closed) {
        this.emit({ type: 'error', code: 'REALTIME_SOCKET_ERROR', message: 'OpenAI Realtime socket error', retryable: true })
      }
    })
    this.socket.addEventListener('close', () => {
      this.isOpen = false
      if (!this.closed) {
        this.closed = true
        this.emit({ type: 'closed', reason: 'socket_closed' })
      }
    })
    this.options.signal?.addEventListener('abort', () => { void this.close('aborted') }, { once: true })
  }

  private handleServerEvent(payload: Record<string, unknown>): void {
    const type = typeof payload.type === 'string' ? payload.type : ''
    switch (type) {
      case 'response.audio.delta': {
        if (typeof payload.delta === 'string' && payload.delta.length > 0) {
          this.emit({ type: 'audio.output', pcm16Base64: payload.delta, sampleRate: 24000 })
        }
        break
      }
      case 'response.audio_transcript.delta':
      case 'response.text.delta': {
        if (typeof payload.delta === 'string' && payload.delta.length > 0) {
          this.emit({ type: 'transcript.assistant', text: payload.delta, final: false })
        }
        break
      }
      case 'conversation.item.input_audio_transcription.completed': {
        if (typeof payload.transcript === 'string' && payload.transcript.length > 0) {
          this.emit({ type: 'transcript.user', text: payload.transcript, final: true })
        }
        break
      }
      case 'response.function_call_arguments.done': {
        const name = typeof payload.name === 'string' ? payload.name : ''
        const callId = typeof payload.call_id === 'string' ? payload.call_id : `openai-call-${Date.now()}`
        let args: Record<string, JsonValue> = {}
        if (typeof payload.arguments === 'string' && payload.arguments.trim() !== '') {
          try { args = JSON.parse(payload.arguments) as Record<string, JsonValue> } catch { args = {} }
        }
        if (name !== '') {
          this.emit({ type: 'tool.call', callId, name, arguments: args })
        }
        break
      }
      case 'response.done': {
        const response = payload.response as { usage?: { input_tokens?: number; output_tokens?: number } } | undefined
        if (response?.usage !== undefined) {
          this.emit({
            type: 'usage',
            inputTokens: response.usage.input_tokens ?? 0,
            outputTokens: response.usage.output_tokens ?? 0,
          })
        }
        this.emit({ type: 'turn.complete' })
        break
      }
      case 'input_audio_buffer.speech_started': {
        this.emit({ type: 'interrupted', reason: 'speech_started' })
        break
      }
      case 'error': {
        const err = payload.error as { code?: string; message?: string } | undefined
        const code = err?.code ?? 'REALTIME_UPSTREAM_ERROR'
        const retryable = code === 'rate_limit_exceeded' || code === 'server_error' || code === 'session_expired'
        this.emit({ type: 'error', code, message: err?.message ?? 'OpenAI Realtime error', retryable })
        break
      }
      default:
        break
    }
  }

  private assertOpen(): void {
    if (!this.connected) throw new RealtimeLlmError('REALTIME_CLOSED', 'OpenAI Realtime session is not connected', true)
  }

  sendAudio(chunk: RealtimeAudioInput): Promise<void> {
    this.assertOpen()
    this.socket.send(JSON.stringify({ type: 'input_audio_buffer.append', audio: chunk.pcm16Base64 }))
    return Promise.resolve()
  }

  sendFrame(frame: RealtimeFrameInput): Promise<void> {
    this.assertOpen()
    this.socket.send(JSON.stringify({
      type: 'conversation.item.create',
      item: {
        type: 'message',
        role: 'user',
        content: [{ type: 'input_image', image_url: `data:${frame.mimeType};base64,${frame.dataBase64}` }],
      },
    }))
    return Promise.resolve()
  }

  sendText(text: string): Promise<void> {
    this.assertOpen()
    this.socket.send(JSON.stringify({
      type: 'conversation.item.create',
      item: {
        type: 'message',
        role: 'user',
        content: [{ type: 'input_text', text }],
      },
    }))
    this.socket.send(JSON.stringify({ type: 'response.create' }))
    return Promise.resolve()
  }

  sendToolResult(callId: string, _name: string, result: JsonValue, isError: boolean = false): Promise<void> {
    this.assertOpen()
    this.socket.send(JSON.stringify({
      type: 'conversation.item.create',
      item: {
        type: 'function_call_output',
        call_id: callId,
        output: JSON.stringify(isError ? { error: result } : result),
      },
    }))
    this.socket.send(JSON.stringify({ type: 'response.create' }))
    return Promise.resolve()
  }

  interrupt(reason: string): Promise<void> {
    if (!this.connected) return Promise.resolve()
    this.socket.send(JSON.stringify({ type: 'response.cancel' }))
    this.emit({ type: 'interrupted', reason })
    return Promise.resolve()
  }

  onEvent(listener: (event: RealtimeSessionEvent) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  close(reason: string = 'caller_closed'): Promise<void> {
    if (this.closed) return Promise.resolve()
    this.closed = true
    this.isOpen = false
    try { this.socket.close(1000, reason) } catch { /* ignore socket close error */ }
    this.emit({ type: 'closed', reason })
    return Promise.resolve()
  }

  private emit(event: RealtimeSessionEvent): void {
    for (const listener of [...this.listeners]) {
      try { listener(event) } catch { /* isolate consumer errors */ }
    }
  }
}

/**
 * Create an OpenAI Realtime provider backed by the given configuration.
 * @param config - Provider endpoint, API key/env, model list, and optional WebSocket factory.
 * @returns Registered `RealtimeProvider` implementation.
 */
export function createOpenAIRealtimeProvider(config: Config): RealtimeProvider {
  const providerId = config.providerId ?? 'openai-realtime'
  const endpoint = config.endpoint ?? DEFAULT_ENDPOINT
  const models = config.models ?? DEFAULT_MODELS
  const maxSessionDurationMs = config.maxSessionDurationMs ?? 14 * 60 * 1000
  const wsFactory = config.createWebSocket ?? createNativeWebSocket
  const resolveKey = (): string | undefined => {
    const key = config.apiKey ?? process.env[config.apiKeyEnv ?? 'OPENAI_API_KEY']
    return key !== undefined && key.trim() !== '' ? key.trim() : undefined
  }
  return {
    id: providerId,
    listModels(): readonly RealtimeModelDescriptor[] {
      if (resolveKey() === undefined) return []
      return models.map(model => ({
        provider: providerId,
        model,
        name: `OpenAI Realtime (${model})`,
        inputModalities: ['text', 'audio', 'image'] as const,
        outputModalities: ['text', 'audio'] as const,
        maxSessionDurationMs,
      }))
    },
    async connect(options: RealtimeConnectOptions): Promise<RealtimeSession> {
      const apiKey = resolveKey()
      if (apiKey === undefined) {
        throw new RealtimeLlmError('REALTIME_AUTH_MISSING', `Missing OpenAI API key (${config.apiKeyEnv ?? 'OPENAI_API_KEY'})`, true)
      }
      const sep = endpoint.includes('?') ? '&' : '?'
      const url = `${endpoint}${sep}model=${encodeURIComponent(options.model)}`
      const socket = wsFactory(url, {
        Authorization: `Bearer ${apiKey}`,
        'OpenAI-Beta': 'realtime=v1',
      })
      const session = new OpenAIRealtimeSession(providerId, options.model, socket, options)
      await session.open()
      return session
    },
  }
}

/** Mount the OpenAI Realtime provider into `ctx.realtimeLlm`. */
export function apply(ctx: Context, config: Config): void {
  ctx.effect(() => ctx.realtimeLlm.register(createOpenAIRealtimeProvider(config)))
}
