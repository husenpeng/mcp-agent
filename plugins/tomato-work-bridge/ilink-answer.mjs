/**
 * Sender-aware answer path for the WeChat iLink channel: builds a bounded
 * multi-turn context from the durable exchange history so follow-up questions
 * remember earlier turns, then calls the configured OpenAI-compatible endpoint.
 *
 * Lives in a dependency module so context/tool changes hot-reload without
 * re-running the plugin entry. The entry's answer callback delegates here.
 * @module tomato-work-bridge/ilink-answer
 */

import { chatReply } from './ilink-channel.mjs'

/** Prior exchanges kept per sender; each contributes one user + one assistant message. */
const CONTEXT_TURNS = 6
/** Longest single historical message carried into context, to bound tokens. */
const CONTEXT_MESSAGE_CHARS = 600

/**
 * Build the prior-messages array for one sender from the exchange history.
 * Only answered text exchanges contribute; failures and non-text are skipped.
 * @param history - recent exchanges, newest last (the channel's history()).
 * @param sender - the inbound sender id.
 * @returns OpenAI-style prior messages, oldest first.
 */
export function contextMessages(history, sender) {
  const relevant = history.filter(e =>
    e.sender === sender && e.outcome === 'answered' && e.kind === 'text'
    && typeof e.text === 'string' && e.text.trim() !== ''
    && typeof e.reply === 'string' && e.reply.trim() !== '')
  const turns = relevant.slice(-CONTEXT_TURNS)
  const messages = []
  for (const e of turns) {
    messages.push({ role: 'user', content: e.text.slice(0, CONTEXT_MESSAGE_CHARS) })
    messages.push({ role: 'assistant', content: e.reply.slice(0, CONTEXT_MESSAGE_CHARS) })
  }
  return messages
}

/**
 * Answer one inbound text with sender context and the live config.
 * @param options - endpoint/credentials/model plus the persona and history accessor.
 * @param options.baseUrl - endpoint origin with version path.
 * @param options.apiKey - bearer credential; empty sends none.
 * @param options.model - model id.
 * @param options.system - persona/background prepended to the current message.
 * @param options.history - returns recent exchanges, newest last.
 * @param text - the inbound WeChat text.
 * @param meta - sender identity for context selection.
 * @returns the answer text.
 */
export async function answerWithContext(options, text, meta = {}) {
  const prior = meta.sender === undefined ? [] : contextMessages(options.history(), meta.sender)
  // A group persona (meta.system) overrides the global persona for that reply.
  const system = typeof meta.system === 'string' && meta.system.trim() !== '' ? meta.system : options.system
  const prompt = system ? `背景资料：${system}\n\n消息：${text}` : text
  return chatReply({ baseUrl: options.baseUrl, apiKey: options.apiKey, model: options.model }, prompt, prior)
}