/**
 * Bounded units of consolidation work.
 *
 * A tool-calling dream cannot be trusted to fit an arbitrary window into one
 * request, so the window is cut into units before the agent starts: each unit is
 * at most a few episodes and a few thousand estimated tokens, and the watermark
 * advances only to the end of the units that finished. This is the map step of
 * map-reduce consolidation; the run-level budget stays the reduce ceiling.
 * @module @tomato/memory-dream/units
 */

import type { EpisodeRecord } from '@tomato/experimental-memory'

/** Estimated characters one token costs, conservatively rounded down. */
const CHARS_PER_TOKEN = 4

/**
 * Estimate the tokens one text costs a request.
 *
 * A conservative character ratio is enough for planning and for a pre-flight
 * stop: it may refuse work that would have fitted, and never sends a request
 * that cannot.
 * @param text - text that will enter a request.
 * @returns estimated tokens.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN)
}

/** Limits one unit of consolidation work may use. */
export interface UnitOptions {
  /** Episodes one unit may name. */
  readonly maxEpisodes: number
  /** Estimated tokens one unit's episode text may cost. */
  readonly maxTokens: number
}

/** Default unit limits: small enough that one unit always fits a request. */
export const DEFAULT_UNIT_OPTIONS: UnitOptions = {
  maxEpisodes: 12,
  maxTokens: 8000,
}

/** One bounded slice of the window waiting for consolidation. */
export interface DreamUnit {
  /** Episodes this unit names, oldest first. */
  readonly episodes: readonly EpisodeRecord[]
  /** Watermark to record once this unit finishes; the previous one when empty. */
  readonly nextWatermark: number
  /** Episodes still waiting after this unit. */
  readonly remaining: number
}

/**
 * Cut the episodes newer than the watermark into the next unit.
 * @param episodes - episodes of this owner and project, any order.
 * @param watermark - last consolidated instant.
 * @param options - unit limits.
 * @returns the next unit and what remains after it.
 */
export function planUnit(
  episodes: readonly EpisodeRecord[],
  watermark: number,
  options: UnitOptions = DEFAULT_UNIT_OPTIONS,
): DreamUnit {
  const pending = episodes
    .filter(episode => episode.createdAt > watermark)
    .sort((left, right) => left.createdAt - right.createdAt)
  const chosen: EpisodeRecord[] = []
  let tokens = 0
  for (const episode of pending) {
    if (chosen.length >= options.maxEpisodes) break
    const cost = estimateTokens(`${episode.title}\n${episode.narrative}`)
    if (chosen.length > 0 && tokens + cost > options.maxTokens) break
    chosen.push(episode)
    tokens += cost
  }
  const last = chosen[chosen.length - 1]
  return {
    episodes: chosen,
    nextWatermark: last === undefined ? watermark : last.createdAt,
    remaining: pending.length - chosen.length,
  }
}
