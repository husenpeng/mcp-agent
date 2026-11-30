/**
 * Storage domain for the detector's durable signals. Separate from the memory
 * domains on purpose: these rows are the curator's worklist and the second
 * phase's retirement evidence, not anything a model searches.
 *
 * `per-record` layout: one document per row, so a second Host process sharing
 * the tomato home appends its own outcomes without rewriting another's.
 * @module @tomato/evolve-detector/storage
 */

import { z } from 'zod'
import { defineDomain, domainTable } from '@tomato/storage-domain'

/** Targets list bound per unresolved row. */
const MAX_TARGETS = 8

/** Message bound per unresolved row; the full message stays in the Session log. */
const MAX_MESSAGE_CHARS = 300

const unresolvedRowSchema = z.object({
  sessionId: z.string().min(1),
  workspacePath: z.string(),
  signature: z.string().min(1),
  tool: z.string().min(1),
  targets: z.array(z.string()).max(MAX_TARGETS),
  count: z.number().int().positive(),
  lastMessage: z.string().max(MAX_MESSAGE_CHARS),
  recordedAt: z.number().int().nonnegative(),
}).strict()

const skillStatsRowSchema = z.object({
  skill: z.string().min(1),
  sessionId: z.string().min(1),
  turn: z.number().int().nonnegative(),
  toolCalls: z.number().int().nonnegative(),
  failures: z.number().int().nonnegative(),
  aborted: z.boolean(),
  recordedAt: z.number().int().nonnegative(),
}).strict()

/** One stored unresolved-failure row. */
export type UnresolvedRow = z.infer<typeof unresolvedRowSchema>
/** One stored skill-turn outcome row. */
export type SkillStatsRow = z.infer<typeof skillStatsRowSchema>

/** Domain name under the tomato home; one per installation. */
export const EVOLVE_DOMAIN_NAME = 'tomato_evolve'

/**
 * The detector's domain. Version 1; `unresolved` keeps the newest scan per
 * Session, `skillStats` appends one row per skill per turn.
 */
export const evolveDomain = defineDomain({
  name: EVOLVE_DOMAIN_NAME,
  version: 1,
  layout: 'per-record',
  tables: {
    unresolved: domainTable<string, UnresolvedRow>(unresolvedRowSchema),
    skill_stats: domainTable<string, SkillStatsRow>(skillStatsRowSchema),
  },
})

/**
 * Encode one key segment for the per-record layout, which turns a key into a
 * file name: only `[A-Za-z0-9_-]` is path-safe, so every other byte becomes
 * `_xx` with its hex code. Reversible and collision-free because `_` itself
 * is encoded too.
 * @param segment - raw segment text.
 * @returns the path-safe encoding.
 */
export function keySegment(segment: string): string {
  return segment.replace(/[^A-Za-z0-9-]/gu, char => `_${char.charCodeAt(0).toString(16).padStart(2, '0')}`)
}

/**
 * Key of one Session's unresolved row for one signature.
 * @param sessionId - Session identity.
 * @param signature - failure signature id.
 * @returns the row key.
 */
export function unresolvedKey(sessionId: string, signature: string): string {
  return `${keySegment(sessionId)}--${keySegment(signature)}`
}

/**
 * Key of one skill-turn outcome row.
 * @param sessionId - Session identity.
 * @param turn - turn number.
 * @param skill - skill name.
 * @returns the row key.
 */
export function skillStatsKey(sessionId: string, turn: number, skill: string): string {
  return `${keySegment(sessionId)}--${String(turn)}--${keySegment(skill)}`
}

/** Row bound constants re-exported for the writer that clips before storing. */
export const EVOLVE_ROW_BOUNDS = { maxTargets: MAX_TARGETS, maxMessageChars: MAX_MESSAGE_CHARS } as const
