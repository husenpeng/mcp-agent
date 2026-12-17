/** Driver protocol, bounded state, streaming execution, and safety behavior. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@tomato/cordis'
import LlmRuntime, { LlmAdapter, ToolCallId, type GenerateOptions, type LlmResolvedModelInfo, type StreamChunk } from '@tomato/llm'
import LocalAttachmentStore from '@tomato/attachment-local'
import { describe, expect, it, onTestFinished } from 'vitest'
import { parseDriverLine, gridToRelative } from '../src/driver/parser.ts'
import { screenDriverAction } from '../src/driver/safety.ts'
import { runCuaDriver } from '../src/driver/loop.ts'
import type { DriverAction, DriverBackend, DriverRawFrame } from '../src/driver/types.ts'
import type { ToolDefinition, ToolRunContext } from '@tomato/tools'
import { CuaConfig } from '../src/index.ts'
import { createCuaTaskTool } from '../src/driver/task.ts'

const TINY_JPEG = Buffer.from('/9j/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAAoAEADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAb/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCUArEqAAAAAAAAAAAAAAAAAAAAAA//2Q==', 'base64')
const FRAME: DriverRawFrame = { data: new Uint8Array(TINY_JPEG), mediaType: 'image/jpeg', width: 64, height: 40 }
const TINY_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWNgZGIGAAAOAAeCcsnOAAAAAElFTkSuQmCC'

class ScriptedAdapter extends LlmAdapter {
  readonly calls: GenerateOptions[] = []
  constructor(private readonly replies: readonly string[]) { super() }
  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return { provider, id: model, name: model, inputModalities: ['text', 'image'] }
  }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const index = this.calls.length
    this.calls.push(options)
    const text = this.replies[Math.min(index, this.replies.length - 1)] ?? ''
    yield { type: 'block-start', index: 0, blockType: 'text' }
    for (const chunk of text.match(/.{1,5}/gsu) ?? []) yield { type: 'text-delta', index: 0, text: chunk }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'usage', usage: { inputTokens: 12, outputTokens: 6 } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

async function setup(replies: readonly string[]) {
  const root = mkdtempSync(join(tmpdir(), 'cua-driver-'))
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    rmSync(root, { recursive: true, force: true })
  })
  await ctx.plugin(LocalAttachmentStore, { tomatoHome: root })
  await ctx.plugin(LlmRuntime)
  const adapter = new ScriptedAdapter(replies)
  ctx.llm.registerAdapter(['driverfake'], adapter)
  return { ctx, adapter, attachments: ctx.get('attachments')! }
}

function userText(options: GenerateOptions | undefined): string {
  const blocks = options?.messages[0]?.content ?? []
  return blocks.filter(block => block.type === 'text').map(block => block.text).join('')
}

describe('CUA driver line protocol', () => {
  it('parses valid commands, quotes, chords, and rejects malformed lines', () => {
    expect(parseDriverLine('click 500 1000')).toEqual({ type: 'action', action: { kind: 'click', x: 500, y: 1000 }, raw: 'click 500 1000' })
    expect(parseDriverLine('drag 0 0 1000 1000')).toMatchObject({ type: 'action', action: { kind: 'drag', fromX: 0, fromY: 0, toX: 1000, toY: 1000 } })
    expect(parseDriverLine('scroll 500 500 0 -3')).toMatchObject({ type: 'action', action: { kind: 'scroll', dx: 0, dy: -3 } })
    expect(parseDriverLine('type "line 1\\n\\"quoted\\" \\\\ ok"')).toMatchObject({
      type: 'action', action: { kind: 'type', text: 'line 1\n"quoted" \\ ok' },
    })
    expect(parseDriverLine('press cmd+shift+t')).toMatchObject({
      type: 'action', action: { kind: 'press', key: 't', modifiers: ['command', 'shift'] },
    })
    expect(parseDriverLine('done "Completed the export"')).toMatchObject({ type: 'done', summary: 'Completed the export' })
    expect(parseDriverLine('say "Need a file name"')).toMatchObject({ type: 'say', text: 'Need a file name' })
    expect(parseDriverLine('click 1001 0')).toMatchObject({ type: 'invalid' })
    expect(parseDriverLine('click 10')).toMatchObject({ type: 'invalid' })
    expect(parseDriverLine('press ctrl+foo+bar')).toMatchObject({ type: 'invalid' })
    expect(parseDriverLine('Here is what I will do:')).toMatchObject({ type: 'invalid' })
    expect(parseDriverLine('wait 10001')).toMatchObject({ type: 'invalid' })
    expect(gridToRelative(1000)).toBe(999)
    expect(gridToRelative(0)).toBe(0)
  })

  it('screens irreversible shortcuts, multi-line text, and sensitive targets locally', () => {
    expect(screenDriverAction({ action: 'pressKey', key: 'Backspace', modifiers: ['command'] }))
      .toMatchObject({ risk: 'high', decision: 'require_confirm' })
    expect(screenDriverAction({ action: 'typeText', text: 'hello\nworld' })).toMatchObject({ decision: 'require_confirm' })
    expect(screenDriverAction({ action: 'click', inspected: true, appName: 'Mail', targetLabels: ['发送'] }))
      .toMatchObject({ risk: 'high', decision: 'require_confirm' })
    expect(screenDriverAction({ action: 'click', inspected: true, appName: 'Finder', targetLabels: ['View'] }))
      .toMatchObject({ risk: 'low', decision: 'allow' })
  })
})

describe('CUA HTTP driver loop', () => {
  it('sends one transient screenshot per turn and executes complete lines while the reply streams', async () => {
    const { ctx, adapter, attachments } = await setup(['click 500 500\ntype "hello"', 'done "finished"'])
    const seen: DriverAction[] = []
    let transientSeen = false
    const backend: DriverBackend = {
      observe: async () => FRAME,
      authorize: () => ({ decision: 'allow' }),
      execute: async (action) => {
        const image = adapter.calls[adapter.calls.length - 1]?.messages[0]?.content
          .find(block => block.type === 'image')
        if (image?.type === 'image') {
          transientSeen = attachments.readTransientImageRequest(image.attachment) !== undefined
        }
        seen.push(action)
        return { status: 'ok', detail: 'dispatched' }
      },
    }
    const result = await runCuaDriver({
      llm: ctx.llm, attachments, route: { provider: 'driverfake', model: 'vision-test' }, backend,
      task: 'Click then type',
      config: { maxTurns: 5, maxDurationMs: 30_000, maxTokens: 10_000, maxOutputTokens: 600 },
      signal: new AbortController().signal,
    })
    expect(result).toMatchObject({ status: 'done', summary: 'finished', turns: 2, usage: { inputTokens: 24, outputTokens: 12 } })
    expect(seen.map(action => action.kind)).toEqual(['click', 'type'])
    expect(adapter.calls).toHaveLength(2)
    for (const call of adapter.calls) {
      expect(call.messages).toHaveLength(1)
      const blocks = call.messages[0]?.content ?? []
      expect(blocks.filter(block => block.type === 'image')).toHaveLength(1)
      const image = blocks.find(block => block.type === 'image')
      expect(image?.type === 'image' && image.attachment.attachmentId.startsWith('transient-jpeg-')).toBe(true)
    }
    expect(transientSeen).toBe(true)
    expect(userText(adapter.calls[0])).toContain('Turn 1 of 5')
    expect(userText(adapter.calls[1])).toContain('Turn 2 of 5')
    expect(userText(adapter.calls[1])).toContain('Executed click 500 500')
    expect(adapter.calls.every(call => call.messages.every(message => message.role === 'user'))).toBe(true)
  })

  it('stops remaining commands on a failed action and reports the failure next turn', async () => {
    const { ctx, adapter, attachments } = await setup(['click 100 100\nmove 200 200', 'done "recovered"'])
    const seen: DriverAction[] = []
    const backend: DriverBackend = {
      observe: async () => FRAME,
      execute: async (action) => {
        seen.push(action)
        return action.kind === 'click' ? { status: 'error', reason: 'target missing' } : { status: 'ok' }
      },
    }
    const result = await runCuaDriver({
      llm: ctx.llm, attachments, route: { provider: 'driverfake', model: 'vision-test' }, backend,
      task: 'Recover from failure',
      config: { maxTurns: 3, maxDurationMs: 30_000, maxTokens: 10_000, maxOutputTokens: 600 },
      signal: new AbortController().signal,
    })
    expect(result.status).toBe('done')
    expect(seen.map(action => action.kind)).toEqual(['click'])
    expect(userText(adapter.calls[1])).toContain('Failed click 100 100: target missing')
  })

  it('returns a pending risky action without executing it', async () => {
    const { ctx, attachments } = await setup(['type "hello\\nworld"\ndone "finished"'])
    const seen: DriverAction[] = []
    const result = await runCuaDriver({
      llm: ctx.llm, attachments, route: { provider: 'driverfake', model: 'vision-test' },
      backend: {
        observe: async () => FRAME,
        authorize: action => screenDriverAction({
          action: action.kind === 'type' ? 'typeText' : 'click',
          ...action.kind === 'type' ? { text: action.text } : {},
        }),
        execute: async (action) => { seen.push(action); return { status: 'ok' } },
      },
      task: 'Type two lines',
      config: { maxTurns: 3, maxDurationMs: 30_000, maxTokens: 10_000, maxOutputTokens: 600 },
      signal: new AbortController().signal,
    })
    expect(result.status).toBe('needs_confirmation')
    expect(result.pending).toMatchObject({ action: 'type "hello\\nworld"' })
    expect(seen).toHaveLength(0)
  })

  it('stops after two turns without executable commands', async () => {
    const { ctx, adapter, attachments } = await setup(['I will take a look', 'Still thinking'])
    const result = await runCuaDriver({
      llm: ctx.llm, attachments, route: { provider: 'driverfake', model: 'vision-test' },
      backend: { observe: async () => FRAME, execute: async () => ({ status: 'ok' }) },
      task: 'Do nothing',
      config: { maxTurns: 5, maxDurationMs: 30_000, maxTokens: 10_000, maxOutputTokens: 600 },
      signal: new AbortController().signal,
    })
    expect(result.status).toBe('no_progress')
    expect(adapter.calls).toHaveLength(2)
  })
})

describe('cua_task tool', () => {
  it('resolves a window, takes a transient screenshot, and runs the driver loop', async () => {
    const { ctx, adapter, attachments } = await setup(['click 500 500\ndone "task finished"'])
    const calls: Array<{ args: Record<string, unknown>; transient: boolean | undefined }> = []
    let listWindowCalls = 0
    const fakeTool: ToolDefinition = {
      name: 'cua',
      description: 'Fake native CUA tool for the task driver test.',
      parameters: {},
      output: { schema: {}, render: () => [] },
      async execute(rawArgs: unknown, execution: ToolRunContext): Promise<unknown> {
        const args = rawArgs as Record<string, unknown>
        calls.push({ args, transient: (execution as ToolRunContext & { transientFrame?: boolean }).transientFrame })
        const params = args.params as Record<string, unknown>
        switch (args.method) {
          case 'getCapabilities':
            return { platform: 'macos', permissions: { accessibility: true, screenRecording: true },
              appLevelAccessibility: true, systemPointer: true, keyboard: ['app'], sessionLocked: false,
              methods: ['getApp', 'listWindows', 'screenshot', 'click', 'typeText', 'pressKey'], coordinateSpace: 'screenshot-pixels', browser: false }
          case 'getApp':
            return { appHandle: 'fixture-app', name: 'Fixture', bundleId: 'test.fixture', running: true }
          case 'listWindows':
            listWindowCalls += 1
            return listWindowCalls === 1 ? [] : [{ windowId: '7', appName: 'Fixture', title: 'CUA fixture', bounds: { x: 0, y: 0, width: 100, height: 100 }, isOnScreen: true, onCurrentSpace: true }]
          case 'screenshot':
            return { windowId: params.windowId, mimeType: 'image/png', data: TINY_PNG,
              pixelWidth: 1, pixelHeight: 1, bounds: { x: 0, y: 0, width: 100, height: 100 }, coordinateSpace: 'window-points' }
          default:
            return { dispatched: true }
        }
      },
    }
    const config = CuaConfig({ driverProvider: 'driverfake', driverModel: 'vision-test', driverWindowWaitMs: 1000 })
    const tool = createCuaTaskTool({ ctx, config, tool: fakeTool })
    expect(tool).toBeDefined()
    const signal = new AbortController().signal
    const execution: ToolRunContext = {
      callId: ToolCallId('task-1'), rootCallId: ToolCallId('task-1'), name: 'cua_task', arguments: {},
      signal, token: Symbol() as ToolRunContext['token'], deferContext: () => {}, concludeTurn: () => {},
    }
    const result = await tool!.execute({ task: 'Click the middle of the window', app: 'Fixture' }, execution) as Record<string, unknown>
    expect(result).toMatchObject({ status: 'done', summary: 'task finished', actions: ['click 500 500'] })
    const screenshotCall = calls.find(call => call.args.method === 'screenshot')
    expect(screenshotCall?.transient).toBe(true)
    const clickCall = calls.find(call => call.args.method === 'click')
    expect(clickCall?.args.params).toMatchObject({ appHandle: 'fixture-app', windowId: '7', x: 500, y: 500, relative: true })
    expect(listWindowCalls).toBe(2)
    const image = adapter.calls[0]?.messages[0]?.content.find(block => block.type === 'image')
    expect(image?.type === 'image' && attachments.readTransientImageRequest(image.attachment) === undefined).toBe(true)
  })
})
