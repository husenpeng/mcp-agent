/**
 * Group-chat policy for the WeChat iLink channel (phase C): decides whether a
 * group message deserves a reply, strips the @-mention trigger, and resolves a
 * per-group persona. Lives in a dependency module so policy changes hot-reload.
 *
 * The gateway delivers group messages with a non-empty `group_id`; the bot is
 * mentioned via `item_list[].at_bot_username_list` or an `@<botname>` text
 * prefix. Policy is stored in `ilink.json` under `groups`:
 *   { "<group_id>": { "enabled": true, "trigger": "mention"|"prefix"|"all",
 *                     "prefix": "/ai", "system": "…" } }
 * A group absent from the table uses the default policy (mention-only, off
 * unless explicitly enabled), so joining a group never spam-answers by default.
 * @module tomato-work-bridge/ilink-groups
 */

/** Default policy for an unconfigured group: silent until enabled. */
const DEFAULT_GROUP = { enabled: false, trigger: 'mention', prefix: '/ai', system: '' }

/**
 * Read the group policy table from the live config object.
 * @param config - the parsed ilink.json.
 * @returns the groups record, never undefined.
 */
export function groupTable(config) {
  const g = config?.groups
  return g !== null && typeof g === 'object' && !Array.isArray(g) ? g : {}
}

/**
 * Resolve one group's effective policy.
 * @param config - the parsed ilink.json.
 * @param groupId - the inbound group id.
 * @returns the merged policy.
 */
export function groupPolicy(config, groupId) {
  const entry = groupTable(config)[groupId]
  if (entry === null || typeof entry !== 'object') return { ...DEFAULT_GROUP }
  return {
    enabled: entry.enabled === true,
    trigger: ['mention', 'prefix', 'all'].includes(entry.trigger) ? entry.trigger : 'mention',
    prefix: typeof entry.prefix === 'string' && entry.prefix.trim() !== '' ? entry.prefix.trim() : '/ai',
    system: typeof entry.system === 'string' ? entry.system : '',
  }
}

/**
 * Whether the inbound message mentions the bot. Checks the structured
 * at_bot_username_list first, then an @-prefix in the text as fallback.
 * @param message - one inbound msgs entry.
 * @param text - the joined inbound text.
 * @param botId - the bound bot id (may appear as @botname).
 * @returns true when the bot is addressed.
 */
export function mentionsBot(message, text, botId) {
  const items = Array.isArray(message.item_list) ? message.item_list : []
  for (const item of items) {
    const ats = Array.isArray(item?.at_bot_username_list) ? item.at_bot_username_list : []
    if (ats.length > 0) return true
  }
  // Text fallback: leading @anything counts as a mention in WeChat group UX.
  return /^@\S+/u.test(text.trim())
}

/**
 * Decide whether to answer one group message and produce the cleaned prompt.
 * @param options - policy inputs.
 * @param options.config - the parsed ilink.json.
 * @param options.message - one inbound msgs entry with group_id.
 * @param options.text - the joined inbound text.
 * @param options.botId - the bound bot id.
 * @returns `{ respond: false }` to stay silent, or `{ respond: true, prompt, system }`.
 */
export function decideGroupReply({ config, message, text, botId }) {
  const groupId = typeof message.group_id === 'string' ? message.group_id : ''
  if (groupId === '') return { respond: true, prompt: text, system: '' } // direct chat: caller handles
  const policy = groupPolicy(config, groupId)
  if (!policy.enabled) return { respond: false }
  const trimmed = text.trim()
  if (policy.trigger === 'all') return { respond: true, prompt: trimmed, system: policy.system }
  if (policy.trigger === 'prefix') {
    if (!trimmed.startsWith(policy.prefix)) return { respond: false }
    return { respond: true, prompt: trimmed.slice(policy.prefix.length).trim(), system: policy.system }
  }
  // mention trigger
  if (!mentionsBot(message, trimmed, botId)) return { respond: false }
  const cleaned = trimmed.replace(/^@\S+\s*/u, '').trim()
  return { respond: true, prompt: cleaned || trimmed, system: policy.system }
}

/**
 * Owner command helpers for /群 configuration.
 * @param args - raw argument string after the verb.
 * @param config - the parsed ilink.json (mutated copy returned).
 * @returns reply text, or undefined when not a recognized subcommand.
 */
export function groupCommand(args, config) {
  const parts = args.split(/\s+/u).filter(Boolean)
  const sub = parts[0]
  const groups = { ...groupTable(config) }
  if (sub === '列表' || sub === 'list') {
    const ids = Object.keys(groups)
    if (ids.length === 0) return '暂无群配置。在群里 @bot 发一条消息后，用 /群 开启 <group_id> 启用。'
    return ids.map(id => {
      const p = groupPolicy(config, id)
      return `${id}: ${p.enabled ? '开' : '关'} · ${p.trigger}${p.trigger === 'prefix' ? `(${p.prefix})` : ''}${p.system ? ' · 有人设' : ''}`
    }).join('\n')
  }
  const id = parts[1]
  if (!id) return '用法：/群 开启|关闭|人设|触发 <group_id> [值]\n/群 列表 查看已配置群'
  const entry = { ...DEFAULT_GROUP, ...(groups[id] || {}) }
  switch (sub) {
    case '开启': case 'on': entry.enabled = true; break
    case '关闭': case 'off': entry.enabled = false; break
    case '人设': case 'system': entry.system = parts.slice(2).join(' '); break
    case '触发': case 'trigger': {
      const mode = parts[2]
      if (!['mention', 'prefix', 'all'].includes(mode)) return '触发模式：mention / prefix / all'
      entry.trigger = mode
      if (mode === 'prefix' && parts[3]) entry.prefix = parts[3]
      break
    }
    default: return undefined
  }
  groups[id] = entry
  config.groups = groups
  return `群 ${id} 已更新：${entry.enabled ? '开' : '关'} · ${entry.trigger}`
}