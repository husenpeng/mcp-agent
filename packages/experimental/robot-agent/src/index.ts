/**
 * Agent-preset child plugin that composes one robot. A robot runtime registers
 * a hidden preset whose single child row is this plugin with the robot's
 * resolved mission text, tool filter, and skill allow list; every Agent the
 * preset mounts then reads the same composition, whether the runtime created it
 * for a run or a client resumed a conversation.
 * @module @tomato/robot-agent
 */

import type { Context } from '@tomato/cordis'
import z from '@tomato/schemastery'
import type {} from '@tomato/skill'
import type {} from '@tomato/system-prompt'
import type {} from '@tomato/tools'

/** Stable Cordis plugin name. */
export const name = 'robot-agent'

/** Host services the composition always reads; the skill registry is optional. */
export const inject = ['systemPrompt', 'tools']

/** One robot's resolved composition. */
export interface Config {
  /** Robot the preset belongs to; carried for diagnostics only. */
  readonly robotId: string
  /** `robot:mission` section text rendered from the bound specification revision. */
  readonly promptText: string
  /** Global tool names the Agent keeps; omitted or empty leaves every other tool visible. */
  readonly allow?: readonly string[]
  /** Global tool names the Agent must not use. */
  readonly deny: readonly string[]
  /** Skill names the Agent may load; empty leaves the deployment catalog unfiltered. */
  readonly skills: readonly string[]
}

/** Validated composition of one robot preset child row. */
export const Config: z<Config> = z.object({
  robotId: z.string().min(1).required(),
  promptText: z.string().min(1).required(),
  allow: z.array(z.string()),
  deny: z.array(z.string()).default([]),
  skills: z.array(z.string()).default([]),
}) as z<Config>

/**
 * Apply one robot composition to the preset scope. The preset scope is the
 * parent of every Agent that mounts it, so prompt sections and restrictions
 * registered here are inherited by each of those Agents.
 * @param ctx - preset-scope context the registry mounted this row under.
 * @param config - the robot's resolved mission, tool filter, and skills.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.systemPrompt.section({ name: 'robot:mission', order: -500, text: config.promptText })
  const { allow, deny } = config
  if (allow !== undefined && allow.length > 0) ctx.tools.restrict({ allow, deny })
  else if (deny.length > 0) ctx.tools.restrict({ deny })
  if (config.skills.length > 0) {
    const skills = ctx.get('skills')
    if (skills === undefined) {
      throw new Error(
        `robot ${config.robotId} selects skill${config.skills.length > 1 ? 's' : ''} `
        + `${config.skills.join(', ')}, but this deployment mounts no skill registry`,
      )
    }
    skills.restrict({ allow: [...config.skills] })
  }
}
