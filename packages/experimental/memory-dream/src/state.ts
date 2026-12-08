/**
 * Persisted per-workspace consolidation state in the `tomato_memory_dreams` domain.
 * Version 2 adds a `workspaces` table keyed by `(owner, workspaceId)` while accepting
 * version 1 global-only documents so existing installations upgrade without error.
 * @module @tomato/memory-dream/state
 */

import { z } from 'zod'
import { defineDomain, domainTable } from '@tomato/storage-domain'
import type { MemoryView } from '@tomato/experimental-memory'
import type { DreamCursor, DreamWorkspaceState } from './types.ts'

/** Legacy v1 global cursor schema kept for v1 -> v2 compatibility. */
export const dreamCursorSchema = z.object({
  index: z.number().int().nonnegative(),
  targetDigest: z.string(),
  shrinkStreak: z.number().int().nonnegative(),
  lastRunAt: z.number().int().nonnegative(),
  watermark: z.number().int().nonnegative(),
}).strict()

/** Initial legacy global cursor. */
export const INITIAL_CURSOR: DreamCursor = {
  index: 0,
  targetDigest: '',
  shrinkStreak: 0,
  lastRunAt: 0,
  watermark: 0,
}

/** Schema for one workspace's persisted consolidation state. */
export const dreamWorkspaceStateSchema = z.object({
  lastRunAt: z.number().int().nonnegative(),
  watermark: z.number().int().nonnegative(),
  lastStatus: z.enum(['completed', 'partial', 'failed', 'skipped']).optional(),
  lastSummary: z.string().max(1000).optional(),
  lastMutations: z.number().int().nonnegative().optional(),
}).strict()

/** Empty state for a workspace that has not completed a dream run yet. */
export const INITIAL_WORKSPACE_STATE: DreamWorkspaceState = {
  lastRunAt: 0,
  watermark: 0,
}

/** Dream domain: legacy v1 global slot plus v2 per-workspace consolidation state. */
export const dreamDomain = defineDomain({
  name: 'tomato_memory_dreams',
  version: 2,
  layout: 'single',
  compatibleVersions: [1],
  global: {
    schema: dreamCursorSchema,
    initial: INITIAL_CURSOR,
  },
  tables: {
    workspaces: domainTable<string, DreamWorkspaceState>(dreamWorkspaceStateSchema),
  },
})

/**
 * Stable storage key for one `(owner, workspace)` pair.
 * @param view - memory view carrying an owner and workspace.
 * @returns composite table key, or `undefined` when the view has no workspace.
 */
export function workspaceStateKey(view: MemoryView): string | undefined {
  if (view.workspace === undefined) return undefined
  return `${view.owner}|${view.workspace.id}`
}
