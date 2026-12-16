/**
 * Full-duplex multimodal realtime LLM protocol types shared across providers and consumers.
 * @module @tomato/realtime-llm/types
 */
import type { JsonValue } from '@tomato/util-values'

/** Advertised route entry registered by a realtime provider. */
export interface RealtimeModelDescriptor {
  /** Provider identifier, e.g. `gemini-live` or `openai-realtime`. */
  readonly provider: string
  /** Upstream model identifier. */
  readonly model: string
  /** Human-readable display label. */
  readonly name: string
  /** Modalities this realtime session accepts on the wire. */
  readonly inputModalities: readonly ('text' | 'audio' | 'image')[]
  /** Modalities this realtime session can emit. */
  readonly outputModalities: readonly ('text' | 'audio')[]
  /** Maximum single-connection duration before graceful summary handoff and reconnect is advised. */
  readonly maxSessionDurationMs: number
}

/** Tool declaration exposed over a realtime session. */
export interface RealtimeToolDeclaration {
  readonly name: string
  readonly description: string
  readonly parameters: Record<string, JsonValue>
}

/** Parameters required to open one full-duplex realtime multimodal session. */
export interface RealtimeConnectOptions {
  readonly provider: string
  readonly model: string
  readonly systemInstruction: string
  readonly tools: readonly RealtimeToolDeclaration[]
  /** Optional voice identifier for audio output. */
  readonly voice?: string | undefined
  /** Optional handoff summary injected when transparently reconnecting across upstream duration limits. */
  readonly resumeSummary?: string | undefined
  /** Abort signal that closes the WebSocket and cancels connection establishment. */
  readonly signal?: AbortSignal | undefined
}

/** One PCM16 mono audio input packet sent over the realtime socket. */
export interface RealtimeAudioInput {
  readonly pcm16Base64: string
  readonly sampleRate: number
}

/** One encoded screen image frame pushed on an event trigger. */
export interface RealtimeFrameInput {
  readonly mimeType: 'image/jpeg' | 'image/png' | 'image/webp'
  readonly dataBase64: string
  readonly width?: number | undefined
  readonly height?: number | undefined
}

/** Structured events emitted by an active realtime multimodal session. */
export type RealtimeSessionEvent =
  | { readonly type: 'ready'; readonly sessionId: string }
  | { readonly type: 'transcript.user'; readonly text: string; readonly final: boolean }
  | { readonly type: 'transcript.assistant'; readonly text: string; readonly final: boolean }
  | { readonly type: 'audio.output'; readonly pcm16Base64: string; readonly sampleRate: number }
  | { readonly type: 'tool.call'; readonly callId: string; readonly name: string; readonly arguments: Record<string, JsonValue> }
  | { readonly type: 'interrupted'; readonly reason: string }
  | { readonly type: 'turn.complete' }
  | { readonly type: 'usage'; readonly inputTokens: number; readonly outputTokens: number }
  | { readonly type: 'error'; readonly code: string; readonly message: string; readonly retryable: boolean }
  | { readonly type: 'closed'; readonly reason: string }

/** Active full-duplex realtime session handle owned by its caller. */
export interface RealtimeSession {
  readonly provider: string
  readonly model: string
  readonly connected: boolean
  /** Stream raw microphone PCM16 audio upstream. */
  sendAudio(chunk: RealtimeAudioInput): Promise<void>
  /** Push one event-triggered desktop image frame upstream. */
  sendFrame(frame: RealtimeFrameInput): Promise<void>
  /** Inject a user text instruction or mid-task steering message. */
  sendText(text: string): Promise<void>
  /** Deliver the structured outcome of a `tool.call` event back to the model. */
  sendToolResult(callId: string, name: string, result: JsonValue, isError?: boolean): Promise<void>
  /** Signal immediate user barge-in / cancellation of in-flight assistant output. */
  interrupt(reason: string): Promise<void>
  /** Subscribe to incoming realtime events; returns a disposer. */
  onEvent(listener: (event: RealtimeSessionEvent) => void): () => void
  /** Close the WebSocket and release every owned timer/listener. */
  close(reason?: string): Promise<void>
}

/** Provider implementation mounted into `ctx.realtimeLlm`. */
export interface RealtimeProvider {
  readonly id: string
  /** List currently configured and credential-ready realtime models. */
  listModels(): readonly RealtimeModelDescriptor[]
  /** Open a new full-duplex session for one declared model. */
  connect(options: RealtimeConnectOptions): Promise<RealtimeSession>
}

/** Minimal WebSocket contract injected into providers so unit tests can mock wire traffic without live sockets. */
export interface RealtimeWebSocketLike {
  readonly readyState: number
  send(data: string): void
  close(code?: number, reason?: string): void
  addEventListener(type: 'open' | 'message' | 'error' | 'close', listener: (event: unknown) => void): void
  removeEventListener(type: 'open' | 'message' | 'error' | 'close', listener: (event: unknown) => void): void
}

/** Factory creating a WebSocket connection for a URL and optional request headers. */
export type RealtimeWebSocketFactory = (url: string, headers?: Record<string, string>) => RealtimeWebSocketLike
