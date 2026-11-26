/**
 * WeChat iLink (ClawBot) bot protocol: plain HTTP/JSON against the gateway that
 * serves `ilinkai.weixin.qq.com`. The module owns request framing, header
 * construction, response narrowing, and the wire-to-message projection; it
 * keeps no state and performs no retry.
 *
 * Every authenticated call carries `Authorization: Bearer <bot token>`,
 * `AuthorizationType: ilink_bot_token`, and a fresh `X-WECHAT-UIN`. A reply is
 * only accepted for the conversation that supplied its `context_token`, so the
 * bridge echoes the inbound token back with its answer.
 * @module @tomato/wechat-ilink/protocol
 */

import { createHash, randomBytes } from 'node:crypto'
import { WechatMessageId, WechatUserId } from './brand.ts'

/** Default gateway origin. */
export const ILINK_DEFAULT_BASE_URL = 'https://ilinkai.weixin.qq.com'

/** Bot kind the gateway issues QR logins for. */
export const ILINK_DEFAULT_BOT_TYPE = '3'

/** Channel version declared in `base_info` and the client-version header. */
export const ILINK_CHANNEL_VERSION = '1.0.0'

/** Gateway status meaning the bot token session expired; the operator must scan again. */
export const ILINK_SESSION_EXPIRED_ERRCODE = -14

/** Bound on one request that does not long-poll. */
const API_TIMEOUT_MS = 15_000

/** QR status long-poll: the gateway holds the request open for most of this window. */
const QR_STATUS_TIMEOUT_MS = 30_000

/** Message long-poll: the gateway suggests its own window in `longpolling_timeout_ms`. */
const UPDATES_TIMEOUT_MS = 30_000

/** One QR login handle returned by `get_bot_qrcode`. */
export interface QrcodeStart {
  /** Opaque handle polled by {@link pollQrcodeStatus}. */
  readonly qrcode: string
  /** URL of the liteapp page that renders the scannable code. */
  readonly qrcodeUrl: string
}

/** Scan progress reported by `get_qrcode_status`. */
export type QrLoginStatus = 'wait' | 'scaned' | 'confirmed' | 'expired'

/** Credentials issued once the bound account confirms the scan. */
export interface QrLoginConfirmation {
  readonly botToken: string
  readonly botId: string
  readonly userId: string
  /** Gateway origin the bot token is valid for; not always the default origin. */
  readonly baseUrl: string
}

/** One poll result: a new status, or the credentials that end the login. */
export interface QrPollOutcome {
  readonly status: QrLoginStatus
  readonly confirmed?: QrLoginConfirmation
}

/** Inbound item kinds the gateway numbers. */
const ITEM_KIND: Readonly<Record<number, ProjectedItem['kind']>> = {
  1: 'text',
  2: 'image',
  3: 'voice',
  4: 'file',
  5: 'video',
}

/** One attached item in an inbound message. */
export interface ProjectedItem {
  readonly kind: 'text' | 'image' | 'voice' | 'file' | 'video' | 'other'
  /** Item type number as reported. */
  readonly type: number
  /** Text body, or the gateway's speech transcript for a voice item. */
  readonly text?: string | undefined
  /** Original file name for a file item. */
  readonly fileName?: string | undefined
  /** Declared file size in bytes for a file item. */
  readonly fileSize?: string | undefined
  /** URL for an image item. */
  readonly url?: string | undefined
}

/** One inbound message projected to the fields the bridge reads. */
export interface ProjectedMessage {
  /** Stable identity, echoed in the Session message source. */
  readonly id: WechatMessageId
  /** Sender. */
  readonly from: WechatUserId
  /** Bound bot the message addressed. */
  readonly to: string
  /** Conversation token a reply must echo to reach this conversation. */
  readonly contextToken: string
  /** Whether the gateway marks the message as user-authored rather than bot-authored. */
  readonly fromUser: boolean
  /** Gateway receive time, in epoch milliseconds. */
  readonly timeMs: number | undefined
  readonly items: readonly ProjectedItem[]
}

/** One `getupdates` batch. */
export interface UpdatesBatch {
  readonly messages: readonly ProjectedMessage[]
  /** Opaque cursor to send with the next poll; an absent value keeps the previous one. */
  readonly cursor: string | undefined
}

/** Non-2xx HTTP answer from the gateway. */
export class IlinkHttpError extends Error {
  /**
   * @param status - HTTP status code.
   * @param endpoint - endpoint name, without the token.
   * @param detail - bounded response text.
   */
  constructor(readonly status: number, readonly endpoint: string, detail: string) {
    super(`iLink ${endpoint} answered HTTP ${status}: ${detail}`)
    this.name = 'IlinkHttpError'
  }
}

/** The gateway refused the request or the bot token session with a nonzero status. */
export class IlinkStatusError extends Error {
  /**
   * @param endpoint - endpoint name.
   * @param ret - `ret` value when reported.
   * @param errcode - `errcode` value when reported.
   * @param errmsg - gateway message when reported.
   */
  constructor(
    readonly endpoint: string,
    readonly ret: number | undefined,
    readonly errcode: number | undefined,
    readonly errmsg: string | undefined,
  ) {
    super(`iLink ${endpoint} refused the request: ret=${ret ?? '-'} errcode=${errcode ?? '-'} ${errmsg ?? ''}`.trim())
    this.name = 'IlinkStatusError'
  }

  /** Whether the failure means the bound session expired and a new scan is required. */
  get sessionExpired(): boolean {
    return this.errcode === ILINK_SESSION_EXPIRED_ERRCODE || this.ret === ILINK_SESSION_EXPIRED_ERRCODE
  }
}

/** A gateway answer that does not satisfy the documented response fields. */
export class IlinkResponseError extends Error {
  /**
   * @param endpoint - endpoint name.
   * @param reason - which field failed its check.
   */
  constructor(readonly endpoint: string, reason: string) {
    super(`iLink ${endpoint} returned an unusable response: ${reason}`)
    this.name = 'IlinkResponseError'
  }
}

/** One authenticated client bound to a gateway origin and bot token. */
export interface IlinkClient {
  readonly baseUrl: string
  /** Start a QR login. */
  startLogin(): Promise<QrcodeStart>
  /** Poll one QR login until it reports progress or the poll window closes. */
  pollLogin(qrcode: string): Promise<QrPollOutcome>
  /** Long-poll inbound messages from `cursor`, or from the gateway head when it is empty. */
  getUpdates(cursor: string, timeoutMs?: number): Promise<UpdatesBatch>
  /** Send one text reply into the conversation named by `contextToken`. */
  sendText(to: string, text: string, contextToken: string): Promise<void>
}

/** Join a URL with a path, tolerating a base with or without a trailing slash. */
function joinUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/u, '')}/${path.replace(/^\/+/u, '')}`
}

/**
 * Build the X-WECHAT-UIN value the gateway expects.
 * @returns a fresh random uint32, decimal-encoded then base64 encoded.
 */
export function randomWechatUin(): string {
  return Buffer.from(String(randomBytes(4).readUInt32BE(0)), 'utf8').toString('base64')
}

/**
 * Build the headers for one JSON request.
 * @param body - exact serialized body, for the length header.
 * @param token - bot token; omitted before a login completes.
 * @returns the request headers.
 */
export function buildHeaders(body: string, token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Content-Length': String(Buffer.byteLength(body, 'utf8')),
    AuthorizationType: 'ilink_bot_token',
    'X-WECHAT-UIN': randomWechatUin(),
  }
  const trimmed = token?.trim() ?? ''
  if (trimmed !== '') headers.Authorization = `Bearer ${trimmed}`
  return headers
}

/** Fetch with a client-side deadline; a deadline is reported as an abort so callers can classify it. */
async function fetchWithDeadline(url: string, init: RequestInit, timeoutMs: number, signal?: AbortSignal): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => { controller.abort() }, timeoutMs)
  const onAbort = (): void => { controller.abort() }
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

/** Whether a thrown value is this call's deadline rather than the caller's cancellation. */
function isDeadlineAbort(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

/** Read a bounded response body for diagnostics. */
async function describeFailure(response: Response, endpoint: string): Promise<IlinkHttpError> {
  let detail = ''
  try {
    detail = (await response.text()).slice(0, 300)
  } catch {
    // The response body carries no diagnostics the operator can act on.
  }
  return new IlinkHttpError(response.status, endpoint, detail)
}

/** Parse one response body as a JSON object. */
async function readObject(response: Response, endpoint: string): Promise<Record<string, unknown>> {
  const text = await response.text()
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    // JSON.parse is the only statement in the try; a non-JSON body is the failure reported here.
    throw new IlinkResponseError(endpoint, 'body is not JSON')
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new IlinkResponseError(endpoint, 'body is not a JSON object')
  }
  return parsed as Record<string, unknown>
}

/** Read an optional numeric status field. */
function numericField(record: Record<string, unknown>, field: string, endpoint: string): number | undefined {
  const value = record[field]
  if (value === undefined) return undefined
  if (typeof value !== 'number') throw new IlinkResponseError(endpoint, `${field} is not a number`)
  return value
}

/** Throw when the gateway reported a nonzero status. */
function assertStatus(record: Record<string, unknown>, endpoint: string): void {
  const ret = numericField(record, 'ret', endpoint)
  const errcode = numericField(record, 'errcode', endpoint)
  if ((ret !== undefined && ret !== 0) || (errcode !== undefined && errcode !== 0)) {
    const errmsg = typeof record.errmsg === 'string' ? record.errmsg : undefined
    throw new IlinkStatusError(endpoint, ret, errcode, errmsg)
  }
}

/** Narrow one item list without assuming every field is present. */
function projectItems(raw: unknown, endpoint: string): ProjectedItem[] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) throw new IlinkResponseError(endpoint, 'item_list is not an array')
  return raw.map((entry): ProjectedItem => {
    if (entry === null || typeof entry !== 'object') throw new IlinkResponseError(endpoint, 'item is not an object')
    const item = entry as Record<string, unknown>
    const type = typeof item.type === 'number' ? item.type : 0
    const kind = ITEM_KIND[type] ?? 'other'
    const textOf = (field: string): string | undefined => {
      const value = item[field]
      if (value === null || typeof value !== 'object') return undefined
      const text = (value as Record<string, unknown>).text
      return typeof text === 'string' ? text : undefined
    }
    switch (kind) {
      case 'text':
        return { kind, type, text: textOf('text_item') ?? '' }
      case 'voice':
        return { kind, type, text: textOf('voice_item') }
      case 'image': {
        const image = item.image_item
        const url = image !== null && typeof image === 'object' ? (image as Record<string, unknown>).url : undefined
        return { kind, type, url: typeof url === 'string' ? url : '' }
      }
      case 'file': {
        const file = item.file_item
        const record = file !== null && typeof file === 'object' ? (file as Record<string, unknown>) : {}
        return {
          kind,
          type,
          fileName: typeof record.file_name === 'string' ? record.file_name : '',
          fileSize: typeof record.len === 'string' ? record.len : undefined,
        }
      }
      case 'video':
        return { kind, type }
      default:
        return { kind, type }
    }
  })
}

/** Project one wire message; malformed entries fail loudly instead of being skipped. */
function projectMessage(raw: unknown, endpoint: string): ProjectedMessage {
  if (raw === null || typeof raw !== 'object') throw new IlinkResponseError(endpoint, 'message is not an object')
  const record = raw as Record<string, unknown>
  const identity = record.message_id ?? record.seq ?? record.client_id
  if (typeof identity !== 'string' && typeof identity !== 'number') {
    throw new IlinkResponseError(endpoint, 'message has no identity')
  }
  const from = record.from_user_id
  if (typeof from !== 'string' || from === '') throw new IlinkResponseError(endpoint, 'message has no sender')
  const timeMs = typeof record.create_time_ms === 'number' ? record.create_time_ms : undefined
  return {
    id: WechatMessageId(String(identity)),
    from: WechatUserId(from),
    to: typeof record.to_user_id === 'string' ? record.to_user_id : '',
    contextToken: typeof record.context_token === 'string' ? record.context_token : '',
    fromUser: record.message_type !== 2,
    timeMs,
    items: projectItems(record.item_list, endpoint),
  }
}

/**
 * Map a batch from the gateway onto the bridge's message list.
 * @param record - parsed `getupdates` body.
 * @returns the projected messages and the next cursor.
 */
export function projectUpdates(record: Record<string, unknown>): UpdatesBatch {
  const endpoint = 'getupdates'
  const raw = record.msgs
  if (raw !== undefined && !Array.isArray(raw)) throw new IlinkResponseError(endpoint, 'msgs is not an array')
  const cursor = record.get_updates_buf
  if (cursor !== undefined && typeof cursor !== 'string') throw new IlinkResponseError(endpoint, 'get_updates_buf is not a string')
  return {
    messages: (raw ?? []).map(entry => projectMessage(entry, endpoint)),
    cursor: cursor === '' ? undefined : cursor,
  }
}

/**
 * Derive the Session identity of one WeChat conversation, so a restart resumes the same Session.
 * @param botId - bound bot identity.
 * @param userId - WeChat user identity.
 * @returns the stable session id shared by every message of that pair.
 */
export function conversationSessionId(botId: string, userId: string): string {
  return `wx-${createHash('sha1').update(`${botId}\u0000${userId}`).digest('hex').slice(0, 24)}`
}

/**
 * Read the plain text of one message.
 * @param message - projected inbound message.
 * @returns the text items and voice transcripts joined by spaces.
 */
export function messageText(message: ProjectedMessage): string {
  return message.items
    .filter(item => item.kind === 'text' || item.kind === 'voice')
    .map(item => item.text ?? '')
    .filter(text => text !== '')
    .join(' ')
}

/**
 * Create a client for one gateway origin and bot token.
 * @param options - gateway origin, bot token, request timeout overrides, and an optional caller signal.
 * @returns the client; every call rejects with {@link IlinkHttpError} or an iLink error subclass.
 */
export function createIlinkClient(options: {
  readonly baseUrl: string
  readonly token: string
  readonly signal?: AbortSignal
  readonly requestTimeoutMs?: number
  readonly updatesTimeoutMs?: number
}): IlinkClient {
  const { baseUrl, token, signal } = options
  const requestTimeoutMs = options.requestTimeoutMs ?? API_TIMEOUT_MS
  const updatesTimeoutMs = options.updatesTimeoutMs ?? UPDATES_TIMEOUT_MS

  const post = async (endpoint: string, body: string): Promise<Record<string, unknown>> => {
    const response = await fetchWithDeadline(
      joinUrl(baseUrl, `ilink/bot/${endpoint}`),
      { method: 'POST', headers: buildHeaders(body, token), body },
      requestTimeoutMs,
      signal,
    )
    if (!response.ok) throw await describeFailure(response, endpoint)
    return await readObject(response, endpoint)
  }

  return {
    baseUrl,
    async startLogin(): Promise<QrcodeStart> {
      const endpoint = 'get_bot_qrcode'
      const response = await fetchWithDeadline(
        joinUrl(baseUrl, `ilink/bot/get_bot_qrcode?bot_type=${encodeURIComponent(ILINK_DEFAULT_BOT_TYPE)}`),
        { method: 'GET' },
        requestTimeoutMs,
        signal,
      )
      if (!response.ok) throw await describeFailure(response, endpoint)
      const record = await readObject(response, endpoint)
      const qrcode = record.qrcode
      if (typeof qrcode !== 'string' || qrcode === '') throw new IlinkResponseError(endpoint, 'qrcode is missing')
      return {
        qrcode,
        qrcodeUrl: typeof record.qrcode_img_content === 'string' ? record.qrcode_img_content : '',
      }
    },
    async pollLogin(qrcode: string): Promise<QrPollOutcome> {
      const endpoint = 'get_qrcode_status'
      let response: Response
      try {
        response = await fetchWithDeadline(
          joinUrl(baseUrl, `ilink/bot/get_qrcode_status?qrcode=${encodeURIComponent(qrcode)}`),
          { method: 'GET', headers: { 'iLink-App-ClientVersion': '1' } },
          QR_STATUS_TIMEOUT_MS,
          signal,
        )
      } catch (error: unknown) {
        // A closed poll window is the gateway's normal "still waiting" answer.
        if (isDeadlineAbort(error)) return { status: 'wait' }
        throw error
      }
      if (!response.ok) throw await describeFailure(response, endpoint)
      const record = await readObject(response, endpoint)
      const status = record.status
      if (status !== 'wait' && status !== 'scaned' && status !== 'confirmed' && status !== 'expired') {
        throw new IlinkResponseError(endpoint, `status ${String(status)} is unknown`)
      }
      if (status !== 'confirmed') return { status }
      const botToken = record.bot_token
      const botId = record.ilink_bot_id
      if (typeof botToken !== 'string' || botToken === '') throw new IlinkResponseError(endpoint, 'bot_token is missing')
      if (typeof botId !== 'string' || botId === '') throw new IlinkResponseError(endpoint, 'ilink_bot_id is missing')
      return {
        status,
        confirmed: {
          botToken,
          botId,
          userId: typeof record.ilink_user_id === 'string' ? record.ilink_user_id : '',
          baseUrl: typeof record.baseurl === 'string' && record.baseurl !== '' ? record.baseurl : baseUrl,
        },
      }
    },
    async getUpdates(cursor: string, timeoutMs = updatesTimeoutMs): Promise<UpdatesBatch> {
      const endpoint = 'getupdates'
      const body = JSON.stringify({
        get_updates_buf: cursor,
        base_info: { channel_version: ILINK_CHANNEL_VERSION },
      })
      let response: Response
      try {
        response = await fetchWithDeadline(
          joinUrl(baseUrl, 'ilink/bot/getupdates'),
          { method: 'POST', headers: buildHeaders(body, token), body },
          timeoutMs,
          signal,
        )
      } catch (error: unknown) {
        // An idle long-poll window ends without messages; the cursor stays as it was.
        if (isDeadlineAbort(error) && !signal?.aborted) return { messages: [], cursor: undefined }
        throw error
      }
      if (!response.ok) throw await describeFailure(response, endpoint)
      const record = await readObject(response, endpoint)
      assertStatus(record, endpoint)
      return projectUpdates(record)
    },
    async sendText(to: string, text: string, contextToken: string): Promise<void> {
      const endpoint = 'sendmessage'
      const body = JSON.stringify({
        msg: {
          from_user_id: '',
          to_user_id: to,
          client_id: `tomato-wechat-ilink-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`,
          message_type: 2,
          message_state: 2,
          context_token: contextToken,
          item_list: [{ type: 1, text_item: { text } }],
        },
        base_info: { channel_version: ILINK_CHANNEL_VERSION },
      })
      assertStatus(await post(endpoint, body), endpoint)
    },
  }
}
