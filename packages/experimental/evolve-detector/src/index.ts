/**
 * Deterministic self-evolution signals. Records what a finished turn proved
 * without asking a model: which failure signatures repeated without any
 * success on their targets, which skills the turn loaded, and how the calls
 * after each load fared. `/evolve scan` shows the first for the current
 * workspace; the second and third feed the second phase's curation and
 * retirement, so the rows exist before that phase starts.
 *
 * Nothing here writes a skill, a rule, or a memory record; the package is the
 * detector half of the split and stays free of model calls.
 * @module @tomato/evolve-detector
 */

import type { Context } from '@tomato/cordis'
import z from '@tomato/schemastery'
import { CommandDefinitionId } from '@tomato/commands/brand'
import type {} from '@tomato/commands'
import type {} from '@tomato/session/types'
import { appendPluginRecord } from '@tomato/session'
import type { Session } from '@tomato/session'
import { failureSignatureOf } from '@tomato/experimental-tool-memory'
import type { KvTable } from '@tomato/storage-domain'
import type { PostToolDecision, ToolExecutionResult } from '@tomato/tools'
import { scanUnresolved } from './detect.ts'
import { aggregateTurn, totalsOf } from './stats.ts'
import { EVOLVE_ROW_BOUNDS, evolveDomain, skillStatsKey, unresolvedKey } from './storage.ts'
import type { SkillStatsRow, UnresolvedRow } from './storage.ts'
import type { DetectorCall, SkillLoad, SkillTurnOutcome, UnresolvedFailure } from './types.ts'
export type { DetectorCall, SkillLoad, SkillTurnOutcome, UnresolvedFailure, UnresolvedScan } from './types.ts'
export { scanUnresolved } from './detect.ts'
export { aggregateTurn, totalsOf } from './stats.ts'
export type { SkillTotals, TurnCall } from './stats.ts'
export { EVOLVE_DOMAIN_NAME, EVOLVE_ROW_BOUNDS, evolveDomain, keySegment, skillStatsKey, unresolvedKey } from './storage.ts'
export type { SkillStatsRow, UnresolvedRow } from './storage.ts'

/** Plugin record announcing the unresolved signatures a finished turn left. */
export const PLUGIN_RECORD_UNRESOLVED = 'plugin:evolve-detector/unresolved'

/** Plugin record listing the per-skill outcomes a finished turn produced. */
export const PLUGIN_RECORD_SKILL_OUTCOMES = 'plugin:evolve-detector/skill-outcomes'

/** Session events the detector reads, narrowed from the merge-extensible map. */
interface TurnStartEvent { readonly type: 'turn/start'; readonly data: { readonly turn: number } }
interface TurnEndEvent { readonly type: 'turn/end'; readonly data: { readonly turn: number; readonly reason: { readonly kind: string } } }

/** Cordis identity used by Loader diagnostics. */
export const name = 'evolve-detector'

/** Host services the detector reads. */
export const inject = ['tools', 'agents', 'storageDomain', 'commands']

/** Default failures one signature needs before it counts as unresolved. */
export const DEFAULT_UNRESOLVED_THRESHOLD = 2

/** Default most unresolved signatures one Session keeps. */
export const DEFAULT_MAX_UNRESOLVED_PER_SESSION = 20

/** Default most calls one turn buffers before the detector stops recording. */
export const DEFAULT_MAX_CALLS_PER_TURN = 2000

/** Deployment-owned detector bounds. */
export interface Config {
  /** Failures one signature needs inside one Session before it counts as unresolved. Defaults to 2. */
  unresolvedThreshold?: number
  /** Most unresolved signatures one Session keeps; the rest are dropped oldest-first. Defaults to 20. */
  maxUnresolvedPerSession?: number
  /** Most tool calls one turn buffers; a longer turn stops recording further calls. Defaults to 2000. */
  maxCallsPerTurn?: number
}

/** Schemastery config for Loader defaults and generated configuration docs. */
export const Config: z<Config> = z.object({
  unresolvedThreshold: z.number().step(1).min(1).default(DEFAULT_UNRESOLVED_THRESHOLD),
  maxUnresolvedPerSession: z.number().step(1).min(1).default(DEFAULT_MAX_UNRESOLVED_PER_SESSION),
  maxCallsPerTurn: z.number().step(1).min(1).default(DEFAULT_MAX_CALLS_PER_TURN),
})

interface ResolvedConfig {
  readonly unresolvedThreshold: number
  readonly maxUnresolvedPerSession: number
  readonly maxCallsPerTurn: number
}

/** One turn's buffered calls and skill loads, kept per Session until the turn ends. */
interface TurnState {
  readonly turn: number
  readonly calls: DetectorCall[]
  readonly loads: SkillLoad[]
}

/** The two tables the detector writes, typed by the domain spec. */
interface DetectorTables {
  readonly unresolved: KvTable<string, UnresolvedRow>
  readonly stats: KvTable<string, SkillStatsRow>
}

declare module '@tomato/session/types' {
  interface PluginRecordMap {
    /** Failure signatures a finished turn saw repeat without any success on their targets. */
    'plugin:evolve-detector/unresolved': { session: string; unresolved: readonly UnresolvedFailure[] }
    /** Per-skill call counts and failures for the skills a finished turn loaded. */
    'plugin:evolve-detector/skill-outcomes': { session: string; outcomes: readonly SkillTurnOutcome[] }
  }
}

/**
 * Resolve the plugin config into fixed numbers. The Loader applies `Config`
 * before `apply`; a direct mount may pass an empty object, so every missing
 * field falls back to its default.
 * @param config - validated plugin config.
 * @returns the three bounds as numbers.
 */
function resolveConfig(config: Config): ResolvedConfig {
  return {
    unresolvedThreshold: config.unresolvedThreshold ?? DEFAULT_UNRESOLVED_THRESHOLD,
    maxUnresolvedPerSession: config.maxUnresolvedPerSession ?? DEFAULT_MAX_UNRESOLVED_PER_SESSION,
    maxCallsPerTurn: config.maxCallsPerTurn ?? DEFAULT_MAX_CALLS_PER_TURN,
  }
}

/**
 * The target a call aimed at, read from the argument field tools use for
 * their primary object; the JSON of the arguments when none is present.
 * @param args - raw tool arguments.
 * @returns a bounded target identity.
 */
function callTarget(args: unknown): string {
  if (typeof args === 'object' && args !== null) {
    for (const field of ['file_path', 'path', 'command', 'pattern', 'url', 'id']) {
      const value = (args as Record<string, unknown>)[field]
      if (typeof value === 'string' && value.trim() !== '') return value.trim().slice(0, 200)
    }
  }
  return JSON.stringify(args ?? null).slice(0, 200)
}

/**
 * The failure a tool result carries, or undefined for a success or a
 * cancellation: an aborted call says nothing about its signature.
 * @param result - the finished call's result.
 * @returns message and optional code, or undefined.
 */
function failureOf(result: Readonly<ToolExecutionResult>): { readonly message: string; readonly code?: string } | undefined {
  if (!result.isError) return undefined
  const code = result.error.info?.code
  if (code === 'ABORTED' || code === 'ABORTED_BEFORE_DISPATCH') return undefined
  return { message: result.error.message, ...code === undefined ? {} : { code } }
}

/**
 * The skill name a successful `skill` call loaded, when its arguments name one.
 * @param args - raw arguments of the `skill` call.
 * @returns the skill name, or undefined.
 */
function skillNameOf(args: unknown): string | undefined {
  const name = typeof args === 'object' && args !== null ? (args as { name?: unknown }).name : undefined
  return typeof name === 'string' && name !== '' ? name : undefined
}

/**
 * Attach the detector to this deployment.
 * @param ctx - host context supplying tools, agents, projections, the domain facility, and commands.
 * @param config - validated bounds; a direct mount may pass an empty object.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const resolved = resolveConfig(config)
  const turns = new Map<string, TurnState>()
  // `storageDomain` is a declared injection, so the Loader has it ready
  // before this apply runs; awaiting the open here makes the tables visible
  // to the first turn instead of racing it.
  const domain = await ctx.storageDomain.open(evolveDomain)
  const tables: DetectorTables = { unresolved: domain.table('unresolved'), stats: domain.table('skill_stats') }
  ctx.effect(() => () => domain.close(), 'evolve-detector.domain')

  ctx.on('session/event', (session: Session, event) => {
    if (event.type === 'turn/start') {
      turns.set(session.id, { turn: (event as TurnStartEvent).data.turn, calls: [], loads: [] })
      return
    }
    if (event.type !== 'turn/end') return
    const state = turns.get(session.id)
    turns.delete(session.id)
    if (state === undefined || state.calls.length === 0) return
    void finishTurn(session, state, (event as TurnEndEvent).data.reason.kind)
  })

  ctx.on('tools/post-execute', async (exec, result, next): Promise<PostToolDecision> => {
    const decision = await next()
    if (exec.agent === undefined || exec.parent !== undefined) return decision
    const state = turns.get(exec.agent.session.id)
    if (state === undefined || state.calls.length >= resolved.maxCallsPerTurn) return decision
    const failure = failureOf(result)
    state.calls.push({
      tool: exec.name,
      target: callTarget(exec.arguments),
      failed: failure !== undefined,
      signature: failure === undefined ? '' : failureSignatureOf({ tool: exec.name, message: failure.message, ...failure.code === undefined ? {} : { code: failure.code } }).id,
      message: failure?.message ?? '',
    })
    if (exec.name === 'skill' && !result.isError) {
      const skill = skillNameOf(exec.arguments)
      if (skill !== undefined) {
        state.loads.push({ skill, sessionId: exec.agent.session.id, turn: state.turn, index: state.calls.length - 1 })
      }
    }
    return decision
  })

  ctx.on('agent/disposed', ({ agent }) => {
    turns.delete(agent.session.id)
  })

  /**
   * Run both aggregations for a finished turn, record what it proved in the
   * Session log, then persist the rows. A storage failure is logged, not
   * surfaced: the rows are rebuildable from the log the record already holds.
   * @param session - Session whose turn ended.
   * @param state - the turn's buffered calls and loads.
   * @param reason - how the turn ended.
   */
  async function finishTurn(session: Session, state: TurnState, reason: string): Promise<void> {
    // The turn/end append is still publishing when this listener runs; yield
    // so the records below never reenter it.
    await Promise.resolve()
    const aborted = reason === 'aborted'
    const scan = scanUnresolved(state.calls, resolved.unresolvedThreshold, resolved.maxUnresolvedPerSession)
    const outcomes = aggregateTurn(state.loads, state.calls.map((call, index) => ({ index, failed: call.failed })), aborted)
    if (scan.unresolved.length > 0) {
      appendPluginRecord(session, PLUGIN_RECORD_UNRESOLVED, { session: session.id, unresolved: scan.unresolved })
    }
    if (outcomes.length > 0) appendPluginRecord(session, PLUGIN_RECORD_SKILL_OUTCOMES, { session: session.id, outcomes })
    if (scan.unresolved.length === 0 && outcomes.length === 0) return
    const workspacePath = session.header.cwd ?? ''
    const now = Date.now()
    try {
      for (const group of scan.unresolved) {
        await tables.unresolved.put(unresolvedKey(session.id, group.signature), {
          sessionId: session.id,
          workspacePath,
          signature: group.signature,
          tool: group.tool,
          targets: group.targets.slice(0, EVOLVE_ROW_BOUNDS.maxTargets),
          count: group.count,
          lastMessage: group.lastMessage.slice(0, EVOLVE_ROW_BOUNDS.maxMessageChars),
          recordedAt: now,
        })
      }
      for (const outcome of outcomes) {
        await tables.stats.put(skillStatsKey(session.id, outcome.turn, outcome.skill), {
          skill: outcome.skill,
          sessionId: outcome.sessionId,
          turn: outcome.turn,
          toolCalls: outcome.toolCalls,
          failures: outcome.failures,
          aborted: outcome.aborted,
          recordedAt: now,
        })
      }
    } catch (error: unknown) {
      ctx.logger.warn(`evolve-detector: persisting turn ${String(state.turn)} signals failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  ctx.commands.register({
    definitionId: CommandDefinitionId('@tomato/evolve-detector'),
    name: 'evolve',
    description: 'Show the failure signatures that repeated without a fix in this workspace, and the per-skill outcome totals',
    input: { hint: '[scan|skills]' },
    handler: invocation => runCommand(invocation.agent.session.header.cwd ?? '', invocation.rawInput.trim()),
  })

  /**
   * Render one `/evolve` subcommand from the stored rows.
   * @param workspace - the calling Session's workspace directory; empty reads every workspace.
   * @param input - subcommand text; anything but `skills` renders the scan.
   * @returns the command result.
   */
  function runCommand(workspace: string, input: string): { kind: 'success'; text: string } | { kind: 'error'; text: string } {
    if (input === 'skills') {
      const rows: SkillTurnOutcome[] = [...tables.stats.entries()].map(([, row]) => ({ ...row }))
      const totals = totalsOf(rows)
      if (totals.size === 0) return { kind: 'success', text: 'No skill loads recorded yet.' }
      const lines = ['Skill outcome totals (loads · tool calls · failures · aborted turns):']
      for (const [skill, entry] of [...totals.entries()].sort((left, right) => right[1].loads - left[1].loads)) {
        lines.push(`- ${skill}: ${entry.loads} · ${entry.toolCalls} · ${entry.failures} · ${entry.aborted}`)
      }
      return { kind: 'success', text: lines.join('\n') }
    }
    const bySignature = new Map<string, { tool: string; count: number; sessions: Set<string>; lastMessage: string }>()
    for (const [, row] of tables.unresolved.entries()) {
      if (workspace !== '' && row.workspacePath !== workspace) continue
      const entry = bySignature.get(row.signature)
      if (entry === undefined) {
        bySignature.set(row.signature, {
          tool: row.tool, count: row.count, sessions: new Set([row.sessionId]), lastMessage: row.lastMessage,
        })
      }
      else {
        entry.count += row.count
        entry.sessions.add(row.sessionId)
        entry.lastMessage = row.lastMessage
      }
    }
    if (bySignature.size === 0) return { kind: 'success', text: 'No unresolved repeated failures recorded in this workspace.' }
    const lines = [`Unresolved repeated failures in ${workspace === '' ? 'every workspace' : workspace} (sessions · failures):`]
    for (const [signature, entry] of [...bySignature.entries()].sort((left, right) => right[1].count - left[1].count)) {
      lines.push(`- ${entry.tool} · ${signature} · ${entry.sessions.size} sessions · ${entry.count} failures`)
      lines.push(`  last: ${entry.lastMessage}`)
    }
    return { kind: 'success', text: lines.join('\n') }
  }
}
