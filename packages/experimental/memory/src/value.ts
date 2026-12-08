/**
 * Deterministic value scores for stored records and episodes. The score is a
 * pure function of one stored object plus the signals a caller supplies, so
 * identical inputs always produce the same number: it decides which record
 * makes room for a new write and which candidate a card shows first, and it
 * never changes a stored field. A record carries its own usage (`hits`,
 * `lastUsedAt`); an episode's usage stays with the caller.
 * @module @tomato/experimental-memory/value
 */

import type { EpisodeRecord, MemoryRecord } from './storage.ts'

/** Milliseconds in one day, the unit of both recency terms. */
const DAY_MS = 86_400_000

/** Highest evidence count that still adds to a record score. */
export const EVIDENCE_CAP = 5

/** Highest structural-neighbour count that still adds to a record score. */
export const RELATED_COUNT_CAP = 5

/** Highest usage count that still adds to a score. */
export const USAGE_HIT_CAP = 5

/** Highest fact count that still adds to an episode score. */
export const FACT_COUNT_CAP = 5

/** Days after the last use during which a record keeps its usage bonus. */
export const USAGE_RECENT_DAYS = 14

/** An active record below this value may be evicted to make room; a candidate never needs it. */
export const MIN_ACTIVE_EVICTION_VALUE = 40

/**
 * Weights of {@link recordValue}. The status term dominates: confirming a
 * candidate is what makes it persist.
 */
export const RECORD_VALUE_WEIGHTS = {
  /** Current version that reaches search and the snapshot. */
  active: 40,
  /** Pinned workspace record that is injected without a search. */
  pinned: 25,
  /** Statement about the person, valid in every workspace. */
  profile: 10,
  /** Time the last operation on the record happened. */
  recencyBase: 12,
  /** Recency points lost per day since the last operation; zero after 30 days. */
  recencyPerDay: 0.4,
  /** Quote-verified write: the model cited the person's own words. */
  quoteVerified: 8,
  /** Pending replacement proposal, which a person is asked to decide. */
  pendingProposal: 5,
  /** Derived identity that repeats a digested statement instead of naming an attribute. */
  derivedPenalty: -15,
} as const

/** Weight per statement kind, highest first: a rule outlives an observation. */
export const RECORD_KIND_WEIGHTS: Readonly<Record<MemoryRecord['kind'], number>> = {
  constraint: 12,
  decision: 9,
  preference: 8,
  fact: 5,
}

/** Weights of {@link episodeValue}. */
export const EPISODE_VALUE_WEIGHTS = {
  /** Compressed turn summary: what a project learned. */
  summary: 40,
  /** Deterministic or compressed tool card. */
  observation: 15,
  /** Narrative that explains what happened and why. */
  narrative: 6,
  /** Episode whose facts became a saved record. */
  promoted: 8,
  /** Time the episode was written. */
  recencyBase: 12,
  /** Recency points lost per day; zero after about 90 days. */
  recencyPerDay: 0.133,
} as const

/** Weight per episode type; an unrecognized type ranks beside `command`. */
export const EPISODE_TYPE_WEIGHTS: Readonly<Record<string, number>> = {
  lesson: 10,
  discovery: 10,
  'file-change': 8,
  summary: 6,
  command: 4,
  failure: 2,
}

/** Weight an episode type without its own entry receives. */
export const DEFAULT_EPISODE_TYPE_WEIGHT = 4

/** A key that names a digested statement rather than an attribute. */
const DERIVED_KEY = /(?:^|-)[0-9a-f]{32}$/u

/** Key prefixes of identities a promotion or a proposal derives. */
const DERIVED_PREFIXES: readonly string[] = ['project/', 'proposal/', 'replace-']

/** One record and the signals that are not stored on it. */
export interface RecordValueInput {
  /** The stored record or candidate; its `hits` and `lastUsedAt` are the usage terms. */
  readonly record: MemoryRecord
  /** Structural neighbours the view reaches, already counted; `0` for a candidate. */
  readonly relatedCount: number
  /** Epoch milliseconds the score is computed at. */
  readonly now: number
}

/** One episode and the usage signals that are not stored on it. */
export interface EpisodeValueInput {
  /** The stored episode. */
  readonly episode: EpisodeRecord
  /** Times a search returned the episode; the caller keeps this count, episodes do not store it. */
  readonly hits: number
  /** Epoch milliseconds of the last such search; the score counts hits only, so this is read by callers, not by {@link episodeValue}. */
  readonly lastUsedAt: number
  /** Epoch milliseconds the score is computed at. */
  readonly now: number
}

/**
 * Whether a key names a digested statement instead of an attribute. Promotion
 * and proposals derive such keys from a fact or a replaced record, so they
 * carry no reusable attribute of their own.
 * @param key - normalized record attribute.
 * @returns true for a derived prefix or a 32-hex digest suffix.
 */
export function isDerivedKey(key: string): boolean {
  if (DERIVED_PREFIXES.some(prefix => key.startsWith(prefix))) return true
  return DERIVED_KEY.test(key)
}

/** Days from `then` to `now`, never negative and never NaN. */
function daysSince(now: number, then: number): number {
  const days = (now - then) / DAY_MS
  return Number.isFinite(days) ? Math.max(0, days) : 0
}

/** A countable signal as a non-negative integer, bounded by `cap`. */
function counted(value: number, cap: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0
  return Math.min(value, cap)
}

/** Round to one decimal and clamp to the published 0–100 range. Every term is sanitized, so the sum is finite. */
function bounded(score: number): number {
  return Math.min(100, Math.max(0, Math.round(score * 10) / 10))
}

/**
 * Score one record from 0 to 100: an active record outranks a candidate, a
 * pinned record outranks an unpinned one, a rule outranks a fact, and a
 * derived identity loses the points its missing attribute would have earned.
 * @param input - record plus relation and clock signals; usage comes from the record.
 * @returns the score, clamped to 0–100 and never NaN.
 */
export function recordValue(input: RecordValueInput): number {
  const { record, relatedCount, now } = input
  const hits = record.hits
  const lastUsedAt = record.lastUsedAt ?? 0
  let score = 0
  if (record.status === 'active') score += RECORD_VALUE_WEIGHTS.active
  if (record.pinned) score += RECORD_VALUE_WEIGHTS.pinned
  if (record.scope.kind === 'profile') score += RECORD_VALUE_WEIGHTS.profile
  score += RECORD_KIND_WEIGHTS[record.kind]
  score += counted(record.evidence ?? 1, EVIDENCE_CAP) * 3
  if (record.source.userMessageSeq !== undefined) score += RECORD_VALUE_WEIGHTS.quoteVerified
  score += counted(relatedCount, RELATED_COUNT_CAP) * 2
  score += Math.max(0, RECORD_VALUE_WEIGHTS.recencyBase - daysSince(now, record.updatedAt) * RECORD_VALUE_WEIGHTS.recencyPerDay)
  score += counted(hits, USAGE_HIT_CAP) * 3
  if (lastUsedAt > 0 && daysSince(now, lastUsedAt) <= USAGE_RECENT_DAYS) score += 6
  if (isDerivedKey(record.key)) score += RECORD_VALUE_WEIGHTS.derivedPenalty
  if (record.proposalFor !== undefined) score += RECORD_VALUE_WEIGHTS.pendingProposal
  return bounded(score)
}

/**
 * Score one episode from 0 to 100: a summary outranks an observation card, a
 * lesson outranks a command card, and a failure sinks to the bottom because it
 * reports one attempt rather than something the project learned.
 * @param input - episode plus usage and clock signals.
 * @returns the score, clamped to 0–100 and never NaN.
 */
export function episodeValue(input: EpisodeValueInput): number {
  const { episode, hits, now } = input
  let score = episode.kind === 'summary'
    ? EPISODE_VALUE_WEIGHTS.summary
    : EPISODE_VALUE_WEIGHTS.observation
  score += counted(episode.facts.length, FACT_COUNT_CAP) * 4
  if (episode.narrative.trim() !== '') score += EPISODE_VALUE_WEIGHTS.narrative
  if (episode.promotedTo !== undefined) score += EPISODE_VALUE_WEIGHTS.promoted
  score += EPISODE_TYPE_WEIGHTS[episode.type] ?? DEFAULT_EPISODE_TYPE_WEIGHT
  score += Math.max(0, EPISODE_VALUE_WEIGHTS.recencyBase - daysSince(now, episode.createdAt) * EPISODE_VALUE_WEIGHTS.recencyPerDay)
  score += counted(hits, USAGE_HIT_CAP) * 3
  return bounded(score)
}
