/**
 * Re-read a mutation target that a policy refused for a missing observation, so the
 * retried mutation carries the observed version as its guard. The content is discarded:
 * the caller's literal anchor already names the text it replaces, and only the version
 * record authorizes the retry. A missing or non-file target records nothing, which lets
 * the retried mutation report its own failure.
 *
 * @module @tomato/tool-fs/src/refresh-observation
 */

import type { Context } from '@tomato/cordis'
import type { FsTarget } from '@tomato/fs'
import type { ToolExecution } from '@tomato/tools'

/**
 * Read the target through the provider and emit the resulting observation.
 * @param ctx - the plugin context providing the filesystem service and the observation event.
 * @param target - resolved mutation target.
 * @param exec - calling tool execution; its signal cancels the read.
 */
export async function refreshObservation(ctx: Context, target: FsTarget, exec: ToolExecution): Promise<void> {
  const info = await ctx.fs.stat(target, exec.signal)
  if (info === undefined) {
    ctx.emit('fs/observed', target, { kind: 'absent' }, exec)
    return
  }
  if (info.type !== 'file') return
  await ctx.fs.readText(target, exec.signal)
  // One stat, then one content read: the same basis the read tool records. A change
  // between them leaves the retried mutation stale, which fails closed.
  ctx.emit('fs/observed', target, { kind: 'present', version: info.version }, exec)
}
