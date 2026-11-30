/**
 * Per-turn skill outcome aggregation. Given the tool calls of one finished
 * turn and the skills loaded during it, produce one outcome row per skill
 * counting the calls made after that skill loaded. Pure, so the aggregation
 * rules are unit-tested without a Session.
 * @module @tomato/evolve-detector/stats
 */

import type { SkillLoad, SkillTurnOutcome } from './types.ts'

/** One tool call of a turn as the aggregator sees it. */
export interface TurnCall {
  /** Zero-based position of the call inside the turn. */
  readonly index: number
  /** Whether the call failed. */
  readonly failed: boolean
}

/**
 * Aggregate one turn's calls into one outcome per skill loaded in that turn.
 * A skill counts the calls that ran after its own load — the load call itself
 * excluded — so two skills loaded at different points see different slices of
 * the same turn.
 * @param loads - skills loaded during the turn, each at the call index it occupied.
 * @param calls - the turn's tool calls in execution order.
 * @param aborted - whether the turn ended by cancellation.
 * @returns one outcome per load, in load order.
 */
export function aggregateTurn(
  loads: readonly SkillLoad[],
  calls: readonly TurnCall[],
  aborted: boolean,
): SkillTurnOutcome[] {
  return loads.map((load) => {
    const after = calls.filter(call => call.index > load.index)
    return {
      skill: load.skill,
      sessionId: load.sessionId,
      turn: load.turn,
      toolCalls: after.length,
      failures: after.filter(call => call.failed).length,
      aborted,
    }
  })
}

/** Running per-skill totals across every recorded turn. */
export interface SkillTotals {
  /** Outcome rows recorded for the skill. */
  loads: number
  /** Tool calls made after a load of the skill. */
  toolCalls: number
  /** Failed calls among them. */
  failures: number
  /** Loads whose turn ended by cancellation. */
  aborted: number
}

/**
 * Fold outcome rows into the per-skill totals the second phase retires on.
 * @param rows - outcome rows to add.
 * @returns the per-skill totals keyed by skill name.
 */
export function totalsOf(rows: readonly SkillTurnOutcome[]): Map<string, SkillTotals> {
  const totals = new Map<string, SkillTotals>()
  for (const row of rows) {
    const entry = totals.get(row.skill)
    if (entry === undefined) {
      totals.set(row.skill, { loads: 1, toolCalls: row.toolCalls, failures: row.failures, aborted: row.aborted ? 1 : 0 })
    } else {
      entry.loads += 1
      entry.toolCalls += row.toolCalls
      entry.failures += row.failures
      entry.aborted += row.aborted ? 1 : 0
    }
  }
  return totals
}
