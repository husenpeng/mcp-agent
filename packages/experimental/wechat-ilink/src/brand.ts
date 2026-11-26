/** Opaque WeChat iLink identities shared by the client, the bridge, and Session message sources. */

import { brandString, type Branded } from '@tomato/branded'

/** One WeChat account that sends messages to the bound bot, as `…@im.wechat`. */
export type WechatUserId = Branded<'WechatUserId'>

/** The bound bot account that receives messages, as `…@im.bot`. */
export type WechatBotId = Branded<'WechatBotId'>

/** One inbound message identity reported by the gateway. */
export type WechatMessageId = Branded<'WechatMessageId'>

/**
 * Brand a WeChat user id.
 * @param value - non-empty user identity.
 * @returns the same string with its compile-time brand.
 */
export function WechatUserId(value: string): WechatUserId {
  return brandString<WechatUserId>(value)
}

/**
 * Brand a WeChat bot id.
 * @param value - non-empty bot identity.
 * @returns the same string with its compile-time brand.
 */
export function WechatBotId(value: string): WechatBotId {
  return brandString<WechatBotId>(value)
}

/**
 * Brand an inbound message identity.
 * @param value - non-empty message identity.
 * @returns the same string with its compile-time brand.
 */
export function WechatMessageId(value: string): WechatMessageId {
  return brandString<WechatMessageId>(value)
}
