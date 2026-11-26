/**
 * Reply shaping for one WeChat turn: split final assistant text into messages
 * the gateway accepts, and render the notice shown while an approval-gated bot
 * cannot be answered by the sender. Pure functions with no I/O.
 * @module @tomato/wechat-ilink/reply
 */

/** Longest text the iLink `sendmessage` accepts comfortably in one message. */
export const REPLY_CHUNK_CHARS = 1_500

/** Longest excerpt of the refused tool name reproduced in a rejection notice. */
const TOOL_NAME_EXCERPT = 120

/**
 * Split assistant text into reply messages at paragraph boundaries where possible.
 * @param text - final assistant text of one turn.
 * @param maxChars - upper bound per message, at least 1.
 * @returns the messages to send in order; empty when the text has no content.
 */
export function splitReply(text: string, maxChars: number = REPLY_CHUNK_CHARS): string[] {
  if (!Number.isInteger(maxChars) || maxChars < 1) throw new RangeError('maxChars must be a positive integer')
  const trimmed = text.trim()
  if (trimmed === '') return []
  const chunks: string[] = []
  let rest = trimmed
  while (rest.length > maxChars) {
    const window = rest.slice(0, maxChars)
    // Prefer the last paragraph break, then the last line break, then the last space.
    const paragraph = window.lastIndexOf('\n\n')
    const line = window.lastIndexOf('\n')
    const space = window.lastIndexOf(' ')
    const cut = paragraph > 0 ? paragraph : line > 0 ? line : space > 0 ? space : -1
    const end = cut > 0 ? cut : maxChars
    const piece = rest.slice(0, end).trimEnd()
    if (piece !== '') chunks.push(piece)
    rest = rest.slice(end).trimStart()
  }
  if (rest !== '') chunks.push(rest)
  return chunks
}

/**
 * Notice sent when a WeChat sender is not allowed to approve the operation a
 * turn is blocked on, so the operator can approve it in the app instead.
 * @param toolName - tool whose approval is pending.
 * @returns the reply text.
 */
export function approvalNotice(toolName: string): string {
  const excerpt = toolName.length > TOOL_NAME_EXCERPT ? `${toolName.slice(0, TOOL_NAME_EXCERPT)}…` : toolName
  return [
    '需要你在应用中确认一项操作后我才能继续。',
    '',
    `操作：${excerpt || '未知工具'}`,
    '',
    '请打开 Tomato 应用处理这次批准请求；本渠道的发送者无权批准。',
  ].join('\n')
}

/**
 * Notice sent when a turn ended without assistant text.
 * @param reason - turn end kind, when the Session recorded one.
 * @returns the reply text.
 */
export function emptyTurnNotice(reason: string | undefined): string {
  const suffix = reason === undefined ? '' : `（${reason}）`
  return `这一轮没有产生可发送的回复${suffix}。请在应用中查看执行结果。`
}
