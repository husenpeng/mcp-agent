import type {} from '@tomato/agent-default-model'
import { Context } from '@tomato/cordis'
import AgentDefaultModel from '@tomato/agent-default-model'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@tomato/agent-loop-testkit'
import { createUserMessage } from '@tomato/llm'
import * as LlmDeepSeek from '@tomato/llm-deepseek-api-key'
import { startMockLlmServer } from '@tomato/llm-mock-server'
import { adoptSessionEvent, Session, SessionId, SessionLogOffset, SessionSeq, type SessionEvent } from '@tomato/session'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConversationBridge, summarizeTurn, wechatSource } from '../src/conversation.ts'
import { conversationSessionId, projectUpdates, type ProjectedMessage } from '../src/protocol.ts'

let context: Context | undefined
const cleanup: (() => Promise<unknown>)[] = []

afterEach(async () => {
  vi.unstubAllEnvs()
  const owned = context
  context = undefined
  const tasks: Promise<unknown>[] = [...cleanup.splice(0).map(async run => run())]
  if (owned !== undefined) tasks.push(owned.fiber.dispose())
  await Promise.allSettled(tasks)
})

/** Build one inbound text message the way the gateway reports it. */
function inbound(text: string, id: number, from = 'u1@im.wechat'): ProjectedMessage {
  const [message] = projectUpdates({
    msgs: [{ message_id: id, from_user_id: from, context_token: `ctx-${id}`, message_type: 1, item_list: [{ type: 1, text_item: { text } }] }],
  }).messages
  if (message === undefined) throw new Error('fixture produced no message')
  return message
}

/** Mount the production loop with a scripted provider and no tools or sandbox. */
async function mount(text: string): Promise<ConversationBridge> {
  const server = await startMockLlmServer({ sequence: ['success'], repeatLast: true, successText: text })
  cleanup.push(() => server.close())
  vi.stubEnv('DEEPSEEK_API_KEY', 'mock-key')
  const ctx = new Context()
  context = ctx
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(LlmDeepSeek, { baseURL: server.baseURL })
  await ctx.plugin(AgentDefaultModel, { provider: 'deepseek-official', model: 'deepseek-v4-flash' })
  await mountAgentLoopTestHarness(ctx)
  return new ConversationBridge(ctx, 'bot@im.bot', { log: () => {} })
}

describe('ConversationBridge', () => {
  it('answers one message with the turn final text', { timeout: 30_000 }, async () => {
    const bridge = await mount('the answer')
    await expect(bridge.enqueue(inbound('question', 1))).resolves.toEqual({ kind: 'reply', text: 'the answer' })
  })

  it('orders turns of one conversation and keeps them on one Session', { timeout: 30_000 }, async () => {
    const bridge = await mount('answer')
    const settled = await Promise.all([bridge.enqueue(inbound('first', 1)), bridge.enqueue(inbound('second', 2))])
    expect(settled.map(outcome => outcome.kind)).toEqual(['reply', 'reply'])
    expect(bridge.sessionOf('u1@im.wechat')).toBe(SessionId(conversationSessionId('bot@im.bot', 'u1@im.wechat')))
  })

  it('gives each WeChat user a distinct Session', { timeout: 30_000 }, async () => {
    const bridge = await mount('answer')
    await bridge.enqueue(inbound('one', 1, 'a@im.wechat'))
    await bridge.enqueue(inbound('two', 2, 'b@im.wechat'))
    expect(bridge.sessionOf('a@im.wechat')).not.toBe(bridge.sessionOf('b@im.wechat'))
  })

  it('reports a message without text without creating a turn', { timeout: 30_000 }, async () => {
    const bridge = await mount('answer')
    const [image] = projectUpdates({
      msgs: [{ message_id: 3, from_user_id: 'u@im.wechat', item_list: [{ type: 2, image_item: {} }] }],
    }).messages
    await expect(bridge.enqueue(image as ProjectedMessage)).resolves.toEqual({ kind: 'empty', reason: 'the message has no text' })
  })

  it('releases every conversation Agent on dispose', { timeout: 30_000 }, async () => {
    const bridge = await mount('answer')
    await bridge.enqueue(inbound('hello', 1))
    await bridge.dispose()
    await expect(bridge.enqueue(inbound('after', 2))).resolves.toMatchObject({ kind: 'failed' })
  })
})

describe('session projection helpers', () => {
  it('tags the source with the conversation identity', () => {
    expect(wechatSource('bot@im.bot', inbound('hi', 9))).toMatchObject({
      kind: 'wechat', botId: 'bot@im.bot', userId: 'u1@im.wechat', messageId: '9', form: 'notice',
    })
  })

  it('keeps a wechat-sourced message readable by a Session that mounts no producer', () => {
    // The source kind only attributes the message, so a reader without this
    // package admits the record and keeps every source field as written.
    const message = createUserMessage({ content: [{ type: 'text', text: 'hi' }], source: wechatSource('bot@im.bot', inbound('hi', 9)) })
    const event: SessionEvent<'user/message'> = { type: 'user/message', seq: SessionSeq(0), time: 1, surfaceOp: 'append', data: message }
    expect(Session.create(SessionId('reader-without-producer'), [event]).eventAt(SessionSeq(0))).toEqual(event)
    expect(adoptSessionEvent(structuredClone(event))).toEqual(event)
  })

  it('reads the last assistant text and end kind of the newest turn only', () => {
    interface FixtureEvent {
      type: string
      data: { reason?: { kind: string }; message?: { content: { type: string; text?: string }[] } }
    }
    const answer = (value: string, extraCall: boolean): FixtureEvent => ({
      type: 'assistant/message',
      data: {
        message: {
          content: extraCall
            ? [{ type: 'tool-call' }, { type: 'text', text: value }]
            : [{ type: 'text', text: value }],
        },
      },
    })
    const events: FixtureEvent[] = [
      { type: 'turn/start', data: {} },
      answer('old', false),
      { type: 'turn/end', data: { reason: { kind: 'completed' } } },
      { type: 'turn/start', data: {} },
      answer('new', true),
      { type: 'turn/end', data: { reason: { kind: 'aborted' } } },
    ]
    const session = { seq: events.length, eventAt: (offset: number) => events[offset] }
    expect(summarizeTurn(session as never, SessionLogOffset(3))).toEqual({ text: 'new', reason: 'aborted' })
  })
})
