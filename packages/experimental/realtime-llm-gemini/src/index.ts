/**
 * Gemini Multimodal Live API (BidiGenerateContent WebSocket) provider for `@tomato/realtime-llm`.
 * @module @tomato/realtime-llm-gemini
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

export const name = 'realtime-llm-gemini'
export const inject = ['realtimeLlm']

const DEFAULT_ENDPOINT = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent'
const DEFAULT_MODELS = ['gemini-2.5-flash-native-audio-preview', 'gemini-live-2.5-flash-preview']

/** Configuration for the Gemini Multimodal Live provider. */
export interface Config {
  /** Provider id registered under `ctx.realtimeLlm`. */
  providerId?: string
  /** Optional explicit API key; when omitted, reads `apiKeyEnv` from `process.env`. */
  apiKey?: string
  /** Environment variable holding the Gemini API key. */
  apiKeyEnv?: string
  /** Override WebSocket endpoint (e.g. a relay gateway). */
  endpoint?: string
  /** Model ids advertised by this provider. */
  models?: string[]
  /** Single-connection duration budget in milliseconds before handoff reconnect. */
  maxSessionDurationMs?: number
  /** Test/runtime hook replacing the global WebSocket constructor. */
  createWebSocket?: RealtimeWebSocketFactory
}

export const Config = Schema.object({
  providerId: Schema.string().default('gemini-live'),
  apiKey: Schema.string(),
  apiKeyEnv: Schema.string().default('GEMINI_API_KEY'),
  endpoint: Schema.string().default(DEFAULT_ENDPOINT),
  models: Schema.array(Schema.string()).default(DEFAULT_MODELS),
  maxSessionDurationMs: Schema.number().step(1).min(60_000).max(3_600_000).default(9 * 60 * 1000),
})

function extractMessageText(event: unknown): string | undefined {
  if (typeof event !== 'object' || event === null || !('data' in event)) return undefined
  const { data } = event
  if (typeof data === 'string') return data
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data)
  if (ArrayBuffer.isView(data)) return new TextDecoder().decode(data)
  return undefined
}

class GeminiLiveSession implements RealtimeSession {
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
        reject(new RealtimeLlmError('REALTIME_ABORTED', 'Gemini Live connection aborted', false))
      }
      const onOpen = (): void => {
        cleanupInit()
        this.isOpen = true
        this.bindRuntime()
        this.sendSetup()
        this.emit({ type: 'ready', sessionId: `gemini-${Date.now()}` })
        resolve()
      }
      const onError = (): void => {
        cleanupInit()
        reject(new RealtimeLlmError('REALTIME_CONNECT_FAILED', 'Gemini Live WebSocket failed to connect', true))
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

  private sendSetup(): void {
    const modelPath = this.model.startsWith('models/') ? this.model : `models/${this.model}`
    const instruction = this.options.resumeSummary !== undefined
      ? `${this.options.systemInstruction}\n\n[Session handoff summary]\n${this.options.resumeSummary}`
      : this.options.systemInstruction
    const setup = {
      setup: {
        model: modelPath,
        generationConfig: {
          responseModalities: ['AUDIO'],
          ...this.options.voice === undefined ? {} : {
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: this.options.voice } } },
          },
        },
        systemInstruction: { parts: [{ text: instruction }] },
        tools: this.options.tools.length === 0 ? [] : [{
          functionDeclarations: this.options.tools.map(tool => ({
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters,
          })),
        }],
      },
    }
    this.socket.send(JSON.stringify(setup))
  }

  private bindRuntime(): void {
    this.socket.addEventListener('message', (raw) => {
      const text = extractMessageText(raw)
      if (text === undefined) return
      let parsed: Record<string, unknown>
      try { parsed = JSON.parse(text) as Record<string, unknown> } catch { return }
      this.handleServerPayload(parsed)
    })
    this.socket.addEventListener('error', () => {
      if (!this.closed) {
        this.emit({ type: 'error', code: 'REALTIME_SOCKET_ERROR', message: 'Gemini Live socket error', retryable: true })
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

  private handleServerPayload(payload: Record<string, unknown>): void {
    const serverContent = payload.serverContent as Record<string, unknown> | undefined
    if (serverContent !== undefined) {
      if (serverContent.interrupted === true) {
        this.emit({ type: 'interrupted', reason: 'server_interrupted' })
      }
      const modelTurn = serverContent.modelTurn as { parts?: Array<Record<string, unknown>> } | undefined
      for (const part of modelTurn?.parts ?? []) {
        if (typeof part.text === 'string' && part.text.length > 0) {
          this.emit({ type: 'transcript.assistant', text: part.text, final: false })
        }
        const inline = part.inlineData as { mimeType?: string; data?: string } | undefined
        if (inline?.data !== undefined && inline.mimeType?.startsWith('audio/pcm')) {
          this.emit({ type: 'audio.output', pcm16Base64: inline.data, sampleRate: 24000 })
        }
      }
      const inputTx = serverContent.inputTranscription as { text?: string } | undefined
      if (typeof inputTx?.text === 'string' && inputTx.text.length > 0) {
        this.emit({ type: 'transcript.user', text: inputTx.text, final: true })
      }
      if (serverContent.turnComplete === true) {
        this.emit({ type: 'turn.complete' })
      }
    }
    const toolCall = payload.toolCall as {
      functionCalls?: Array<{ id?: string; name?: string; args?: Record<string, JsonValue> }>
    } | undefined
    for (const call of toolCall?.functionCalls ?? []) {
      if (typeof call.name === 'string') {
        this.emit({
          type: 'tool.call',
          callId: typeof call.id === 'string' ? call.id : `gemini-call-${Date.now()}`,
          name: call.name,
          arguments: call.args ?? {},
        })
      }
    }
    const usage = payload.usageMetadata as { promptTokenCount?: number; candidatesTokenCount?: number } | undefined
    if (usage !== undefined && (usage.promptTokenCount !== undefined || usage.candidatesTokenCount !== undefined)) {
      this.emit({
        type: 'usage',
        inputTokens: usage.promptTokenCount ?? 0,
        outputTokens: usage.candidatesTokenCount ?? 0,
      })
    }
  }

  private assertOpen(): void {
    if (!this.connected) throw new RealtimeLlmError('REALTIME_CLOSED', 'Gemini Live session is not connected', true)
  }

  sendAudio(chunk: RealtimeAudioInput): Promise<void> {
    this.assertOpen()
    this.socket.send(JSON.stringify({
      realtimeInput: {
        mediaChunks: [{ mimeType: `audio/pcm;rate=${chunk.sampleRate}`, data: chunk.pcm16Base64 }],
      },
    }))
    return Promise.resolve()
  }

  sendFrame(frame: RealtimeFrameInput): Promise<void> {
    this.assertOpen()
    this.socket.send(JSON.stringify({
      realtimeInput: {
        mediaChunks: [{ mimeType: frame.mimeType, data: frame.dataBase64 }],
      },
    }))
    return Promise.resolve()
  }

  sendText(text: string): Promise<void> {
    this.assertOpen()
    this.socket.send(JSON.stringify({
      clientContent: {
        turns: [{ role: 'user', parts: [{ text }] }],
        turnComplete: true,
      },
    }))
    return Promise.resolve()
  }

  sendToolResult(callId: string, name: string, result: JsonValue, isError: boolean = false): Promise<void> {
    this.assertOpen()
    this.socket.send(JSON.stringify({
      toolResponse: {
        functionResponses: [{ id: callId, name, response: isError ? { error: result } : { result } }],
      },
    }))
    return Promise.resolve()
  }

  interrupt(reason: string): Promise<void> {
    if (!this.connected) return Promise.resolve()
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
 * Create a Gemini Multimodal Live provider backed by the given configuration.
 * @param config - Provider endpoint, API key/env, model list, and optional WebSocket factory.
 * @returns Registered `RealtimeProvider` implementation.
 */
export function createGeminiLiveProvider(config: Config): RealtimeProvider {
  const providerId = config.providerId ?? 'gemini-live'
  const endpoint = config.endpoint ?? DEFAULT_ENDPOINT
  const models = config.models ?? DEFAULT_MODELS
  const maxSessionDurationMs = config.maxSessionDurationMs ?? 9 * 60 * 1000
  const wsFactory = config.createWebSocket ?? createNativeWebSocket
  const resolveKey = (): string | undefined => {
    const key = config.apiKey ?? process.env[config.apiKeyEnv ?? 'GEMINI_API_KEY']
    return key !== undefined && key.trim() !== '' ? key.trim() : undefined
  }
  return {
    id: providerId,
    listModels(): readonly RealtimeModelDescriptor[] {
      if (resolveKey() === undefined) return []
      return models.map(model => ({
        provider: providerId,
        model,
        name: `Gemini Live (${model})`,
        inputModalities: ['text', 'audio', 'image'] as const,
        outputModalities: ['text', 'audio'] as const,
        maxSessionDurationMs,
      }))
    },
    async connect(options: RealtimeConnectOptions): Promise<RealtimeSession> {
      const apiKey = resolveKey()
      if (apiKey === undefined) {
        throw new RealtimeLlmError('REALTIME_AUTH_MISSING', `Missing Gemini API key (${config.apiKeyEnv ?? 'GEMINI_API_KEY'})`, true)
      }
      const sep = endpoint.includes('?') ? '&' : '?'
      const url = `${endpoint}${sep}key=${encodeURIComponent(apiKey)}`
      const socket = wsFactory(url)
      const session = new GeminiLiveSession(providerId, options.model, socket, options)
      await session.open()
      return session
    },
  }
}

/** Mount the Gemini Live provider into `ctx.realtimeLlm`. */
export function apply(ctx: Context, config: Config): void {
  ctx.effect(() => ctx.realtimeLlm.register(createGeminiLiveProvider(config)))
}
