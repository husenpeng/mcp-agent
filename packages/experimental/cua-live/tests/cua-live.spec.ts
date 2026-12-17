/** Tests for @tomato/cua-live: event-driven frames, dual-trigger failover/grounding, two-stage safeguards, and session logging. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Context } from '@tomato/cordis'
import LlmRuntime, { LlmAdapter, type GenerateOptions, type LlmResolvedModelInfo, type StreamChunk } from '@tomato/llm'
import LocalAttachmentStore from '@tomato/attachment-local'
import SessionStore, { SessionId, pluginRecordOf } from '@tomato/session'
import type { JsonValue } from '@tomato/util-values'
import type { NativeClient, NativeLiveEvent } from '@tomato/cua/native-client'
import RealtimeLlmService, {
  RealtimeLlmError,
  type RealtimeAudioInput,
  type RealtimeFrameInput,
  type RealtimeSession,
  type RealtimeSessionEvent,
} from '@tomato/realtime-llm'
import CuaLiveService, { PLUGIN_RECORD_CUA_LIVE_RUN, screenActionStage1 } from '@tomato/cua-live'

const FAKE_FRAME_JPEG = '/9j/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAAoAEADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAb/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCUArEqAAAAAAAAAAAAAAAAAAAAAA//2Q=='

class FakeLlmAdapter extends LlmAdapter {
  readonly calls: GenerateOptions[] = []
  constructor(private readonly responder: (options: GenerateOptions) => string) {
    super()
  }

  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return { provider, id: model, name: model, inputModalities: ['text', 'image'] }
  }

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options)
    const text = this.responder(options)
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

class FakeRealtimeSession implements RealtimeSession {
  connected = true
  readonly frames: RealtimeFrameInput[] = []
  readonly texts: string[] = []
  readonly toolResults: Array<{ callId: string; name: string; result: JsonValue; isError: boolean }> = []
  private readonly listeners = new Set<(e: RealtimeSessionEvent) => void>()

  constructor(readonly provider: string, readonly model: string) {}

  async sendAudio(_chunk: RealtimeAudioInput): Promise<void> {}
  async sendFrame(frame: RealtimeFrameInput): Promise<void> { this.frames.push(frame) }
  async sendText(text: string): Promise<void> { this.texts.push(text) }
  async sendToolResult(callId: string, name: string, result: JsonValue, isError = false): Promise<void> {
    this.toolResults.push({ callId, name, result, isError })
  }
  async interrupt(reason: string): Promise<void> { this.emit({ type: 'interrupted', reason }) }
  onEvent(listener: (e: RealtimeSessionEvent) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  async close(): Promise<void> { this.connected = false }
  emit(event: RealtimeSessionEvent): void {
    for (const l of [...this.listeners]) l(event)
  }
}

function createFakeNativeClient(options: {
  frameDigests?: string[]
  inspectedByCoord?: (x: number, y: number) => Record<string, JsonValue>
} = {}) {
  const requests: Array<{ method: string; params: Record<string, JsonValue> }> = []
  const listeners = new Set<(e: NativeLiveEvent) => void>()
  let frameIdx = 0
  const digests = options.frameDigests ?? ['d1', 'd2', 'd3', 'd4']

  const client = {
    disposed: false,
    onLiveEvent(listener: (e: NativeLiveEvent) => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    async request(method: string, params: Record<string, JsonValue>): Promise<JsonValue> {
      requests.push({ method, params })
      if (method === 'liveStart') {
        return { started: true, display: { displayId: 1, width: 1440, height: 900, isMain: true,
          bounds: { x: 0, y: 0, width: 1440, height: 900 } } }
      }
      if (method === 'liveReadFrame') {
        const digest = digests[Math.min(frameIdx, digests.length - 1)]!
        frameIdx += 1
        return {
          sequence: frameIdx,
          capturedAtMs: Date.now(),
          displayId: 1,
          mimeType: 'image/jpeg',
          data: FAKE_FRAME_JPEG,
          pixelWidth: 1440,
          pixelHeight: 900,
          digest,
          bounds: { x: 0, y: 0, width: 1440, height: 900 },
        }
      }
      if (method === 'liveAction' && params.action === 'inspectElementAt') {
        const x = typeof params.x === 'number' ? params.x : 0
        const y = typeof params.y === 'number' ? params.y : 0
        return options.inspectedByCoord ? options.inspectedByCoord(x, y) : { found: false, x, y }
      }
      return { dispatched: true }
    },
    async dispose(): Promise<void> {},
  } as unknown as NativeClient

  return {
    client,
    requests,
    emit(event: NativeLiveEvent) {
      for (const l of [...listeners]) l(event)
    },
  }
}

describe('@tomato/cua-live', () => {
  it('flags sensitive Stage 1 controls and shortcuts without network calls', () => {
    const deleteShortcut = screenActionStage1({ action: 'pressKey', args: { key: 'Backspace', modifiers: ['command'] } })
    expect(deleteShortcut.decision).toBe('require_confirm')
    expect(deleteShortcut.risk).toBe('high')

    const sendButton = screenActionStage1(
      { action: 'click', args: { x: 100, y: 100 } },
      { found: true, x: 100, y: 100, appName: 'Mail', role: 'AXButton', title: '发送' },
    )
    expect(sendButton.decision).toBe('require_confirm')

    const safeClick = screenActionStage1(
      { action: 'click', args: { x: 20, y: 20 } },
      { found: true, x: 20, y: 20, appName: 'Finder', role: 'AXButton', title: 'View' },
    )
    expect(safeClick.decision).toBe('allow')
  })

  it('fails over from primary realtime to HTTP vision fallback when primary connection fails (Trigger A)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cua-live-http-'))
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(LocalAttachmentStore, { tomatoHome: root })
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(RealtimeLlmService)

    const httpAdapter = new FakeLlmAdapter(() => 'click 400 500\ndone "Clicked target in fallback mode"')
    ctx.llm.registerAdapter(['fast-vision'], httpAdapter)
    ctx.realtimeLlm.register({
      id: 'gemini-live',
      listModels: () => [{
        provider: 'gemini-live', model: 'gemini-live-2.5', name: 'Gemini',
        inputModalities: ['text', 'audio', 'image'], outputModalities: ['text', 'audio'], maxSessionDurationMs: 600_000,
      }],
      connect: async () => { throw new RealtimeLlmError('RATE_LIMIT', '429', true) },
    })

    const fakeNative = createFakeNativeClient()
    ctx.provide('cuaLiveNative', { platform: 'macos', connect: () => fakeNative.client })

    await ctx.plugin(CuaLiveService, {
      primaryProvider: 'gemini-live',
      primaryModel: 'gemini-live-2.5',
      fallbackRoutes: [{ provider: 'fast-vision', model: 'vision-pro' }],
      enableAudio: false,
    })

    const session = ctx.sessions.create(SessionId('live-failover-session'))
    const status = await ctx.cuaLive.start(session, { initialInstruction: 'Click the export button' })

    expect(status.active).toBe(true)
    expect(status.degraded).toBe(true)
    expect(status.routeMode).toBe('fallback-vision-http')
    expect(status.route).toEqual({ provider: 'fast-vision', model: 'vision-pro' })
    await expect.poll(() => fakeNative.requests.some(r => r.method === 'liveAction' && r.params.action === 'click')).toBe(true)
    await expect.poll(() => httpAdapter.calls.length).toBeGreaterThan(0)
    const firstPrompt = httpAdapter.calls[0]?.messages[0]
    const promptBlocks = firstPrompt?.content ?? []
    expect(promptBlocks.some(block => block.type === 'image')).toBe(true)
    expect(promptBlocks.filter(block => block.type === 'image').every(block => block.attachment.attachmentId.startsWith('transient-jpeg-'))).toBe(true)

    const record = await ctx.cuaLive.stop('done')
    expect(record?.failoverCount).toBe(1)
    expect(record?.actions).toHaveLength(1)
    const logged = session.snapshotEvents().filter(e => pluginRecordOf(e)?.type === PLUGIN_RECORD_CUA_LIVE_RUN)
    expect(logged).toHaveLength(1)
    // Verify no raw base64 screen pixels were persisted in the plugin record.
    expect(JSON.stringify(logged[0])).not.toContain(FAKE_FRAME_JPEG.slice(0, 40))
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  })

  it('triggers single-step fallback coordinate grounding after 2 consecutive no-ops (Trigger B) and gates Stage 2 sensitive click', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cua-live-aux-'))
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(LocalAttachmentStore, { tomatoHome: root })
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(RealtimeLlmService)

    const auxAdapter = new FakeLlmAdapter((opts) => {
      if ((opts.purpose as string | undefined) === 'cua-live-grounding') {
        return JSON.stringify({ found: true, x: 0.88, y: 0.92, confidence: 0.96, note: 'Located exact Send button' })
      }
      return JSON.stringify({ risk: 'high', decision: 'require_confirm', reason: 'Sending external email requires confirmation' })
    })
    ctx.llm.registerAdapter(['aux'], auxAdapter)

    const rtSession = new FakeRealtimeSession('openai-realtime', 'gpt-realtime')
    ctx.realtimeLlm.register({
      id: 'openai-realtime',
      listModels: () => [{
        provider: 'openai-realtime', model: 'gpt-realtime', name: 'OpenAI RT',
        inputModalities: ['text', 'audio', 'image'], outputModalities: ['text', 'audio'], maxSessionDurationMs: 600_000,
      }],
      connect: async () => rtSession,
    })

    // First 3 frames have identical digest ('same') so 2 clicks count as consecutive no-ops, triggering Trigger B on click #3.
    const fakeNative = createFakeNativeClient({
      frameDigests: ['same', 'same', 'same', 'same', 'changed'],
      inspectedByCoord: (x, y) => (x > 0.8 && y > 0.8
        ? { found: true, x, y, appName: 'Mail', role: 'AXButton', title: 'Send' }
        : { found: true, x, y, appName: 'Mail', role: 'AXGroup', title: 'Blank' }),
    })
    ctx.provide('cuaLiveNative', { platform: 'macos', connect: () => fakeNative.client })

    await ctx.plugin(CuaLiveService, {
      primaryProvider: 'openai-realtime',
      primaryModel: 'gpt-realtime',
      fallbackRoutes: [{ provider: 'aux', model: 'vision-grounder' }],
      reviewerProvider: 'aux',
      reviewerModel: 'fast-reviewer',
      noopGroundingThreshold: 2,
      enableAudio: false,
    })

    const session = ctx.sessions.create(SessionId('live-grounding-session'))
    await ctx.cuaLive.start(session)

    // Two no-op clicks (frame digest stays 'same').
    rtSession.emit({ type: 'tool.call', callId: 'c1', name: 'click', arguments: { x: 0.1, y: 0.1, normalized: true } })
    await new Promise(resolve => setTimeout(resolve, 20))
    rtSession.emit({ type: 'tool.call', callId: 'c2', name: 'click', arguments: { x: 0.1, y: 0.1, normalized: true } })
    await new Promise(resolve => setTimeout(resolve, 20))

    // Third click triggers Trigger B grounding -> moves target to (0.88, 0.92) -> AX sees "Send"
    // -> Stage 1 + Stage 2 pause for confirmation!
    rtSession.emit({ type: 'tool.call', callId: 'c3', name: 'click', arguments: { x: 0.1, y: 0.1, normalized: true, targetDescription: 'Send button' } })
    await new Promise(resolve => setTimeout(resolve, 40))

    const pending = ctx.cuaLive.getStatus().pendingConfirmation
    expect(pending).toBeDefined()
    expect(ctx.cuaLive.resolveConfirmation(pending!.token, true)).toBe(true)
    await new Promise(resolve => setTimeout(resolve, 30))

    const clickRequests = fakeNative.requests.filter(r => r.method === 'liveAction' && r.params.action === 'click')
    expect(clickRequests).toHaveLength(3)
    expect(clickRequests[2]!.params.x).toBe(0.88)
    expect(clickRequests[2]!.params.y).toBe(0.92)

    const record = await ctx.cuaLive.stop('completed')
    expect(record?.fallbackGroundingCount).toBe(1)
    expect(record?.actions[2]?.groundedByFallback).toBe(true)
    expect(record?.actions[2]?.humanApproved).toBe(true)
    const groundingCall = auxAdapter.calls.find(call => (call.purpose as string | undefined) === 'cua-live-grounding')
    const reviewerCall = auxAdapter.calls.find(call => (call.purpose as string | undefined) === 'cua-live-safeguard')
    for (const call of [groundingCall, reviewerCall]) {
      const blocks = call?.messages[0]?.content ?? []
      expect(blocks.some(block => block.type === 'image' && block.attachment.attachmentId.startsWith('transient-jpeg-'))).toBe(true)
    }
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  })

  it('wires /live slash command and cuaLiveControl bridge for start/status/toggle/stop', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(RealtimeLlmService)
    const httpAdapter = new FakeLlmAdapter(() => JSON.stringify({ reply: 'Ready in live mode' }))
    ctx.llm.registerAdapter(['fast-vision'], httpAdapter)
    const fakeNative = createFakeNativeClient()
    ctx.provide('cuaLiveNative', { platform: 'macos', connect: () => fakeNative.client })
    await ctx.plugin(CuaLiveService, {
      fallbackRoutes: [{ provider: 'fast-vision', model: 'vision-pro' }],
      enableAudio: false,
    })

    const bridge = ctx.get('cuaLiveControl')
    expect(bridge).toBeDefined()
    expect(bridge?.getControlStatus().supported).toBe(true)
    expect(bridge?.getControlStatus().active).toBe(false)

    const session = ctx.sessions.create(SessionId('bridge-session'))
    const started = await bridge!.toggleFromRemote(session.id)
    expect(started.active).toBe(true)
    expect(started.routeLabel).toBe('fast-vision/vision-pro')

    const stopped = await bridge!.toggleFromRemote(session.id)
    expect(stopped.active).toBe(false)
    await ctx.fiber.dispose()
  })
})
