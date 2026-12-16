/**
 * Agent-preset child plugin that composes one robot. A robot runtime registers
 * a hidden preset whose single child row is this plugin with the robot's
 * resolved mission text, tool filter, and network policy. The row mounts the
 * robot capability baseline itself — file read/write/edit, the platform shell,
 * the web search and fetch tools when the specification allows network access,
 * the deployment skill catalog with its loader, and the question tool its
 * interview asks through — so a robot has those capabilities in every
 * deployment, whichever plane composes its other tools. It also contributes the
 * requirement interview every task starts with, and the capability ladder the
 * model follows when neither the configured skills nor the local catalog can
 * finish the task. Every Agent the preset mounts then reads the same
 * composition, whether the runtime created it for a run or a client resumed a
 * conversation.
 * @module @tomato/robot-agent
 */

import type { Context } from '@tomato/cordis'
import type { NetworkPolicy } from '@tomato/experimental-robot'
import z from '@tomato/schemastery'
import type {} from '@tomato/system-prompt'
import * as CommandGoal from '@tomato/command-goal'
import * as ToolAskUser from '@tomato/tool-ask-user'
import * as ToolBash from '@tomato/tool-bash'
import * as ToolFs from '@tomato/tool-fs'
import * as ToolFsSearch from '@tomato/tool-fs-search'
import * as ToolGoal from '@tomato/tool-goal'
import * as ToolPwsh from '@tomato/tool-pwsh'
import * as ToolSessionQuery from '@tomato/tool-session-query'
import * as ToolSkill from '@tomato/tool-skill'
import * as ToolSubagent from '@tomato/tool-subagent'
import * as ToolSubagentControl from '@tomato/tool-subagent-control'
import * as ToolTodo from '@tomato/tool-todo'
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
 * Prompt section carrying the requirement interview into the composition. It
 * reaches every robot in every deployment because the text is code, not a skill
 * file the catalog may omit, and it names the bundled `grilling` skill for a
 * robot whose catalog lists it.
 */
const CLARIFY_REQUIREMENTS_TEXT = [
  '## Clarifying the requirements',
  'Every task starts with the requirements, not the work. Settle them with the user before acting; when the session skill catalog lists `grilling`, load it with the `skill` tool and follow that method instead of this summary.',
  '',
  '- Ask one question at a time and wait for the answer. Several questions at once scatter the reply and bury the decision that matters.',
  '- Walk the decision tree in dependency order, so each answer decides the next question, and ask only what changes the work: the object, the deliverable, the limits, and what counts as done.',
  '- Ask through the `ask_user_question` tool when it is available, so each question renders as a form the user answers; ask in plain text when it reports that no one can answer.',
  '- Offer the answer you would choose with each question, so the user confirms or corrects a concrete proposal instead of starting from nothing.',
  '- Look facts up in the workspace, the robot specification, and the web. The decisions stay with the user.',
  '- Start only after the user confirms the requirement, then restate it in one short paragraph so the work can be checked against it.',
  '',
  'A task that already states its object, its deliverable, and its acceptance is clear: restate that understanding in one line and act, without interviewing.',
  '',
  'When nobody can answer — a scheduled or triggered run no one is watching — do not guess silently. Name each open question with the assumption you would have made for it, then do only the work those assumptions cannot spoil.',
].join('\n')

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
 * this platform, the web tools the network policy allows, the deployment skill
 * catalog with its loader, and — when the deployment mounts the question
 * service — the question tool. Mounting them inside the preset rather than reading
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
  // `glob` and `grep` ride the subprocess seam. A deployment without one keeps the
  // file tools and drops discovery instead of leaving a preset row that never starts.
  // This composition follows the shipped bundles' paging policy.
  ctx.inject(['subprocess'], (searchCtx) => {
    searchCtx.plugin(ToolFsSearch, { sampleOverCapGlobResults: false })
  })

  /* v8 ignore next -- a native Windows host runs the pwsh row; every POSIX host runs bash. */
  ctx.plugin(process.platform === 'win32' ? ToolPwsh : ToolBash, {})
  if (network !== 'none') ctx.plugin(ToolWeb, {})
  ctx.plugin(ToolSkill, {})
  // Prior-session search rides the deployment's session index, so a robot can
  // read what an earlier conversation in its workspace established. A deployment
  // without that index keeps the other baseline tools.
  ctx.inject(['sessionQuery', 'agents'], (historyCtx) => { historyCtx.plugin(ToolSessionQuery, {}) })
  // The question tool needs a human to answer it, so a deployment that mounts
  // no question service keeps the plain-text interview instead of an unusable row.
  ctx.inject(['userQuestions'], (questionsCtx) => { questionsCtx.plugin(ToolAskUser, {}) })
  // Persisted same-session goals and the human /goal command ride the host
  // goal domain; deployments without that service keep the other baseline tools.
  ctx.inject(['goals', 'agents'], (goalCtx) => {
    goalCtx.plugin(ToolGoal, {})
  })
  ctx.inject(['goals', 'commands'], (goalCmdCtx) => {
    goalCmdCtx.plugin(CommandGoal)
  })
  // Parallel task tracking rides the session projection service, matching the
  // standard preset's concurrent-work discipline for subagent fan-out.
  ctx.inject(['sessionProjections'], (todoCtx) => {
    todoCtx.plugin(ToolTodo, { allowParallelInProgress: true })
  })
  // Subagent delegation and control ride the host subagent registry. Each child
  // inherits this robot's hidden preset unless a provider overrides it.
  ctx.inject(['subagents', 'agents', 'sessionProjections'], (subagentCtx) => {
    subagentCtx.plugin(ToolSubagentControl, { interrupt: false })
    subagentCtx.plugin(ToolSubagent, {
      provider: 'spawn',
      toolName: 'subagent',
      modelSelection: true,
      modelDiscovery: true,
    })
    subagentCtx.plugin(ToolSubagent, {
      provider: 'fork',
      toolName: 'subagent_fork',
    })
  })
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
  ctx.systemPrompt.section({ name: 'robot:clarify-requirements', order: -490, text: CLARIFY_REQUIREMENTS_TEXT })
  ctx.systemPrompt.section({ name: 'robot:capability-ladder', order: -475, text: capabilityLadderText(config.network) })
  applyBaselineCapabilities(ctx, config.network)
  const { allow, deny } = config
  if (allow !== undefined && allow.length > 0) ctx.tools.restrict({ allow: [...allow], deny })
  else if (deny.length > 0) ctx.tools.restrict({ deny })
}
