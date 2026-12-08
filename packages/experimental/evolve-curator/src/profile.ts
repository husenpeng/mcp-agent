/**
 * The user profile file: one Markdown document under the tomato home that
 * states what every Session should know about the person — communication
 * style, working pattern, technical preferences, and the red lines it only
 * cites from their owning rules. A consolidation rewrites the whole file
 * from the Session summaries of the window plus the previous text, so the
 * file stays short; a reply over the byte limit is rejected rather than
 * truncated, because a cut paragraph states something the person never said.
 * @module @tomato/evolve-curator/profile
 */

/** File name under the tomato home. */
export const PROFILE_FILE = 'user-profile.md'

/** Hard byte limit of the profile; injected into every system prompt. */
export const MAX_PROFILE_BYTES = 2048

/** The four sections, in file order. */
export const PROFILE_SECTIONS = ['沟通风格', '工作模式', '技术偏好', '红线引用'] as const

/** System instruction of one profile consolidation. */
export const PROFILE_SYSTEM = `You maintain a short Core Profile of one person for an AI assistant that serves them across projects.
You receive active profile memories (authoritative single source of truth), the previous profile, and recent user messages. Rewrite the profile in Chinese as exactly four second-level sections, in this order: 沟通风格、工作模式、技术偏好、红线引用.
Ground every statement in the active profile memories or recent user messages; drop a statement the new evidence contradicts; keep a stable statement the window says nothing about.
红线引用 cites rules by name only (for example "git 只推送不合并"), never restates them.
Write at most ${MAX_PROFILE_BYTES} UTF-8 bytes in total, as plain Markdown with no preamble, and reply with the file content only.`

/** Minimal record fields needed to synthesize a deterministic Core Profile from memory. */
export interface ProfileMemoryEntry {
  readonly kind: 'preference' | 'constraint' | 'decision' | 'fact'
  readonly entity: string
  readonly key: string
  readonly value: string
}

/**
 * Whether a stored profile file contains only empty placeholders ("暂无") and no real facts.
 * @param text - raw Markdown content of `user-profile.md`.
 * @returns `true` when every non-heading body line is a placeholder or empty.
 */
export function isPlaceholderProfile(text: string): boolean {
  const bodyLines = text
    .split('\n')
    .map(line => line.trim())
    .filter(line => line !== '' && !line.startsWith('#'))
  if (bodyLines.length === 0) return true
  return bodyLines.every(line => /^暂无/u.test(line))
}

/** Classify one profile memory entry into one of the four Core Profile sections. */
function classifyProfileSection(entry: ProfileMemoryEntry): (typeof PROFILE_SECTIONS)[number] {
  const probe = `${entry.entity} ${entry.key} ${entry.value}`.toLowerCase()
  if (
    entry.kind === 'constraint'
    || /红线|禁止|不要|一律|不得|whitelist|secret|no-merge|never|refuse/u.test(probe)
  ) {
    return '红线引用'
  }
  if (/tone|style|language|prompt|brief|concise|report-language|沟通|语气|中文|简短|提问|报告/u.test(probe)) {
    return '沟通风格'
  }
  if (/tool|git|dmg|build|test|css|ui|api|model|e2e|package|relay|image|sdk|code|技术|打包|模型|校验/u.test(probe)) {
    return '技术偏好'
  }
  return '工作模式'
}

/**
 * Synthesize a deterministic, byte-bounded Core Profile from active `profile`
 * memories so the system prompt always reflects the single source of truth even
 * before a model consolidation runs.
 * @param entries - active profile memory records in priority order.
 * @returns valid four-section Chinese Markdown within {@link MAX_PROFILE_BYTES}, or `''` when empty.
 */
export function renderCoreProfileFromMemories(entries: readonly ProfileMemoryEntry[]): string {
  if (entries.length === 0) return ''
  const buckets: Record<(typeof PROFILE_SECTIONS)[number], string[]> = {
    沟通风格: [],
    工作模式: [],
    技术偏好: [],
    红线引用: [],
  }
  for (const entry of entries) {
    const section = classifyProfileSection(entry)
    const line = section === '红线引用'
      ? `- ${entry.key}：${entry.value.slice(0, 80)}`
      : `- ${entry.value.slice(0, 120)}`
    if (!buckets[section].includes(line)) buckets[section].push(line)
  }
  const render = (): string => PROFILE_SECTIONS.map((section) => {
    const lines = buckets[section]
    return `## ${section}\n${lines.length === 0 ? '暂无记录。' : lines.join('\n')}`
  }).join('\n\n')

  // Trim longest section tails until the whole profile fits MAX_PROFILE_BYTES.
  let out = render()
  while (Buffer.byteLength(out, 'utf8') > MAX_PROFILE_BYTES) {
    const longest = PROFILE_SECTIONS
      .filter(section => buckets[section].length > 1)
      .sort((a, b) => buckets[b].length - buckets[a].length)[0]
    if (longest === undefined) break
    buckets[longest].pop()
    out = render()
  }
  return Buffer.byteLength(out, 'utf8') <= MAX_PROFILE_BYTES ? out : ''
}

/**
 * Count a profile's sections in file order. Returns the missing ones.
 * @param text - candidate profile text.
 * @returns section titles absent from the text.
 */
export function missingSections(text: string): string[] {
  const present = new Set(PROFILE_SECTIONS.filter(section => text.includes(`## ${section}`)))
  return PROFILE_SECTIONS.filter(section => !present.has(section))
}

/** Whether every section heading appears before the next one, so the order is the fixed one. */
function sectionsInOrder(text: string): boolean {
  let cursor = -1
  for (const section of PROFILE_SECTIONS) {
    const at = text.indexOf(`## ${section}`)
    if (at <= cursor) return false
    cursor = at
  }
  return true
}

/**
 * Validate a rewritten profile before it replaces the file.
 * @param text - model reply.
 * @returns the reason to reject it, or undefined to accept.
 */
export function profileRejection(text: string): string | undefined {
  const trimmed = text.trim()
  if (trimmed === '') return 'empty profile'
  if (Buffer.byteLength(trimmed, 'utf8') > MAX_PROFILE_BYTES) return `profile is ${Buffer.byteLength(trimmed, 'utf8')} bytes, over the ${MAX_PROFILE_BYTES} limit`
  const missing = missingSections(trimmed)
  if (missing.length > 0) return `missing section(s): ${missing.join(', ')}`
  if (!sectionsInOrder(trimmed)) return 'sections out of order'
  return undefined
}

/**
 * Fold a markdown fence away: a model that wraps the file in backticks
 * despite the instruction still yields usable text.
 * @param text - raw reply.
 * @returns the text without a surrounding fence.
 */
export function unfence(text: string): string {
  const fenced = /^```(?:markdown|md)?\s*\n([\s\S]*?)\n```\s*$/u.exec(text.trim())
  return fenced === null ? text : (fenced[1] ?? '').trim()
}
