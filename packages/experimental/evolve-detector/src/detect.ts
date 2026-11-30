/**
 * Pure detection over one Session's finished tool calls. No model, no I/O:
 * the same call sequence always yields the same scan, so the rules below are
 * exhausted by unit tests rather than by snapshots.
 * @module @tomato/evolve-detector/detect
 */

import type { DetectorCall, UnresolvedFailure, UnresolvedScan } from './types.ts'

/**
 * Group the failures of one Session by signature and keep those that reached
 * the threshold without a single success on any of their targets. "Success"
 * is any tool succeeding on a target, matching `tool-memory`'s switched-tool
 * recovery: once something worked there, the Session found a route and the
 * failure is that package's lesson rather than an open question here.
 * @param calls - the Session's calls in execution order.
 * @param threshold - failures one signature needs before it counts as unresolved; at least 1.
 * @param maxGroups - most groups the scan returns; the rest are dropped oldest-first.
 * @returns the unresolved groups and whether the cap dropped any.
 */
export function scanUnresolved(
  calls: readonly DetectorCall[],
  threshold: number,
  maxGroups: number,
): UnresolvedScan {
  const effective = Math.max(1, Math.floor(threshold))
  const groups = new Map<string, { tool: string; targets: Set<string>; count: number; lastMessage: string; lastAt: number }>()
  const succeededTargets = new Set<string>()
  for (const [index, call] of calls.entries()) {
    if (!call.failed) {
      succeededTargets.add(call.target)
      continue
    }
    const existing = groups.get(call.signature)
    if (existing === undefined) {
      groups.set(call.signature, { tool: call.tool, targets: new Set([call.target]), count: 1, lastMessage: call.message, lastAt: index })
    } else {
      existing.targets.add(call.target)
      existing.count += 1
      existing.lastMessage = call.message
      existing.lastAt = index
    }
  }
  const unresolved: UnresolvedFailure[] = []
  let capped = false
  const ordered = [...groups.entries()].sort((left, right) => right[1].lastAt - left[1].lastAt)
  for (const [signature, group] of ordered) {
    if (group.count < effective) continue
    if ([...group.targets].every(target => succeededTargets.has(target))) continue
    if (unresolved.length >= maxGroups) {
      capped = true
      continue
    }
    unresolved.push({
      signature,
      tool: group.tool,
      targets: [...group.targets],
      count: group.count,
      lastMessage: group.lastMessage,
    })
  }
  return { unresolved, capped }
}
