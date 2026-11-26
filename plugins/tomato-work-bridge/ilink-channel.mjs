/**
 * WeChat iLink channel controller for the work bridge host: owns the durable
 * connection state, the single QR bind in flight, and the consumer loop that
 * answers an inbound WeChat text with a quick reply from the configured answer
 * model.
 *
 * The answer model is an OpenAI-compatible chat endpoint, called with the
 * profile gateway credentials. The gateway is send-last, so the consumer
 * answers one message at a time and only while the profile's host is running.
 * @module tomato-work-bridge/ilink-channel
 */

import fs from 'node:fs'
import path from 'node:path'
import {
  IlinkError, IlinkStatusError, NO_TEXT_NOTICE, createIlinkClient,
  ILINK_DEFAULT_BASE_URL, inboundText, splitReply,
} from './ilink.mjs'
import { createIlinkCommands } from './ilink-commands.mjs'
import { createTomatoBridge } from './ilink-tomato.mjs'
import { decideGroupReply } from './ilink-groups.mjs'

/** Empty connection state: no bound bot, no cursor. */
const EMPTY = { botToken: '', botId: '', userId: '', baseUrl: '', cursor: '' }

/** Gateway calls a QR bind may spend before it refreshes, and refreshes before it expires. */
const MAX_BIND_POLLS = 20
const MAX_BIND_REFRESHES = 3
const MAX_CONSECUTIVE_FAILURES = 5
const RETRY_DELAY_MS = 5_000
const ANSWER_TIMEOUT_MS = 90_000
const ANSWER_MAX_TOKENS = 500
/** Conversation exchanges kept for the settings detail view, newest last. */
const HISTORY_LIMIT = 200
const REPLY_GUIDANCE = '你在微信里回答用户的消息。回答要短、直接、自成一体：先给结论，不分点堆砌，不提这条指令本身，也不提任何系统或插件。'

/**
 * Bind and consumer controller for one profile.
 */
export class IlinkChannel {
  #connection = { ...EMPTY }
  #bind
  #bindPolls = 0
  #bindRefreshes = 0
  #answered = 0
  #lastAnswerAt = null
  #lastError = null
  #consumer
  #disposed = false
  #history = []

  /**
   * @param options - state location, the answer callback, and the host log.
   * @param options.stateFile - where `state.json` lives, written `0600`; empty keeps the state in memory.
   * @param options.historyFile - where the exchange log lives, written `0600`; empty keeps it in memory.
   * @param options.answer - produces the reply for one inbound text; a resolved undefined sends nothing.
   * @param options.command - handles an owner configuration command; returns the reply text, or undefined when the text is not a command. Only the bound owner's messages reach it.
   * @param options.log - receives bind and consumer facts.
   * @param options.baseUrl - gateway origin used until a confirmation reports its own.
   * @param options.client - gateway client factory; defaults to the shared Origin client.
   * @param options.ctx - the plugin's Cordis context; enables the Tomato AI task bridge when present.
   */
  constructor(options) {
    this.options = options
  }

  /**
   * Load the persisted state and start the consumer when it holds a bot token.
   * @returns nothing.
   */
  start() {
    this.#connection = this.#load()
    this.#history = this.#loadHistory()
    if (this.#connection.botToken === '' || this.#disposed) return
    this.#consumerTask = this.#startConsumer()
  }

  /**
   * Recent conversation exchanges for the settings detail view, newest last.
   * @param limit - most recent entries to return; defaults to all kept.
   * @returns the exchanges: sender, inbound text, reply parts, outcome, timestamps.
   */
  history(limit = HISTORY_LIMIT) {
    return this.#history.slice(-Math.max(0, limit))
  }

  /** Settles when the consumer loop has ended, or immediately when none started. */
  #consumerTask = Promise.resolve()

  /**
   * End the consumer and settle its loop.
   * @returns a promise that settles once no consumer call is in flight.
   */
  async dispose() {
    this.#disposed = true
    this.#consumer?.abort()
    this.#consumer = undefined
    await this.#consumerTask.catch(() => undefined)
  }

  /**
   * Connection facts for the settings section; never the token itself.
   * @returns the report.
   */
  status() {
    const c = this.#connection
    return {
      connected: c.botToken !== '',
      botId: c.botId,
      userId: c.userId,
      baseUrl: c.baseUrl || this.options.baseUrl || ILINK_DEFAULT_BASE_URL,
      lastAnswerAt: this.#lastAnswerAt,
      lastError: this.#lastError,
      answered: this.#answered,
    }
  }

  /**
   * Start a QR bind, or report the one already in flight.
   * @returns the bind the settings section renders.
   */
  async beginBind() {
    const open = this.#bind !== undefined && (this.#bind.status === 'wait' || this.#bind.status === 'scaned')
    if (open) return this.#bind
    this.#bindPolls = 0
    this.#bindRefreshes = 0
    try {
      const started = await this.#client('').startLogin()
      this.#bind = { qrcode: started.qrcode, qrcodeUrl: started.qrcodeUrl, status: 'wait' }
    } catch (error) {
      this.#bind = { qrcode: '', qrcodeUrl: '', status: 'failed', error: describe(error) }
    }
    return this.#bind
  }

  /**
   * Poll the bind in flight once; a closed window refreshes the QR up to the refresh limit.
   * @returns the bind status and, after a confirmation, the connection report.
   */
  async pollBind() {
    const bind = this.#bind
    if (bind === undefined) return { status: 'expired' }
    if (bind.status === 'confirmed' || bind.status === 'failed') return { status: bind.status, error: bind.error }
    if (bind.status === 'expired' || this.#bindPolls >= MAX_BIND_POLLS) return this.#refreshBind(bind)
    this.#bindPolls += 1
    try {
      const outcome = await this.#client('').pollLogin(bind.qrcode)
      if (outcome.status === 'expired') return this.#refreshBind(bind)
      this.#bind = { ...bind, status: outcome.status }
      if (outcome.confirmed !== undefined) {
        const confirmed = outcome.confirmed
        this.#save({ botToken: confirmed.botToken, botId: confirmed.botId, userId: confirmed.userId, baseUrl: confirmed.baseUrl, cursor: '' })
        this.#lastError = null
        this.options.log.info(`work-bridge iLink: bound ${confirmed.botId}`)
        this.#consumerTask = this.#startConsumer()
      }
      return { status: this.#bind.status, statusResponse: this.status() }
    } catch (error) {
      this.#bind = { ...bind, status: 'failed', error: describe(error) }
      return { status: 'failed', error: this.#bind.error }
    }
  }

  /**
   * Replace an expired QR, or report the bind expired once refreshes run out.
   * @param bind - the bind that closed.
   * @returns the new bind status.
   */
  async #refreshBind(bind) {
    if (this.#bindRefreshes >= MAX_BIND_REFRESHES) {
      this.#bind = { ...bind, status: 'expired' }
      return { status: 'expired' }
    }
    this.#bindRefreshes += 1
    const refreshed = await this.beginBind()
    return { status: refreshed.status, error: refreshed.error }
  }

  /**
   * Forget the bound bot and stop the consumer.
   * @returns the cleared connection report.
   */
  unbind() {
    this.#consumer?.abort()
    this.#consumer = undefined
    this.#bind = undefined
    this.#save({ ...EMPTY })
    return this.status()
  }

  /**
   * Resolve the gateway client for one token and origin.
   * @param token - bot token, empty during a bind.
   * @param baseUrl - origin the connection stored, when it has one.
   * @returns the client.
   */
  #client(token, baseUrl) {
    const origin = baseUrl || this.options.baseUrl || ILINK_DEFAULT_BASE_URL
    return this.options.client === undefined
      ? createIlinkClient(origin, token)
      : this.options.client(origin, token)
  }

  /**
   * Start the consumer loop when a bound token is present and none runs.
   * @returns the loop's completion, never rejected: failures are reported through the log.
   */
  #startConsumer() {
    if (this.#disposed || this.#consumer !== undefined) return this.#consumerTask
    const controller = new AbortController()
    this.#consumer = controller
    const task = this.#consume(controller.signal).catch((error) => {
      this.#lastError = describe(error)
      this.options.log.error(`work-bridge iLink consumer: ${this.#lastError}`)
    }).finally(() => {
      if (this.#consumer === controller) this.#consumer = undefined
    })
    this.#consumerTask = task
    return task
  }

  /**
   * Poll for inbound messages and answer each one until the signal ends the loop.
   * @param signal - the consumer's lifetime.
   * @returns nothing.
   */
  async #consume(signal) {
    let failures = 0
    while (!signal.aborted) {
      const c = this.#connection
      const client = this.#client(c.botToken, c.baseUrl)
      let batch
      try {
        batch = await client.getUpdates(c.cursor, signal)
        failures = 0
      } catch (error) {
        if (signal.aborted) return
        if (error instanceof IlinkStatusError && error.sessionExpired) {
          this.#lastError = '微信登录已失效，请重新扫码绑定'
          this.options.log.error(`work-bridge iLink: ${this.#lastError}`)
          this.#save({ ...this.#connection, botToken: '' })
          this.#consumer = undefined
          return
        }
        failures += 1
        this.#lastError = describe(error)
        this.options.log.error(`work-bridge iLink poll: ${this.#lastError}`)
        if (failures >= MAX_CONSECUTIVE_FAILURES) return
        await delay(RETRY_DELAY_MS, signal)
        continue
      }
      if (batch.cursor !== undefined && batch.cursor !== '') this.#save({ ...this.#connection, cursor: batch.cursor })
      for (const message of batch.messages) {
        if (signal.aborted) return
        await this.#answerOne(client, message, signal)
      }
    }
  }

  /**
   * Answer one inbound message and send the reply into its conversation.
   * @param client - the consumer's gateway client.
   * @param message - one inbound `msgs` entry.
   * @param signal - the consumer's lifetime; a send after it ended is dropped.
   * @returns nothing.
   */
  async #answerOne(client, message, signal) {
    const sender = typeof message.from_user_id === 'string' ? message.from_user_id : ''
    // Skip only the bot's own echoes. The bound owner IS the intended user:
    // their messages arrive with from_user_id equal to the stored userId, so
    // filtering that id would drop every message the channel exists to answer.
    if (sender === '' || sender === this.#connection.botId) return
    const inbound = inboundText(message)
    const exchange = {
      at: Date.now(), sender,
      text: inbound?.text ?? '', kind: inbound === undefined ? 'non-text' : 'text',
      reply: '', outcome: 'pending', error: '',
    }
    let reply
    try {
      if (inbound === undefined) {
        reply = NO_TEXT_NOTICE
      } else if (sender === this.#connection.userId) {
        // Configuration commands are owner-only; everyone else's text goes to the model.
        // The handler resolves per message so a hot-reloaded commands module applies
        // without re-running the plugin entry. An explicit options.command wins.
        const handler = this.options.command ?? this.#defaultCommands()
        const handled = handler === undefined ? undefined : await handler(inbound.text, { sender, contextToken: inbound.contextToken })
        reply = handled !== undefined ? handled : await this.options.answer(inbound.text, { sender })
      } else {
        // Group policy (phase C): non-owner messages in a group answer only when
        // the group is enabled and the trigger matches. Direct chats pass through.
        const groupId = typeof message.group_id === 'string' ? message.group_id : ''
        if (groupId !== '') {
          const decision = decideGroupReply({ config: this.#liveConfig(), message, text: inbound.text, botId: this.#connection.botId })
          if (!decision.respond) {
            exchange.outcome = 'dropped'
            exchange.reply = ''
            this.#record(exchange)
            return
          }
          reply = await this.options.answer(decision.prompt, { sender, system: decision.system })
        } else {
          reply = await this.options.answer(inbound.text, { sender })
        }
      }
    } catch (error) {
      reply = `处理失败：${describe(error)}`
    }
    if (signal.aborted || reply === undefined || reply.trim() === '') {
      exchange.outcome = 'dropped'
      this.#record(exchange)
      return
    }
    exchange.reply = reply
    try {
      for (const part of splitReply(reply)) {
        if (signal.aborted) return
        await client.sendText(sender, part, inbound?.contextToken ?? '')
      }
      exchange.outcome = 'answered'
      this.#answered += 1
      this.#lastAnswerAt = Date.now()
      this.#lastError = null
      this.options.log.info(`work-bridge iLink: answered ${sender}`)
    } catch (error) {
      exchange.outcome = 'failed'
      exchange.error = describe(error)
      this.#lastError = exchange.error
      this.options.log.error(`work-bridge iLink send: ${this.#lastError}`)
    }
    this.#record(exchange)
  }

  /** Read the live ilink.json beside the state file; empty object when absent. */
  #liveConfig() {
    if (!this.options.stateFile) return {}
    const configFile = path.join(path.dirname(path.dirname(this.options.stateFile)), 'ilink.json')
    try {
      const parsed = JSON.parse(fs.readFileSync(configFile, 'utf8'))
      return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    } catch {
      return {}
    }
  }

  /**
   * The built-in owner command handler, derived from the state file location:
   * `ilink/state.json` sits beside the host's `ilink.json` one directory up.
   * The task bridge delivers results through the same gateway client the
   * consumer uses, so a settled task reaches WeChat without the plugin entry.
   * @returns the handler, or undefined when the state is memory-only.
   */
  #defaultCommands() {
    if (!this.options.stateFile) return undefined
    const root = path.dirname(path.dirname(this.options.stateFile))
    const configFile = path.join(root, 'ilink.json')
    const deliver = async (sender, text, contextToken) => {
      const c = this.#connection
      const client = this.#client(c.botToken, c.baseUrl)
      for (const part of splitReply(text)) await client.sendText(sender, part, contextToken)
    }
    // The Tomato AI bridge needs the host context (agents/workspaceRegistry/…);
    // the entry passes it once at apply. Without it, /task reports unavailable.
    const tasks = this.options.ctx === undefined ? undefined : createTomatoBridge({
      ctx: this.options.ctx,
      jobFile: path.join(root, 'ilink', 'jobs.json'),
      workspaceRoot: path.join(root, 'workspaces', 'wechat'),
      deliver,
      log: this.options.log,
    })
    return createIlinkCommands({ configFile, history: limit => this.history(limit), tasks })
  }

  /** Append one exchange to the bounded history and persist it. */
  #record(exchange) {
    this.#history.push(exchange)
    if (this.#history.length > HISTORY_LIMIT) this.#history = this.#history.slice(-HISTORY_LIMIT)
    if (!this.options.historyFile) return
    try {
      fs.mkdirSync(path.dirname(this.options.historyFile), { recursive: true })
      const temporary = `${this.options.historyFile}.tmp`
      fs.writeFileSync(temporary, `${JSON.stringify(this.#history, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
      fs.renameSync(temporary, this.options.historyFile)
    } catch (error) {
      this.options.log.error(`work-bridge iLink history write: ${describe(error)}`)
    }
  }

  /** Read the exchange log; an absent or malformed file starts an empty history. */
  #loadHistory() {
    if (!this.options.historyFile) return []
    try {
      const parsed = JSON.parse(fs.readFileSync(this.options.historyFile, 'utf8'))
      if (!Array.isArray(parsed)) return []
      return parsed.filter(e => e !== null && typeof e === 'object' && typeof e.at === 'number').slice(-HISTORY_LIMIT)
    } catch (error) {
      if (!(error instanceof Error && error.code === 'ENOENT')) {
        this.options.log.error(`work-bridge iLink history: ${describe(error)}`)
      }
      return []
    }
  }

  /** Read the state file, treating an absent one as logged out. */
  #load() {
    if (this.options.stateFile === '') return { ...EMPTY }
    let parsed
    try {
      parsed = JSON.parse(fs.readFileSync(this.options.stateFile, 'utf8'))
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return { ...EMPTY }
      const field = key => (typeof parsed[key] === 'string' ? parsed[key] : '')
      return { botToken: field('botToken'), botId: field('botId'), userId: field('userId'), baseUrl: field('baseUrl'), cursor: field('cursor') }
    } catch (error) {
      // An absent state file is a logged-out channel; the operator scans again.
      if (!(error instanceof Error && error.code === 'ENOENT')) {
        this.options.log.error(`work-bridge iLink state: ${describe(error)}`)
      }
      return { ...EMPTY }
    }
  }

  /** Replace the state file atomically, keeping the credentials owner-readable only. */
  #save(connection) {
    this.#connection = connection
    if (this.options.stateFile === '') return
    try {
      fs.mkdirSync(path.dirname(this.options.stateFile), { recursive: true })
      const temporary = `${this.options.stateFile}.tmp`
      fs.writeFileSync(temporary, `${JSON.stringify(connection, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
      fs.renameSync(temporary, this.options.stateFile)
    } catch (error) {
      this.options.log.error(`work-bridge iLink state write: ${describe(error)}`)
    }
  }
}

/**
 * Turn any thrown value into one line an operator can act on.
 * @param error - the thrown value.
 * @returns the line.
 */
export function describe(error) {
  if (error instanceof IlinkError) return error.message
  if (error instanceof Error) return error.message
  return String(error)
}

/**
 * Ask an OpenAI-compatible chat endpoint for one short reply.
 * @param options - endpoint, credentials, and model.
 * @param options.baseUrl - endpoint origin with its version path, such as `https://host/v1`.
 * @param options.apiKey - bearer credential; empty sends none.
 * @param options.model - model id.
 * @param options.fetch - transport; defaults to the global fetch.
 * @param text - the inbound WeChat text.
 * @returns the answer text.
 */
export async function chatReply(options, text, priorMessages = []) {
  const endpoint = `${options.baseUrl.replace(/\/+$/u, '')}/chat/completions`
  const headers = { 'content-type': 'application/json' }
  if (options.apiKey !== '') headers.authorization = `Bearer ${options.apiKey}`
  const send = options.fetch ?? ((...args) => fetch(...args))
  const response = await send(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: options.model,
      max_tokens: ANSWER_MAX_TOKENS,
      messages: [{ role: 'system', content: REPLY_GUIDANCE }, ...priorMessages, { role: 'user', content: text }],
    }),
    signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`回答模型 HTTP ${String(response.status)}: ${(await response.text()).slice(0, 200)}`)
  const textBody = await response.text()
  let body
  try {
    body = JSON.parse(textBody)
  } catch {
    // A relay origin without its version path answers the SPA HTML page with
    // HTTP 200; name the likely cause instead of a raw JSON parse crash.
    throw new Error(`回答模型地址未返回 JSON（${endpoint}）：请确认模型地址带版本路径，如 https://host/v1`)
  }
  const content = body?.choices?.[0]?.message?.content
  if (typeof content !== 'string') throw new Error('回答模型没有返回文本')
  return content.trim()
}

/**
 * Sleep that ends early when the consumer is disposed.
 * @param ms - the window.
 * @param signal - the consumer's lifetime.
 * @returns nothing.
 */
async function delay(ms, signal) {
  await new Promise(resolve => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    function onAbort() {
      clearTimeout(timer)
      resolve()
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}