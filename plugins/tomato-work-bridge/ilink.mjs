/**
 * WeChat iLink channel for the work bridge: the gateway client behind the QR
 * bind and the inbound consumer that answers a WeChat message.
 *
 * The gateway is send-last by contract: a bot only answers a message a person
 * sent first. This module runs in the host only; the client half talks to it
 * over `/api/workbridge/ilink*`.
 * @module tomato-work-bridge/ilink
 */

import { randomBytes } from 'node:crypto'

/** Gateway origin; a confirmation may report a different one, which then replaces this value. */
export const ILINK_DEFAULT_BASE_URL = 'https://ilinkai.weixin.qq.com'
/** Bot type the gateway serves for a personal-account bot. */
export const ILINK_DEFAULT_BOT_TYPE = '3'
/** Channel version sent with every framed request. */
export const ILINK_CHANNEL_VERSION = '1.0.0'
/** Gateway `errcode`/`ret` meaning the bound session expired and needs a new scan. */
export const ILINK_SESSION_EXPIRED_ERRCODE = -14
/** Longest text one reply message carries; longer answers continue in the next message. */
export const REPLY_CHUNK = 1500
/** Reply sent for an inbound message that carries no text the channel can answer. */
export const NO_TEXT_NOTICE = '目前只支持文字消息，图片、文件或语音请改发文字。'

/**
 * One iLink failure with the gateway facts an operator can act on.
 * @param message - what the operator can act on.
 * @param endpoint - gateway endpoint name.
 * @param httpStatus - HTTP status when the request was answered.
 * @returns the error instance.
 */
export class IlinkError extends Error {
  constructor(message, endpoint = '', httpStatus) {
    super(message)
    this.name = 'IlinkError'
    this.endpoint = endpoint
    this.httpStatus = httpStatus
  }
}

/**
 * The gateway refused the request or the bot session with a nonzero code.
 * @param endpoint - endpoint name.
 * @param ret - `ret` value when reported.
 * @param errcode - `errcode` value when reported.
 * @param errmsg - gateway message when reported.
 * @returns the error instance.
 */
export class IlinkStatusError extends IlinkError {
  constructor(endpoint, ret, errcode, errmsg) {
    super(`iLink ${endpoint} refused the request: ret=${ret ?? '-'} errcode=${errcode ?? '-'} ${errmsg ?? ''}`.trim(), endpoint)
    this.name = 'IlinkStatusError'
    this.ret = ret
    this.errcode = errcode
    this.errmsg = errmsg
  }

  /** Whether the bound session expired and a new scan is required. */
  get sessionExpired() {
    return this.errcode === ILINK_SESSION_EXPIRED_ERRCODE || this.ret === ILINK_SESSION_EXPIRED_ERRCODE
  }
}

/**
 * The `X-WECHAT-UIN` header value: a random uint32 in decimal, base64 encoded.
 * @returns the header value; fresh for every request.
 */
export function wechatUin() {
  return Buffer.from(String(randomBytes(4).readUInt32BE(0)), 'utf8').toString('base64')
}

/**
 * Headers for one framed JSON call.
 * @param body - the serialized body, for the length header.
 * @param token - bot token; omitted before a login completes.
 * @returns headers to send.
 */
export function ilinkHeaders(body, token = '') {
  const headers = {
    'Content-Type': 'application/json',
    'Content-Length': String(Buffer.byteLength(body, 'utf8')),
    AuthorizationType: 'ilink_bot_token',
    'X-WECHAT-UIN': wechatUin(),
  }
  if (token.trim() !== '') headers.Authorization = `Bearer ${token.trim()}`
  return headers
}

/** Deadline for one request; the long poll gets its own wider window. */
const REQUEST_TIMEOUT_MS = 20_000
const QR_STATUS_TIMEOUT_MS = 8_000
const UPDATES_TIMEOUT_MS = 40_000

/** Read an object body, failing loud on a non-JSON or non-object answer. */
async function readObject(response, endpoint) {
  const text = await response.text()
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    // JSON.parse is the only statement in the try; a non-JSON body is the failure reported here.
    throw new IlinkError(`iLink ${endpoint} returned a non-JSON body`, endpoint, response.status)
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new IlinkError(`iLink ${endpoint} returned a non-object body`, endpoint, response.status)
  }
  return parsed
}

/** Throw when the gateway reported a nonzero status. */
function assertStatus(record, endpoint) {
  const ret = typeof record.ret === 'number' ? record.ret : undefined
  const errcode = typeof record.errcode === 'number' ? record.errcode : undefined
  if ((ret !== undefined && ret !== 0) || (errcode !== undefined && errcode !== 0)) {
    throw new IlinkStatusError(endpoint, ret, errcode, typeof record.errmsg === 'string' ? record.errmsg : undefined)
  }
}

/** Whether a fetch rejection is this call's own deadline rather than a transport failure. */
function isTimeout(error) {
  return error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
}

/**
 * Create a gateway client for one origin and bot token.
 * @param baseUrl - gateway origin.
 * @param token - bot token; empty until a login confirms.
 * @param fetchImpl - gateway transport; defaults to the global fetch.
 * @returns the client; every call rejects with {@link IlinkError} or a subclass.
 */
export function createIlinkClient(baseUrl, token = '', fetchImpl = (...args) => fetch(...args)) {
  const joined = path => `${baseUrl.replace(/\/+$/u, '')}/${path.replace(/^\/+/u, '')}`
  const get = async (endpoint, query, headers, timeoutMs) => {
    try {
      return await fetchImpl(joined(`ilink/bot/${endpoint}?${query}`), { headers, signal: AbortSignal.timeout(timeoutMs) })
    } catch (error) {
      // A timed-out request is reported as a gateway failure the caller classifies.
      if (isTimeout(error)) throw new IlinkError(`iLink ${endpoint} timed out after ${String(timeoutMs)}ms`, endpoint)
      throw error
    }
  }
  const readFailure = async (response, endpoint) => {
    throw new IlinkError(`iLink ${endpoint} answered HTTP ${String(response.status)}: ${(await response.text()).slice(0, 300)}`.trim(), endpoint, response.status)
  }
  return {
    async startLogin() {
      const endpoint = 'get_bot_qrcode'
      const response = await get(endpoint, `bot_type=${encodeURIComponent(ILINK_DEFAULT_BOT_TYPE)}`, {}, REQUEST_TIMEOUT_MS)
      if (!response.ok) await readFailure(response, endpoint)
      const record = await readObject(response, endpoint)
      const qrcode = record.qrcode
      if (typeof qrcode !== 'string' || qrcode === '') throw new IlinkError(`iLink ${endpoint} returned no qrcode`, endpoint, response.status)
      return { qrcode, qrcodeUrl: typeof record.qrcode_img_content === 'string' ? record.qrcode_img_content : '' }
    },
    async pollLogin(qrcode) {
      const endpoint = 'get_qrcode_status'
      let response
      try {
        response = await get(endpoint, `qrcode=${encodeURIComponent(qrcode)}`, { 'iLink-App-ClientVersion': '1' }, QR_STATUS_TIMEOUT_MS)
      } catch (error) {
        // A closed poll window is the gateway's ordinary "nothing yet" answer.
        if (error instanceof IlinkError) return { status: 'wait' }
        throw error
      }
      if (!response.ok) await readFailure(response, endpoint)
      const record = await readObject(response, endpoint)
      const status = record.status
      if (status !== 'wait' && status !== 'scaned' && status !== 'confirmed' && status !== 'expired') {
        throw new IlinkError(`iLink ${endpoint} reported status ${String(status)}`, endpoint, response.status)
      }
      if (status !== 'confirmed') return { status }
      const botToken = record.bot_token
      const botId = record.ilink_bot_id
      if (typeof botToken !== 'string' || botToken === '') throw new IlinkError(`iLink ${endpoint} confirmed without a bot_token`, endpoint, response.status)
      if (typeof botId !== 'string' || botId === '') throw new IlinkError(`iLink ${endpoint} confirmed without an ilink_bot_id`, endpoint, response.status)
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
    async getUpdates(cursor, signal) {
      const endpoint = 'getupdates'
      const body = JSON.stringify({ get_updates_buf: cursor, base_info: { channel_version: ILINK_CHANNEL_VERSION } })
      let response
      try {
        response = await fetchImpl(joined('ilink/bot/getupdates'), {
          method: 'POST', headers: ilinkHeaders(body, token), body, signal: AbortSignal.any([signal, AbortSignal.timeout(UPDATES_TIMEOUT_MS)]),
        })
      } catch (error) {
        // An idle window ends without messages; the cursor stays as it was.
        if (!signal.aborted && isTimeout(error)) return { messages: [], cursor: undefined }
        throw error
      }
      if (!response.ok) await readFailure(response, endpoint)
      const record = await readObject(response, endpoint)
      assertStatus(record, endpoint)
      // The gateway names the inbound array `msgs`; older notes called it
      // `msg_list`. Accept both so a framing rename cannot silently empty the window.
      const raw = Array.isArray(record.msgs) ? record.msgs : record.msg_list
      const messages = Array.isArray(raw) ? raw.filter(entry => entry !== null && typeof entry === 'object' && !Array.isArray(entry)) : []
      return { messages, cursor: typeof record.get_updates_buf === 'string' ? record.get_updates_buf : undefined }
    },
    async sendText(to, text, contextToken) {
      const endpoint = 'sendmessage'
      const body = JSON.stringify({
        msg: {
          from_user_id: '',
          to_user_id: to,
          client_id: `tomato-work-bridge-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`,
          message_type: 2,
          message_state: 2,
          context_token: contextToken,
          item_list: [{ type: 1, text_item: { text } }],
        },
        base_info: { channel_version: ILINK_CHANNEL_VERSION },
      })
      let response
      try {
        response = await fetchImpl(joined(`ilink/bot/${endpoint}`), { method: 'POST', headers: ilinkHeaders(body, token), body, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
      } catch (error) {
        if (isTimeout(error)) throw new IlinkError(`iLink ${endpoint} timed out after ${String(REQUEST_TIMEOUT_MS)}ms`, endpoint)
        throw error
      }
      if (!response.ok) await readFailure(response, endpoint)
      assertStatus(await readObject(response, endpoint), endpoint)
    },
  }
}

/**
 * Extract the text a reply can answer from one `msg_list` entry.
 * @param record - one `msg_list` entry.
 * @returns the joined text items and the conversation's context token, or undefined for a message without text.
 */
export function inboundText(record) {
  const items = Array.isArray(record.item_list) ? record.item_list : []
  const parts = []
  for (const entry of items) {
    if (entry === null || typeof entry !== 'object') continue
    const textItem = entry.text_item
    if (textItem === null || typeof textItem !== 'object') continue
    const text = textItem.text
    if (typeof text === 'string' && text.trim() !== '') parts.push(text.trim())
  }
  if (parts.length === 0) return undefined
  return { text: parts.join('\n'), contextToken: typeof record.context_token === 'string' ? record.context_token : '' }
}

/**
 * Split one answer into messages the gateway accepts one at a time.
 * @param text - the model's answer.
 * @returns at most {@link REPLY_CHUNK} characters per part, split at paragraph, line, or space breaks.
 */
export function splitReply(text) {
  const parts = []
  let rest = text.trim()
  while (rest.length > REPLY_CHUNK) {
    const window = rest.slice(0, REPLY_CHUNK)
    const cut = Math.max(window.lastIndexOf('\n\n'), window.lastIndexOf('\n'), window.lastIndexOf(' '))
    const at = cut > REPLY_CHUNK / 2 ? cut : REPLY_CHUNK
    parts.push(rest.slice(0, at).trim())
    rest = rest.slice(at).trim()
  }
  if (rest !== '') parts.push(rest)
  return parts
}