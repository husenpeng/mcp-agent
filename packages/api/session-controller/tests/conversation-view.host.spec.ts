import { Context } from '@tomato/cordis'
import { createMessage, MessageId, ToolCallId } from '@tomato/llm'
import SessionStore, { SessionId, type Session } from '@tomato/session'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HistoryController } from '../src/history/controller.ts'
import { viewEntry } from '../src/history.ts'
import { WebController } from '../src/web/controller.ts'
import type { SessionHistoryView } from '../src/types.ts'
import { installSessionReadTestServices } from './test-remote.ts'

const roots: Context[] = []
const aborters: AbortController[] = []
afterEach(async () => {
  for (const abort of aborters.splice(0)) abort.abort()
  await Promise.all(roots.splice(0).map(ctx => ctx.fiber.dispose()))
  vi.restoreAllMocks()
})
async function fixture() {
  const ctx = new Context()
  roots.push(ctx)
  await ctx.plugin(SessionStore)
  installSessionReadTestServices(ctx)
  const history = new HistoryController(ctx)
  const web = new WebController(ctx, history, (observation) => { observation[Symbol.dispose]() })
  const session = ctx.sessions.create(SessionId('conversation-view-target'), { meta: { cwd: '/view-test' } })
  const abort = new AbortController()
  aborters.push(abort)
  const address = { kind: 'session' as const, sessionId: session.id }
  return { ctx, history, web, session, abort, address }
}

const view: SessionHistoryView = 'conversation'

/** One turn as an agent writes it: context, reasoning, a tool, its result, and the answer. */
function appendTurn(session: Session) {
  const turnStart = session.append('turn/start', { turn: 1 })
  const person = createMessage({ role: 'user', content: [{ type: 'text', text: '读一下这个文件' }], source: { kind: 'user' } })
  const prompt = session.append('user/message', person, { surfaceOp: 'append' })
  const context = createMessage({
    role: 'user', content: [{ type: 'text', text: '<system-reminder>workspace instructions</system-reminder>' }],
    source: { kind: 'system-prompt' },
  })
  const injected = session.append('user/message', context, { surfaceOp: 'append' })
  const stepStart = session.append('step/start', { turn: 1, step: 1 })
  const reasoningOnly = session.append('assistant/message', {
    turn: 1, step: 1,
    message: createMessage({
      role: 'assistant',
      content: [
        { type: 'reasoning', text: '先看看文件在哪' },
        { type: 'tool-call', id: ToolCallId('call-1'), name: 'bash', arguments: '{"cmd":"ls"}' },
      ],
      source: { kind: 'model', provider: 'blueai', model: 'glm-5.4', replayState: { responseId: 'resp-1' } },
    }),
    stream: [],
  }, { surfaceOp: 'append' })
  const callId = ToolCallId('call-1')
  const call = session.append('tool/call', { turn: 1, step: 1, callId, name: 'bash', arguments: '{"cmd":"ls -la"}' })
  const result = session.append('tool/result', {
    turn: 1, step: 1,
    message: {
      id: MessageId('result-1'), role: 'tool', toolCallId: callId, isError: false,
      source: { kind: 'tool', callId }, content: [{ type: 'text', text: 'README.md\n' }],
    },
  }, { surfaceOp: 'append', sourceEventSeqs: [call.seq] })
  const stepEnd = session.append('step/end', { turn: 1, step: 1 })
  const answer = session.append('assistant/message', {
    turn: 1, step: 2,
    message: createMessage({
      role: 'assistant',
      content: [
        { type: 'reasoning', text: '文件里只有一个 README' },
        { type: 'text', text: '目录里只有 README.md。' },
      ],
      source: { kind: 'model', provider: 'blueai', model: 'glm-5.4', replayState: { responseId: 'resp-2' } },
    }),
    stream: [],
    usage: { inputTokens: 120, outputTokens: 30, totalTokens: 150 },
  }, { surfaceOp: 'append' })
  const turnEnd = session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
  const permission = session.append('permission/preset', { preset: 'workspace-write' })
  const directory = session.append('working-directory/change', { cwd: '/view-test' })
  return {
    turnStart, prompt, injected, stepStart, reasoningOnly, call, result, stepEnd, answer, turnEnd, permission,
    directory,
  }
}

const typesOf = (records: readonly { event: { type: string } }[]) => records.map(record => record.event.type)

describe('conversation view of history', () => {
  it('keeps the person, the visible answer, the tool name, and the conversation facts; drops the rest', async () => {
    const f = await fixture()
    const events = appendTurn(f.session)

    expect(viewEntry(events.injected, view)).toBeUndefined()
    expect(viewEntry(events.stepStart, view)).toBeUndefined()
    expect(viewEntry(events.reasoningOnly, view)).toBeUndefined()
    expect(viewEntry(events.result, view)).toBeUndefined()
    expect(viewEntry(events.stepEnd, view)).toBeUndefined()

    for (const kept of [events.turnStart, events.prompt, events.turnEnd, events.permission, events.directory]) {
      expect(viewEntry(kept, view)).toEqual(viewEntry(kept, undefined))
    }

    const call = viewEntry(events.call, view)
    expect(call?.event).toMatchObject({
      type: 'tool/call', seq: events.call.seq, time: events.call.time,
      data: { turn: 1, step: 1, name: 'bash' },
    })
    expect(call?.event.data).not.toHaveProperty('arguments')
    expect(call?.event.data).not.toHaveProperty('callId')

    const answer = viewEntry(events.answer, view)
    expect(answer?.event).toMatchObject({
      type: 'assistant/message', seq: events.answer.seq, time: events.answer.time, surfaceOp: 'append',
      data: {
        turn: 1, step: 2,
        message: {
          id: events.answer.data.message.id, role: 'assistant',
          content: [{ type: 'text', text: '目录里只有 README.md。' }],
          source: { kind: 'model', provider: 'blueai', model: 'glm-5.4' },
        },
        usage: { inputTokens: 120, outputTokens: 30, totalTokens: 150 },
      },
    })
    expect(answer?.event.data).not.toHaveProperty('stream')
    expect(JSON.stringify(answer?.event.data)).not.toContain('replayState')
    expect(JSON.stringify(answer?.event.data)).not.toContain('reasoning')
  })

  it('keeps an interrupted marker on a cut-off answer and delivers every event in full without a view', async () => {
    const f = await fixture()
    const cutOff = f.session.append('assistant/message', {
      turn: 1, step: 1,
      message: createMessage({
        role: 'assistant', content: [{ type: 'text', text: '写了一半' }],
        source: { kind: 'model', provider: 'p', model: 'm' },
      }),
      stream: [], interrupted: true,
    }, { surfaceOp: 'append' })

    expect(viewEntry(cutOff, view)?.event.data).toMatchObject({ interrupted: true })
    const events = appendTurn(f.session)
    expect(viewEntry(events.result, undefined)).toEqual({ type: 'event', event: events.result })
  })

  it('reads a page whose cut, cursor, and hasMore match the full page, holding only the kept events', async () => {
    const f = await fixture()
    const events = appendTurn(f.session)
    const full = await f.history.events({ address: f.address }, f.abort.signal)
    const conversation = await f.history.events({ address: f.address, view }, f.abort.signal)

    expect(conversation.cursor).toBe(full.cursor)
    expect(conversation.hasMore).toBe(false)
    // The echo is how a reader tells a Host that projected the page from an
    // older one that ignored the request field.
    expect(conversation.view).toBe('conversation')
    expect(full).not.toHaveProperty('view')
    expect(typesOf(full.records)).toEqual([
      'turn/start', 'user/message', 'user/message', 'step/start', 'assistant/message', 'tool/call', 'tool/result',
      'step/end', 'assistant/message', 'turn/end', 'permission/preset', 'working-directory/change',
    ])
    expect(typesOf(conversation.records)).toEqual([
      'turn/start', 'user/message', 'tool/call', 'assistant/message', 'turn/end', 'permission/preset',
      'working-directory/change',
    ])
    expect(conversation.records.map(record => record.event.seq)).toEqual([
      events.turnStart.seq, events.prompt.seq, events.call.seq, events.answer.seq, events.turnEnd.seq,
      events.permission.seq, events.directory.seq,
    ])
  })

  it('projects the opening snapshot and every live event of a follow, skipping dropped events without a gap', async () => {
    const f = await fixture()
    appendTurn(f.session)
    const stream = f.web.follow({ address: f.address, view }, f.abort.signal)[Symbol.asyncIterator]()
    const openingTypes = [
      'turn/start', 'user/message', 'tool/call', 'assistant/message', 'turn/end', 'permission/preset',
      'working-directory/change',
    ]
    expect(await stream.next()).toMatchObject({
      done: false,
      value: {
        type: 'snapshot',
        view: 'conversation',
        records: openingTypes.map(type => ({ type: 'event', event: { type } })),
      },
    })

    const first = f.session.append('turn/start', { turn: 2 })
    f.session.append('step/start', { turn: 2, step: 1 })
    f.session.append('assistant/attempt', { turn: 2, step: 1, stream: [] })
    const call = f.session.append('tool/call', {
      turn: 2, step: 1, callId: ToolCallId('call-2'), name: 'memory_search', arguments: '{"query":"x"}',
    })
    f.session.append('tool/result', {
      turn: 2, step: 1,
      message: {
        id: MessageId('result-2'), role: 'tool', toolCallId: ToolCallId('call-2'), isError: false,
        source: { kind: 'tool', callId: ToolCallId('call-2') }, content: [{ type: 'text', text: '[]' }],
      },
    }, { surfaceOp: 'append', sourceEventSeqs: [call.seq] })
    const answer = f.session.append('assistant/message', {
      turn: 2, step: 1,
      message: createMessage({
        role: 'assistant', content: [{ type: 'text', text: '没有找到。' }],
        source: { kind: 'model', provider: 'p', model: 'm' },
      }),
      stream: [],
    }, { surfaceOp: 'append' })

    // The dropped step and attempt lie between the Turn start and the call; the
    // stream must not report the gap they left.
    expect(await stream.next()).toMatchObject({
      done: false, value: { type: 'event', event: { type: 'turn/start', seq: first.seq } },
    })
    expect(await stream.next()).toMatchObject({
      done: false, value: { type: 'event', event: { type: 'tool/call', seq: call.seq, data: { name: 'memory_search' } } },
    })
    expect(await stream.next()).toMatchObject({
      done: false, value: { type: 'event', event: { type: 'assistant/message', seq: answer.seq } },
    })
    f.abort.abort()
  })

  it('carries assistant presentation frames through a conversation follow untouched', async () => {
    const f = await fixture()
    const stream = f.web.follow({ address: f.address, view, assistantStream: true }, f.abort.signal)[Symbol.asyncIterator]()
    expect(await stream.next()).toMatchObject({
      done: false, value: { type: 'snapshot', view: 'conversation', assistantStream: { revision: 0 } },
    })
    f.abort.abort()
  })
})
