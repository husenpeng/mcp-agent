/**
 * WeChat iLink channel plugin: binds one bot account by QR scan, long-polls the
 * gateway for messages from the bound WeChat user, runs each text message as a
 * turn of that user's conversation Session, and sends the last assistant text
 * back into the same conversation.
 *
 * The channel is send-last: a gateway rate limit and the missing first-contact
 * token mean a bot answers an inbound message instead of pushing unprompted.
 * Approvals still belong to the app; a turn blocked on one ends without text
 * and the sender is told to approve it there.
 * @module @tomato/wechat-ilink
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@tomato/cordis'
import type {} from '@tomato/agent'
import type {} from '@tomato/agent-default-model'
import type {} from '@tomato/llm'
import type {} from '@tomato/session'
import type {} from '@tomato/system-prompt'
import z from '@tomato/schemastery'
import { qrMatrix, type QrMatrix } from './qr.ts'
import { emptyTurnNotice, splitReply } from './reply.ts'
import { ConversationBridge, WECHAT_CHANNEL_GUIDANCE } from './conversation.ts'
import { runLogin, type LoginProgress } from './login.ts'
import {
  createIlinkClient,
  IlinkStatusError,
  ILINK_DEFAULT_BASE_URL,
  type IlinkClient,
  type ProjectedMessage,
  type QrLoginConfirmation,
} from './protocol.ts'

export type * from './brand.ts'
export type * from './conversation.ts'
export type * from './protocol.ts'

/** Cordis function-plugin name. */
export const name = 'wechat-ilink'

/** Required configuration. */
export interface Config {
  /** Directory holding the login state file; created on first save. */
  readonly stateDir: string
  /** Gateway origin; a confirmed login may report a different one, which is then stored. */
  readonly baseUrl: string
  /** Bound WeChat user the channel accepts; empty accepts the account that scanned the QR code. */
  readonly allowUser: string
  /** Maximum text a single reply message carries. */
  readonly replyChunkChars: number
  /** Pause before the next poll after a gateway failure. */
  readonly retryDelayMs: number
  /** Consecutive failures after which the loop stops and reports through the log. */
  readonly maxConsecutiveFailures: number
}

export const Config: z<Config> = z.object({
  stateDir: z.string().default(join(homedir(), '.tomato', 'wechat-ilink')),
  baseUrl: z.string().default(ILINK_DEFAULT_BASE_URL),
  allowUser: z.string().default(''),
  replyChunkChars: z.number().step(1).min(1).max(20_000).default(1_500),
  retryDelayMs: z.number().step(1).min(100).max(600_000).default(5_000),
  maxConsecutiveFailures: z.number().step(1).min(1).max(100).default(5),
})

/** Durable channel state: the bot credentials and the poll cursor. */
interface ChannelState {
  readonly botToken: string
  readonly botId: string
  readonly userId: string
  readonly baseUrl: string
  readonly cursor: string
}

const EMPTY_STATE: ChannelState = { botToken: '', botId: '', userId: '', baseUrl: '', cursor: '' }

/** Read the state file, treating an absent or unreadable file as logged out. */
function loadState(dir: string): ChannelState {
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'))
  } catch {
    // An absent or corrupt state file means no stored login; the operator scans again.
    return EMPTY_STATE
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return EMPTY_STATE
  const record = parsed as Record<string, unknown>
  const field = (key: string): string => (typeof record[key] === 'string' ? record[key] : '')
  return {
    botToken: field('botToken'),
    botId: field('botId'),
    userId: field('userId'),
    baseUrl: field('baseUrl'),
    cursor: field('cursor'),
  }
}

/** Replace the state file atomically, keeping the credentials owner-readable only. */
function saveState(dir: string, state: ChannelState): void {
  mkdirSync(dir, { recursive: true })
  const target = join(dir, 'state.json')
  const temporary = `${target}.tmp`
  writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  renameSync(temporary, target)
}

/**
 * Render a QR matrix as a terminal block so the operator can scan from the console.
 * @param matrix - encoded code.
 * @returns lines of text with an inverted quiet zone.
 */
function renderQr(matrix: QrMatrix): string {
  const dark = '██'
  const light = '  '
  const lines: string[] = []
  for (let row = 0; row < matrix.size; row++) {
    let line = ''
    for (let column = 0; column < matrix.size; column++) line += matrix.cells[row * matrix.size + column] === 1 ? dark : light
    lines.push(line)
  }
  const quiet = light.repeat(matrix.size + 4)
  return [quiet, ...lines.map(line => `${light}${line}${light}`), quiet].join('\n')
}

/** Report through the host logger, which every Host plane provides. */
function log(ctx: Context, level: 'info' | 'warn' | 'error', message: string): void {
  // The logger methods read their receiver, so they are called on `ctx.logger`.
  ctx.logger[level](`[wechat-ilink] ${message}`)
}

/**
 * Mount the channel. The plugin logs in on first start when no credentials are
 * stored, then keeps one long-poll loop alive until disposal.
 * @param ctx - plugin context carrying `agents`, the default model, and diagnostics.
 * @param config - validated state directory, gateway origin, allow-list, and loop bounds.
 */
export function apply(ctx: Context, config: Config): void {
  let state = loadState(config.stateDir)
  let disposed = false
  let controller: AbortController | undefined
  let loop: Promise<void> | undefined
  const bridge = new ConversationBridge(ctx, state.botId, {
    log: (level, message) => { log(ctx, level, message) },
    onSetup: (agentCtx) => {
      const prompt = agentCtx.get('systemPrompt')
      prompt?.section({ name: 'wechat-channel', order: 400, text: WECHAT_CHANNEL_GUIDANCE })
    },
  })

  /** Deliver one assistant turn's text as consecutive WeChat messages. */
  const deliver = async (client: IlinkClient, message: ProjectedMessage, text: string): Promise<void> => {
    for (const chunk of splitReply(text, config.replyChunkChars)) {
      await client.sendText(message.from, chunk, message.contextToken)
    }
  }

  /** Answer one inbound message, including the notice for a turn that produced no text. */
  const handle = async (client: IlinkClient, message: ProjectedMessage): Promise<void> => {
    if (config.allowUser !== '' && message.from !== config.allowUser) {
      log(ctx, 'warn', `ignoring a message from ${message.from}, which is not the allowed user`)
      return
    }
    if (!message.fromUser) return
    const outcome = await bridge.enqueue(message)
    switch (outcome.kind) {
      case 'reply':
        await deliver(client, message, outcome.text)
        return
      case 'empty':
        await deliver(client, message, emptyTurnNotice(outcome.reason))
        return
      case 'failed':
        log(ctx, 'warn', `turn for ${message.from} failed: ${outcome.error.message}`)
        return
    }
  }

  /** Poll the gateway forever, answering accepted messages; stop on expiry or repeated failure. */
  const poll = async (client: IlinkClient, signal: AbortSignal): Promise<void> => {
    let failures = 0
    while (!signal.aborted && !disposed) {
      try {
        const batch = await client.getUpdates(state.cursor)
        failures = 0
        // An unchanged cursor is the gateway reporting the same position again.
        const next = batch.cursor
        if (next !== undefined && next !== state.cursor) {
          state = { ...state, cursor: next }
          saveState(config.stateDir, state)
        }
        for (const message of batch.messages) {
          await handle(client, message)
        }
      } catch (error: unknown) {
        if (error instanceof IlinkStatusError && error.sessionExpired) {
          state = { ...state, botToken: '', cursor: '' }
          saveState(config.stateDir, state)
          log(ctx, 'error', 'the bot session expired; scan a new QR code to bind again')
          return
        }
        failures++
        log(ctx, 'warn', `poll failed (${failures}/${config.maxConsecutiveFailures}): ${error instanceof Error ? error.message : String(error)}`)
        if (failures >= config.maxConsecutiveFailures) {
          log(ctx, 'error', 'stopping the poll loop after repeated gateway failures')
          return
        }
        await new Promise(resolve => setTimeout(resolve, config.retryDelayMs))
      }
    }
  }

  /** Log in with a new QR code and start polling with the issued credentials. */
  const connect = async (signal: AbortSignal): Promise<void> => {
    const client = createIlinkClient({ baseUrl: state.baseUrl || config.baseUrl, token: state.botToken, signal })
    if (state.botToken === '') {
      const onProgress = (progress: LoginProgress): void => {
        if (progress.qrcodeUrl === '') return
        try {
          const matrix = qrMatrix(progress.qrcodeUrl)
          log(ctx, 'info', `scan to bind the WeChat bot (status ${progress.status}):\n${renderQr(matrix)}\n${progress.qrcodeUrl}`)
        } catch (error: unknown) {
          log(ctx, 'warn', `could not draw the login code (${error instanceof Error ? error.message : String(error)}); open ${progress.qrcodeUrl} instead`)
        }
      }
      const outcome = await runLogin({ client, signal, onProgress })
      if (outcome.kind !== 'confirmed') {
        log(ctx, 'warn', `login did not complete: ${outcome.kind}`)
        return
      }
      const confirmation: QrLoginConfirmation = outcome.confirmation
      state = {
        botToken: confirmation.botToken,
        botId: confirmation.botId,
        userId: confirmation.userId,
        baseUrl: confirmation.baseUrl,
        cursor: '',
      }
      saveState(config.stateDir, state)
      log(ctx, 'info', `bound bot ${state.botId} for user ${state.userId}`)
    }
    const pollClient = createIlinkClient({ baseUrl: state.baseUrl, token: state.botToken, signal })
    await poll(pollClient, signal)
  }

  ctx.effect(() => {
    disposed = false
    controller = new AbortController()
    loop = connect(controller.signal).catch((error: unknown) => {
      log(ctx, 'error', `channel stopped: ${error instanceof Error ? error.message : String(error)}`)
    })
    return async () => {
      disposed = true
      controller?.abort()
      try {
        await loop
      } finally {
        await bridge.dispose()
      }
    }
  }, 'wechat-ilink: channel')
}
