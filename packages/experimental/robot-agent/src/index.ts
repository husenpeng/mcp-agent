/**
 * Agent-preset child plugin that composes one robot. A robot runtime registers
 * a hidden preset whose single child row is this plugin with the robot's
 * resolved mission text, tool filter, and network policy. The row mounts the
 * robot capability baseline itself — file read/write/edit, the platform shell,
 * the web search and fetch tools when the specification allows network access,
 * and the deployment skill catalog with its loader — so a robot has those
 * capabilities in every deployment, whichever plane composes its other tools.
 * It also contributes the capability ladder the model follows when neither the
 * configured skills nor the local catalog can finish the task. Every Agent the
 * preset mounts then reads the same composition, whether the runtime created it
 * for a run or a client resumed a conversation.
 * @module @tomato/robot-agent
 */

import type { Context } from '@tomato/cordis'
import type { NetworkPolicy } from '@tomato/experimental-robot'
import z from '@tomato/schemastery'
import type {} from '@tomato/system-prompt'
import * as ToolBash from '@tomato/tool-bash'
import * as ToolFs from '@tomato/tool-fs'
import * as ToolPwsh from '@tomato/tool-pwsh'
import * as ToolSkill from '@tomato/tool-skill'
import * as ToolWeb from '@tomato/tool-web'
import type {} from '@tomato/tools'

/** Stable Cordis plugin name. */
export const name = 'robot-agent'

/** Host services the composition always reads. */
export const inject = ['systemPrompt', 'tools']

/** One robot's resolved composition. */
export interface Config {
  /** Robot the preset belongs to; carried for diagnostics only. */
  readonly robotId: string
  /** `robot:mission` section text rendered from the bound specification revision. */
  readonly promptText: string
  /** Tool names the Agent keeps besides the baseline capabilities; omitted or empty leaves the surrounding catalog unfiltered. */
  readonly allow?: readonly string[]
  /** Tool names the Agent must not use; a baseline capability name has no effect. */
  readonly deny: readonly string[]
  /** Outbound network policy; `none` leaves the web tools out of the preset. */
  readonly network: NetworkPolicy
}

/** Validated composition of one robot preset child row. */
export const Config: z<Config> = z.object({
  robotId: z.string().min(1).required(),
  promptText: z.string().min(1).required(),
  allow: z.array(z.string()),
  deny: z.array(z.string()).default([]),
  network: z.union([z.const('none'), z.const('allowlist'), z.const('any')]).default('any'),
}) as z<Config>

/**
 * Prompt section naming the three routes a robot tries, in order, before it
 * reports that it cannot do the task. The web route disappears when the
 * specification denies network access, because the tools backing it are not
 * mounted then.
 * @param network - the specification's outbound network policy.
 * @returns the `robot:capability-ladder` section text.
 */
function capabilityLadderText(network: NetworkPolicy): string {
  const lines = [
    '## Finding a capability',
    'If the mission lists skills for this robot, load them with the `skill` tool before acting; they are the first route.',
    'When they cannot cover the task, look for an existing local capability before improvising: check every skill in the session catalog, the tools you already have, and the workspace for scripts, documents, or configuration that already do it.',
  ]
  lines.push(network === 'none'
    ? 'This robot has no web tools. When no local capability fits, report the missing capability in your answer instead of claiming work you did not do.'
    : 'When nothing local fits, search the web for an existing tool, plugin, API, or method, and name what the user must install or authorize before you can use it. If no route exists, report the missing capability in your answer instead of claiming work you did not do.')
  return lines.join('\n')
}

/**
 * Mount the capability baseline every robot owns: the file tools, the shell of
 * this platform, the web tools the network policy allows, and the deployment
 * skill catalog with its loader. Mounting them inside the preset rather than reading
 * host rows keeps the guarantee intact in a deployment that composes its
 * agent-plane tools per preset; a missing provider leaves the row waiting, which
 * the preset registry reports as an unusable robot composition instead of a
 * robot that quietly lost a baseline capability. Each row keeps its own package
 * defaults, so this plugin repeats no deployment tunable.
 * @param ctx - preset-scope context that owns the mounted rows.
 * @param network - outbound network policy; `none` omits the web tool row.
 */
function applyBaselineCapabilities(ctx: Context, network: NetworkPolicy): void {
  ctx.plugin(ToolFs, {})
  /* v8 ignore next -- a native Windows host runs the pwsh row; every POSIX host runs bash. */
  ctx.plugin(process.platform === 'win32' ? ToolPwsh : ToolBash, {})
  if (network !== 'none') ctx.plugin(ToolWeb, {})
  ctx.plugin(ToolSkill, {})
}

/**
 * Apply one robot composition to the preset scope. The preset scope is the
 * parent of every Agent that mounts it, so prompt sections and restrictions
 * registered here are inherited by each of those Agents.
 * @param ctx - preset-scope context the registry mounted this row under.
 * @param config - the robot's resolved mission, tool filter, and network policy.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.systemPrompt.section({ name: 'robot:mission', order: -500, text: config.promptText })
  ctx.systemPrompt.section({ name: 'robot:capability-ladder', order: -475, text: capabilityLadderText(config.network) })
  applyBaselineCapabilities(ctx, config.network)
  const { allow, deny } = config
  if (allow !== undefined && allow.length > 0) ctx.tools.restrict({ allow: [...allow], deny })
  else if (deny.length > 0) ctx.tools.restrict({ deny })
}
