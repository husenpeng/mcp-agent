/**
 * Failure signatures decide which repeated tool failures a project remembers.
 * Identity comes from the tool and the failure code, never from the target, so
 * the same fault in different files is one lesson, one record, and one hint.
 * @module @tomato/experimental-tool-memory/pitfalls
 */

import { createHash } from 'node:crypto'
import { normalizeFailure } from './observations.ts'
import type { LessonDraft } from './lessons.ts'

/** Prefix of the concept tag that carries a signature through an episode. */
export const SIGNATURE_TAG_PREFIX = 'sig-'

/** Prefix of the concept tag that carries the recovery a lesson states. */
export const RECOVERY_TAG_PREFIX = 'recover-'

/** Recovery identity used when the retry changed its arguments instead of the tool. */
export const CHANGED_ARGUMENTS_RECOVERY = 'changed-arguments'

/** Prefix of the recovery identity when another tool succeeded on the target instead of a retry. */
export const SWITCHED_RECOVERY_PREFIX = 'switched:'

/** One tool failure as the signature builder sees it. */
export interface FailureDetail {
  /** Tool that failed. */
  readonly tool: string
  /** Failure message shown to the model. */
  readonly message: string
  /** Structured error code the tool failure carries, when it carries one. */
  readonly code?: string
}

/** Stable identity of one failure and the tags and key derived from it. */
export interface FailureSignature {
  /** `code:<CODE>`, or `text:<normalized message>` when the failure has no code. */
  readonly id: string
  /** Concept tag carrying this signature onto an episode: `sig-<8 hex>`. */
  readonly tag: string
  /** Key of the record that remembers this signature: `pitfall-<8 hex>`. */
  readonly key: string
}

/** The recovery a retry or a switched tool proved, as a tag identity and the tools it names. */
export interface Recovery {
  /**
   * Lower-kebab-case identity: `read`, `read-grep`, `changed-arguments`, or
   * `switched:<tool>` when another tool succeeded on the target instead.
   */
  readonly id: string
  /** Successful tools called on the target before the retry, in call order; the switched tool for a switch. */
  readonly tools: readonly string[]
  /** Whether the same tool succeeded on retry or another tool succeeded instead. */
  readonly kind: 'retried' | 'switched'
}

/** First eight hex characters of a digest, the shared suffix of tag and key. */
function digest8(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 8)
}

/**
 * Name one failure. A failure that carries a structured code is one signature
 * whatever its wording says, because one code covers several messages; a
 * failure without a code falls back to its normalized text.
 * @param detail - tool, failure message, and optional error code.
 * @returns the signature and the tag and key derived from it.
 */
export function failureSignatureOf(detail: FailureDetail): FailureSignature {
  const code = detail.code?.trim() ?? ''
  const id = code === '' ? `text:${normalizeFailure(detail.message)}` : `code:${code}`
  const suffix = digest8(`${detail.tool}\u0000${id}`)
  return { id, tag: `${SIGNATURE_TAG_PREFIX}${suffix}`, key: `pitfall-${suffix}` }
}

/**
 * Name the recovery a successful retry proved.
 * @param tools - successful tools called on the same target before the retry, in order.
 * @returns the recovery identity and the distinct tools it names.
 */
export function recoveryOf(tools: readonly string[]): Recovery {
  const distinct = [...new Set(tools.map(tool => tool.trim().toLowerCase()).filter(tool => tool !== ''))]
  if (distinct.length === 0) return { id: CHANGED_ARGUMENTS_RECOVERY, tools: [], kind: 'retried' }
  return { id: distinct.join('-'), tools: distinct, kind: 'retried' }
}

/**
 * Name the recovery another tool proved when it succeeded on the target the
 * failed tool never returned to.
 * @param tool - the tool that succeeded on the same target.
 * @returns the switched recovery identity and the one tool it names.
 */
export function switchedRecoveryOf(tool: string): Recovery {
  const name = tool.trim().toLowerCase()
  return { id: `${SWITCHED_RECOVERY_PREFIX}${name}`, tools: [name], kind: 'switched' }
}

/**
 * Read the recovery tools a lesson statement names.
 * @param value - lesson statement, in the format {@link failureLesson} writes.
 * @returns the tool names, empty when the statement names none.
 */
export function recoveryToolsOf(value: string): readonly string[] {
  const match = /\brecovery: ([a-z0-9][a-z0-9_:-]*)\)/u.exec(value)
  const id = match?.[1]
  if (id === undefined || id === CHANGED_ARGUMENTS_RECOVERY) return []
  if (id.startsWith(SWITCHED_RECOVERY_PREFIX)) {
    const tool = id.slice(SWITCHED_RECOVERY_PREFIX.length)
    return tool === '' ? [] : [tool]
  }
  return id.split('-').filter(part => part !== '')
}

/** One failure lesson before it is stored as an episode. */
export interface FailureLessonInput {
  /** Tool that failed. */
  readonly tool: string
  /** Signature of the failure. */
  readonly signature: FailureSignature
  /** Recovery the retry proved. */
  readonly recovery: Recovery
  /** Session the lesson is stored for; one Session stores one lesson per signature. */
  readonly sessionId: string
}

/**
 * State what failed and what fixed it. The sentence is the record value a
 * later Session reads, so it names the recovery in the same words the failure
 * hint is checked against.
 * @param input - tool, signature, recovery, and owning Session.
 * @returns the lesson to store as an observation episode.
 */
export function failureLesson(input: FailureLessonInput): LessonDraft {
  const { tool, signature, recovery, sessionId } = input
  const subject = signature.id.replace(/^code:|^text:/u, '')
  let advice: string
  let title: string
  if (recovery.kind === 'switched') {
    const instead = recovery.tools[0] ?? ''
    advice = `use ${instead} on the same target instead; it succeeded where ${tool} did not`
    title = `${tool} fails with ${subject}; ${instead} succeeded instead`
  } else if (recovery.tools.length === 0) {
    advice = 'change the arguments before retrying'
    title = `${tool} fails with ${subject}; change the arguments`
  } else {
    advice = `${recovery.tools.join(' then ')} the same target first, then retry`
    title = `${tool} fails with ${subject}; ${recovery.tools[0]} first`
  }
  const value = `When ${tool} fails with "${signature.id}" (recovery: ${recovery.id}), ${advice}.`
  return {
    title: title.length <= 80 ? title : `${title.slice(0, 79)}…`,
    narrative: `${value} This Session proved it: the same target succeeded afterwards.`,
    facts: [value],
    concepts: [signature.tag, `${RECOVERY_TAG_PREFIX}${recovery.id}`, tool, 'failure', 'retry'],
    fingerprint: createHash('sha256').update(`failure\u0000${signature.id}\u0000${recovery.id}\u0000${sessionId}`).digest('hex'),
  }
}

/** One finished tool call as retry pairing sees it. */
export interface BufferedCall {
  /** Tool the call ran. */
  readonly tool: string
  /** Stable identity of what the call aimed at. */
  readonly target: string
  /** Whether the call failed. */
  readonly failed: boolean
  /** Signature of the failure; present exactly when the call failed. */
  readonly signature?: FailureSignature
}

/**
 * Turn one Session's finished calls into failure lessons. A failure earns a
 * lesson when the same tool later succeeded on the same target — the lesson
 * names the successful tools that ran on that target in between — or, when it
 * never did, when another tool succeeded on that target instead: the step the
 * retry proved, or the tool the Session switched to, rather than a generic
 * "try again". A same-tool retry always wins over a switch, so a recovery the
 * failed tool itself proved is never reported as a switch. One lesson per
 * signature per Session keeps a retry loop from filling the history.
 * @param buffer - the Session's calls in execution order.
 * @param sessionId - Session the lessons belong to.
 * @param max - most lessons to return.
 * @returns the lessons to store.
 */
export function failureLessonsOf(
  buffer: readonly BufferedCall[],
  sessionId: string,
  max: number,
): LessonDraft[] {
  const lessons: LessonDraft[] = []
  const signatures = new Set<string>()
  for (const [index, call] of buffer.entries()) {
    if (!call.failed || call.signature === undefined) continue
    if (signatures.has(call.signature.tag) || lessons.length >= max) continue
    const retry = buffer.findIndex((later, position) => position > index && !later.failed
      && later.tool === call.tool && later.target === call.target)
    if (retry !== -1) {
      const fix = buffer
        .slice(index + 1, retry)
        .filter(between => !between.failed && between.target === call.target)
        .map(between => between.tool)
      signatures.add(call.signature.tag)
      lessons.push(failureLesson({ tool: call.tool, signature: call.signature, recovery: recoveryOf(fix), sessionId }))
      continue
    }
    const switched = buffer.find((later, position) => position > index && !later.failed && later.target === call.target)
    if (switched === undefined) continue
    signatures.add(call.signature.tag)
    lessons.push(failureLesson({ tool: call.tool, signature: call.signature, recovery: switchedRecoveryOf(switched.tool), sessionId }))
  }
  return lessons
}

/** One stored lesson as grouping sees it. */
export interface FailureLessonMember {
  /** Episode id. */
  readonly id: string
  /** Session that stored it. */
  readonly sessionId: string
  /** Its concepts, where the signature and recovery tags live. */
  readonly concepts: readonly string[]
  /** Its stated facts; the first one is the rule. */
  readonly facts: readonly string[]
  /** Creation time, used to keep the newest statement. */
  readonly createdAt: number
}

/** One signature whose lessons justify a pitfall record. */
export interface FailureLessonGroup {
  /** Key of the record this group writes. */
  readonly key: string
  /** Recovery the group agrees on. */
  readonly recovery: readonly string[]
  /** Ids of the episodes the record covers. */
  readonly episodeIds: readonly string[]
  /** How many distinct Sessions stated it. */
  readonly sessions: number
  /** Statement the record states: the newest member's rule. */
  readonly value: string
}

/** Read one member's tag for a concept prefix. */
function tagOf(concepts: readonly string[], prefix: string): string | undefined {
  return concepts.find(concept => concept.startsWith(prefix))
}

/**
 * Group stored failure lessons by signature. A group qualifies when at least
 * `minSessions` distinct Sessions stated the same signature with the same
 * recovery, because a recovery two Sessions disagree about is not a rule.
 * @param members - lessons that are not yet promoted, from one view.
 * @param minSessions - distinct Sessions a signature needs.
 * @returns one group per qualifying signature.
 */
export function groupFailureLessons(
  members: readonly FailureLessonMember[],
  minSessions: number,
): FailureLessonGroup[] {
  if (minSessions < 1) return []
  const groups = new Map<string, FailureLessonMember[]>()
  for (const member of members) {
    if (member.sessionId === '' || member.facts.length === 0) continue
    const tag = tagOf(member.concepts, SIGNATURE_TAG_PREFIX)
    if (tag === undefined || tagOf(member.concepts, RECOVERY_TAG_PREFIX) === undefined) continue
    const existing = groups.get(tag)
    if (existing === undefined) groups.set(tag, [member])
    else existing.push(member)
  }
  const results: FailureLessonGroup[] = []
  for (const [tag, group] of groups) {
    const recoveries = new Set(group.map(member => tagOf(member.concepts, RECOVERY_TAG_PREFIX)))
    if (recoveries.size !== 1) continue
    const sessions = new Set(group.map(member => member.sessionId))
    if (sessions.size < minSessions) continue
    const newest = [...group].sort((left, right) => right.createdAt - left.createdAt)[0]
    /* v8 ignore next -- the loop above keeps only members with a fact */
    const value = newest?.facts[0]
    /* v8 ignore next -- the loop above keeps only members with a fact */
    if (value === undefined) continue
    results.push({
      key: `pitfall-${tag.slice(SIGNATURE_TAG_PREFIX.length)}`,
      recovery: recoveryToolsOf(value),
      episodeIds: group.map(member => member.id),
      sessions: sessions.size,
      value,
    })
  }
  return results
}
