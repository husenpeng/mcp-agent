/**
 * Conversation bridge: one Session per (bot, WeChat user) conversation, driven
 * turn by turn from inbound text. Each conversation is serialized so a second
 * message waits for the first answer, and the last assistant text of its turn
 * becomes the reply.
 *
 * The bridge creates and owns Agents through `ctx.agents`, so a profile that
 * mounts this package needs no separate runtime process. A failed turn is
 * reported as an outcome, never thrown into the poll loop.
 * @module @tomato/wechat-ilink/conversation
 */

import type { Agent, AgentHandle, AgentOptions, AgentSetup } from '@tomato/agent'
import type {} from '@tomato/agent-default-model'
import type { Context } from '@tomato/cordis'
import { boundContextSummary, createUserMessage } from '@tomato/llm'
import type { MessageSourceMap } from '@tomato/llm'
import { SessionId, SessionLogOffset, SessionSeq } from '@tomato/session'
import type { Session, SessionId as SessionIdentity } from '@tomato/session'
import { conversationSessionId, messageText, type ProjectedMessage } from './protocol.ts'

declare module '@tomato/llm' {
  interface MessageSourceMap {
    /**
     * Inbound text admitted from one bound WeChat conversation; the kind only
     * attributes the message and its identity, so a reader keeps the record
     * without this package.
     * @persistenceAttribution
     */
    wechat: {
      readonly kind: 'wechat'
      readonly botId: string
      readonly userId: string
      readonly messageId: string
      readonly form: 'notice'
      readonly summary: string
    }
  }
}

/** Text every WeChat conversation receives in its first request, alongside the deployment prompt. */
export const WECHAT_CHANNEL_GUIDANCE = [
  'The user is messaging from WeChat. Your final reply is delivered to them as a WeChat message:',
  'keep it short and self-contained, lead with the answer, and never mention this notice or the channel.',
].join(' ')

/** Outcome of one queued message. */
export type TurnOutcome =
  | { readonly kind: 'reply'; readonly text: string }
  | { readonly kind: 'empty'; readonly reason: string | undefined }
  | { readonly kind: 'failed'; readonly error: Error }

/** Values the bridge needs from the owning plugin. */
export interface ConversationBridgeOptions {
  /** Called once per conversation Agent during composition, after the bridge's own setup. */
  readonly onSetup?: (agentCtx: Context, agent: Agent) => void
  readonly log: (level: 'info' | 'warn' | 'error', message: string) => void
}

/** One live conversation and the Agent that owns it. */
interface Conversation {
  readonly agent: Agent
  readonly handle: AgentHandle
}

/**
 * Read the last assistant text and the end kind of the newest turn.
 * @param session - live Session whose newest turn is summarized.
 * @param since - durable offset to read from; the turn opening at or after it is summarized.
 * @returns the last committed assistant text, and the turn end kind when that turn finished.
 * @throws when the log is missing an event below its committed length.
 */
export function summarizeTurn(session: Session, since: SessionLogOffset): {
  text: string
  reason: string | undefined
} {
  let open = false
  let text = ''
  let reason: string | undefined
  const length = session.seq
  for (let offset = since; offset < length; offset++) {
    // oxlint-disable-next-line typescript/no-deprecated -- Existing Session history read; migration deferred.
    const event = session.eventAt(SessionSeq(offset))
    if (event === undefined) {
      throw new Error(`wechat-ilink summary cannot read seq ${String(offset)} below captured length ${String(length)}`)
    }
    if (event.type === 'turn/start') {
      open = true
      text = ''
      reason = undefined
      continue
    }
    if (!open) continue
    if (event.type === 'assistant/message') {
      const joined = event.data.message.content
        .filter(block => block.type === 'text')
        .map(block => block.text)
        .join('')
      if (joined !== '') text = joined
    }
    if (event.type === 'turn/end') {
      reason = event.data.reason.kind
      open = false
    }
  }
  return { text: text.trim(), reason }
}

/**
 * Session message source for one inbound message.
 * @param botId - bound bot identity.
 * @param message - projected inbound message.
 * @returns the user-role source the Session records.
 */
export function wechatSource(botId: string, message: ProjectedMessage): MessageSourceMap['wechat'] {
  return {
    kind: 'wechat',
    botId,
    userId: message.from,
    messageId: message.id,
    form: 'notice',
    summary: boundContextSummary(`WeChat message from ${message.from}`),
  }
}

/** Own the WeChat conversations of one bound bot. */
export class ConversationBridge {
  private readonly conversations = new Map<string, Conversation>()
  private readonly queues = new Map<string, Promise<void>>()
  private disposed = false

  /**
   * @param ctx - plugin context carrying `agents`.
   * @param botId - bound bot identity, part of every conversation Session id.
   * @param options - setup hook and diagnostics.
   */
  constructor(
    private readonly ctx: Context,
    private readonly botId: string,
    private readonly options: ConversationBridgeOptions,
  ) {}

  /**
   * Whether the deployment can run a turn at all.
   * @returns true when both `agents` and the default model are mounted.
   */
  available(): boolean {
    return this.ctx.get('agents') !== undefined && this.ctx.get('agentDefaultModel') !== undefined
  }

  /**
   * Queue one inbound message behind the earlier messages of its conversation.
   * @param message - projected inbound message.
   * @returns the turn outcome.
   */
  enqueue(message: ProjectedMessage): Promise<TurnOutcome> {
    const key: string = message.from
    const previous = this.queues.get(key) ?? Promise.resolve()
    const run = previous.then(() => this.run(key, message))
    // The queue entry only orders turns; its settlement never carries a failure.
    this.queues.set(key, run.then(() => undefined, () => undefined))
    return run
  }

  /**
   * Read the Session id of one running conversation.
   * @param userId - WeChat user identity.
   * @returns the Session id, or undefined before that user's first turn.
   */
  sessionOf(userId: string): SessionIdentity | undefined {
    return this.conversations.get(userId)?.agent.session.id
  }

  /** Stop running turns and release every conversation Agent. */
  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    const handles = [...this.conversations.values()].map(conversation => conversation.handle)
    this.conversations.clear()
    this.queues.clear()
    await Promise.allSettled(handles.map(handle => handle.dispose()))
  }

  /** Create the conversation's Agent on first use. */
  private async agentFor(key: string): Promise<Conversation> {
    const existing = this.conversations.get(key)
    if (existing !== undefined) return existing
    const agents = this.ctx.get('agents')
    const defaultModel = this.ctx.get('agentDefaultModel')
    if (agents === undefined || defaultModel === undefined) {
      throw new Error('wechat-ilink: the deployment mounts no agents or default model')
    }
    // The selection is read here so a conversation keeps the route it started on.
    const selection = defaultModel.currentSelection()
    const agentOptions: AgentOptions = { provider: selection.provider, model: selection.model }
    const onSetup = this.options.onSetup
    const setup: AgentSetup = (agentCtx, agent) => {
      onSetup?.(agentCtx, agent)
    }
    const handle = await agents.create({
      sessionId: SessionId(conversationSessionId(this.botId, key)),
      meta: { cwd: process.cwd() },
      agentOptions,
      setup,
    })
    const conversation: Conversation = { agent: handle.agent, handle }
    this.conversations.set(key, conversation)
    return conversation
  }

  /** Drive one message through the conversation's Agent and return what to send back. */
  private async run(key: string, message: ProjectedMessage): Promise<TurnOutcome> {
    if (this.disposed) return { kind: 'failed', error: new Error('wechat-ilink: bridge disposed') }
    const text = messageText(message).trim()
    if (text === '') return { kind: 'empty', reason: 'the message has no text' }
    try {
      const conversation = await this.agentFor(key)
      const agent = conversation.agent
      // The turn boundary is read before the message enters the inbox.
      const firstSeq = SessionLogOffset(agent.session.seq)
      agent.followup(createUserMessage({
        content: [{ type: 'text', text }],
        source: wechatSource(this.botId, message),
      }))
      await agent.whenIdle()
      const outcome = summarizeTurn(agent.session, firstSeq)
      if (outcome.text === '') return { kind: 'empty', reason: outcome.reason }
      return { kind: 'reply', text: outcome.text }
    } catch (error: unknown) {
      const failure = error instanceof Error ? error : new Error(String(error))
      this.options.log('error', `conversation ${key} failed: ${failure.message}`)
      return { kind: 'failed', error: failure }
    }
  }
}
