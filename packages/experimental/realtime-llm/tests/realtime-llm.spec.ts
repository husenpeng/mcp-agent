/** Unit tests for @tomato/realtime-llm seam, Gemini Live provider, OpenAI Realtime provider, and reconnect handoff. */
import { describe, expect, it } from 'vitest'
import { Context } from '@tomato/cordis'
import RealtimeLlmService, {
  RealtimeLlmError,
  type RealtimeSessionEvent,
  type RealtimeWebSocketLike,
} from '@tomato/realtime-llm'
import * as GeminiLive from '@tomato/realtime-llm-gemini'
import * as OpenAIRealtime from '@tomato/realtime-llm-openai'

class MockSocket implements RealtimeWebSocketLike {
  readyState = 0
  readonly sent: string[] = []
  private readonly handlers = new Map<string, Set<(event: unknown) => void>>()

  send(data: string): void {
    this.sent.push(data)
  }

  close(): void {
    this.readyState = 3
    this.dispatch('close', {})
  }

  addEventListener(type: 'open' | 'message' | 'error' | 'close', listener: (event: unknown) => void): void {
    const bucket = this.handlers.get(type) ?? new Set()
    bucket.add(listener)
    this.handlers.set(type, bucket)
  }

  removeEventListener(type: 'open' | 'message' | 'error' | 'close', listener: (event: unknown) => void): void {
    this.handlers.get(type)?.delete(listener)
  }

  triggerOpen(): void {
    this.readyState = 1
    this.dispatch('open', {})
  }

  triggerMessage(payload: unknown): void {
    this.dispatch('message', { data: JSON.stringify(payload) })
  }

  triggerError(): void {
    this.dispatch('error', {})
  }

  private dispatch(type: string, event: unknown): void {
    for (const handler of [...(this.handlers.get(type) ?? [])]) handler(event)
  }
}

describe('@tomato/realtime-llm providers and reconnect', () => {
  it('connects Gemini Live, exchanges audio/frame/text/tool results, and parses incoming events', async () => {
    const ctx = new Context()
    await ctx.plugin(RealtimeLlmService)
    const sockets: MockSocket[] = []
    await ctx.plugin(GeminiLive, {
      apiKey: 'test-gemini-key',
      createWebSocket: () => {
        const socket = new MockSocket()
        sockets.push(socket)
        queueMicrotask(() => socket.triggerOpen())
        return socket
      },
    })

    expect(ctx.realtimeLlm.listModels().some(m => m.provider === 'gemini-live')).toBe(true)

    const session = await ctx.realtimeLlm.connect({
      provider: 'gemini-live',
      model: 'gemini-2.5-flash-native-audio-preview',
      systemInstruction: 'Control desktop safely.',
      tools: [{ name: 'click', description: 'Click target', parameters: { type: 'object' } }],
    })
    const events: RealtimeSessionEvent[] = []
    session.onEvent(e => events.push(e))

    await session.sendAudio({ pcm16Base64: 'AAAA', sampleRate: 16000 })
    await session.sendFrame({ mimeType: 'image/jpeg', dataBase64: '/9j/4AAQ' })
    await session.sendText('Open Safari')
    await session.sendToolResult('c1', 'click', { dispatched: true })

    expect(sockets[0]!.sent.length).toBe(5) // setup + 4 outbound messages
    sockets[0]!.triggerMessage({
      toolCall: { functionCalls: [{ id: 'c2', name: 'click', args: { x: 120, y: 240 } }] },
      serverContent: {
        inputTranscription: { text: 'Open Safari' },
        modelTurn: { parts: [{ text: 'Clicking now' }, { inlineData: { mimeType: 'audio/pcm', data: 'BBBB' } }] },
        turnComplete: true,
      },
      usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 12 },
    })

    expect(events.some(e => e.type === 'tool.call' && e.name === 'click')).toBe(true)
    expect(events.some(e => e.type === 'audio.output' && e.pcm16Base64 === 'BBBB')).toBe(true)
    expect(events.some(e => e.type === 'usage' && e.inputTokens === 50 && e.outputTokens === 12)).toBe(true)
    await session.close()
    await ctx.fiber.dispose()
  })

  it('connects OpenAI Realtime, handles barge-in interruption and reconnects with resume summary', async () => {
    const ctx = new Context()
    await ctx.plugin(RealtimeLlmService)
    const sockets: MockSocket[] = []
    await ctx.plugin(OpenAIRealtime, {
      apiKey: 'test-openai-key',
      createWebSocket: () => {
        const socket = new MockSocket()
        sockets.push(socket)
        queueMicrotask(() => socket.triggerOpen())
        return socket
      },
    })

    const received: RealtimeSessionEvent[] = []
    const attempts: number[] = []
    const managed = await ctx.realtimeLlm.connectWithReconnect(
      {
        provider: 'openai-realtime',
        model: 'gpt-realtime',
        systemInstruction: 'Operate macOS fast.',
        tools: [],
      },
      {
        maxRetries: 1,
        baseDelayMs: 5,
        buildResumeSummary: () => 'Already opened Notes and focused draft.',
      },
      (_session, attempt) => attempts.push(attempt),
      event => received.push(event),
    )

    await managed.current().interrupt('physical_mouse')
    expect(sockets[0]!.sent.some(msg => msg.includes('response.cancel'))).toBe(true)

    // Simulate retryable upstream error -> automatic summary handoff reconnect.
    sockets[0]!.triggerMessage({ type: 'error', error: { code: 'session_expired', message: 'Window ended' } })
    await new Promise(resolve => setTimeout(resolve, 40))

    expect(attempts).toEqual([0, 1])
    expect(sockets.length).toBe(2)
    expect(sockets[1]!.sent[0]).toContain('Already opened Notes and focused draft.')

    sockets[1]!.triggerMessage({
      type: 'response.function_call_arguments.done',
      call_id: 'call-9',
      name: 'click',
      arguments: '{"x":0.5,"y":0.5}',
    })
    expect(received.some(e => e.type === 'tool.call' && e.callId === 'call-9')).toBe(true)

    await managed.close()
    await ctx.fiber.dispose()
  })

  it('rejects duplicate provider ids and missing providers cleanly', async () => {
    const ctx = new Context()
    await ctx.plugin(RealtimeLlmService)
    const dispose = ctx.realtimeLlm.register({
      id: 'custom',
      listModels: () => [],
      connect: async () => { throw new Error('unused') },
    })
    expect(() => ctx.realtimeLlm.register({
      id: 'custom',
      listModels: () => [],
      connect: async () => { throw new Error('unused') },
    })).toThrow(RealtimeLlmError)
    await expect(ctx.realtimeLlm.connect({
      provider: 'missing',
      model: 'm',
      systemInstruction: 's',
      tools: [],
    })).rejects.toThrow(RealtimeLlmError)
    dispose()
    await ctx.fiber.dispose()
  })
})
