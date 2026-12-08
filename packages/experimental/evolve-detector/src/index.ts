/**
 * Deterministic self-evolution signals. Records what a finished turn proved
 * without asking a model: which failure signatures repeated without any
 * success on their targets, which skills the turn loaded, and how the calls
 * after each load fared. The same listener folds every failure and every
 * turn-ending anomaly into a cross-Session issue row, so a failure that never
 * repeats inside one Session still surfaces when it recurs in another.
 * `/evolve scan` shows the first for the current workspace; the second and
 * third feed the second phase's curation and retirement, so the rows exist
 * before that phase starts.
 *
 * Nothing here writes a skill, a rule, or a memory record; the package is the
 * detector half of the split and stays free of model calls.
 * @module @tomato/evolve-detector
 */

import type { Context } from '@tomato/cordis'
import z from '@tomato/schemastery'
import type {} from '@tomato/session/types'
import { appendPluginRecord } from '@tomato/session'
import type { Session } from '@tomato/session'
import { failureSignatureOf } from '@tomato/experimental-tool-memory'
import type { KvTable } from '@tomato/storage-domain'
import type { PostToolDecision, ToolExecutionResult } from '@tomato/tools'
import { scanUnresolved } from './detect.ts'
import { applyIssueEvent, issueSignatureOf, issueVisible, renderIssueLine, turnAnomalyOf } from './issues.ts'
import type { IssueEvent, IssueRow, IssueSummary } from './issues.ts'
import { aggregateTurn, totalsOf } from './stats.ts'
import { EVOLVE_ROW_BOUNDS, evolveDomain, issueKey, skillStatsKey, unresolvedKey } from './storage.ts'
import type { SkillStatsRow, UnresolvedRow } from './storage.ts'
import type { DetectorCall, SkillLoad, SkillTurnOutcome, UnresolvedFailure } from './types.ts'
export type { DetectorCall, SkillLoad, SkillTurnOutcome, UnresolvedFailure, UnresolvedScan } from './types.ts'
export {
  anomalyMessage, applyIssueEvent, issueSignatureOf, issueVisible, normalizeIssueDetail, renderFixPrompt, renderIssueLine,
  renderIssueNarrativeInput, renderIssuePromptLines, turnAnomalyOf,
} from './issues.ts'
export type { IssueBounds, IssueEvent, IssueRow, IssueSource, IssueState, IssueSummary, TurnEndLike } from './issues.ts'
export { scanUnresolved } from './detect.ts'
export { aggregateTurn, totalsOf } from './stats.ts'
export type { SkillTotals, TurnCall } from './stats.ts'
export { EVOLVE_DOMAIN_NAME, EVOLVE_ROW_BOUNDS, evolveDomain, issueKey, keySegment, skillStatsKey, unresolvedKey } from './storage.ts'
export type { SkillStatsRow, UnresolvedRow } from './storage.ts'

/** Plugin record announcing the unresolved signatures a finished turn left. */
export const PLUGIN_RECORD_UNRESOLVED = 'plugin:evolve-detector/unresolved'

/** Plugin record listing the per-skill outcomes a finished turn produced. */
export const PLUGIN_RECORD_SKILL_OUTCOMES = 'plugin:evolve-detector/skill-outcomes'

/** Plugin record announcing the issues a finished turn opened or moved. */
export const PLUGIN_RECORD_ISSUES = 'plugin:evolve-detector/issues'

/** Session events the detector reads, narrowed from the merge-extensible map. */
interface TurnStartEvent { readonly type: 'turn/start'; readonly data: { readonly turn: number } }
interface TurnEndEvent {
  readonly type: 'turn/end'
  readonly data: {
    readonly turn: number
    readonly reason: {
      readonly kind: string
      readonly error?: { readonly code?: string; readonly message?: string }
      readonly reason?: { readonly kind?: string; readonly reason?: string }
    }
  }
}

/** Cordis identity used by Loader diagnostics. */
export const name = 'evolve-detector'

/** Host services the detector reads. */
export const inject = ['tools', 'agents', 'storageDomain']

/** Default failures one signature needs before it counts as unresolved. */
export const DEFAULT_UNRESOLVED_THRESHOLD = 2

/** Default most unresolved signatures one Session keeps. */
export const DEFAULT_MAX_UNRESOLVED_PER_SESSION = 20

/** Default most calls one turn buffers before the detector stops recording. */
export const DEFAULT_MAX_CALLS_PER_TURN = 2000

/** Default recurrence window for one issue, in hours. */
export const DEFAULT_ISSUE_WINDOW_HOURS = 336

/** Default most issue rows one turn writes. */
export const DEFAULT_MAX_ISSUES_PER_TURN = 30

/** Deployment-owned detector bounds. */
export interface Config {
  /** Failures one signature needs inside one Session before it counts as unresolved. Defaults to 2. */
  unresolvedThreshold?: number
  /** Most unresolved signatures one Session keeps; the rest are dropped oldest-first. Defaults to 20. */
  maxUnresolvedPerSession?: number
  /** Most tool calls one turn buffers; a longer turn stops recording further calls. Defaults to 2000. */
  maxCallsPerTurn?: number
  /** Hours a row's occurrence count stays current before the row starts over. Defaults to 336. */
  issueWindowHours?: number
  /** Most issue rows one turn writes; the rest are dropped newest-first. Defaults to 30. */
  maxIssuesPerTurn?: number
}

/** Schemastery config for Loader defaults and generated configuration docs. */
export const Config: z<Config> = z.object({
  unresolvedThreshold: z.number().step(1).min(1).default(DEFAULT_UNRESOLVED_THRESHOLD),
  maxUnresolvedPerSession: z.number().step(1).min(1).default(DEFAULT_MAX_UNRESOLVED_PER_SESSION),
  maxCallsPerTurn: z.number().step(1).min(1).default(DEFAULT_MAX_CALLS_PER_TURN),
  issueWindowHours: z.number().min(1).default(DEFAULT_ISSUE_WINDOW_HOURS),
  maxIssuesPerTurn: z.number().step(1).min(1).default(DEFAULT_MAX_ISSUES_PER_TURN),
})

interface ResolvedConfig {
  readonly unresolvedThreshold: number
  readonly maxUnresolvedPerSession: number
  readonly maxCallsPerTurn: number
  readonly issueWindowHours: number
  readonly maxIssuesPerTurn: number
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
  readonly issues: KvTable<string, IssueRow>
}

declare module '@tomato/session/types' {
  interface PluginRecordMap {
    /** Failure signatures a finished turn saw repeat without any success on their targets. */
    'plugin:evolve-detector/unresolved': { session: string; unresolved: readonly UnresolvedFailure[] }
    /** Per-skill call counts and failures for the skills a finished turn loaded. */
    'plugin:evolve-detector/skill-outcomes': { session: string; outcomes: readonly SkillTurnOutcome[] }
    /** Issue rows a finished turn opened or moved into regression. */
    'plugin:evolve-detector/issues': { session: string; issues: readonly IssueSummary[] }
  }
}

/**
 * Resolve the plugin config into fixed numbers. The Loader applies `Config`
 * before `apply`; a direct mount may pass an empty object, so every missing
 * field falls back to its default.
 * @param config - validated plugin config.
 * @returns the bounds as numbers.
 */
function resolveConfig(config: Config): ResolvedConfig {
  return {
    unresolvedThreshold: config.unresolvedThreshold ?? DEFAULT_UNRESOLVED_THRESHOLD,
    maxUnresolvedPerSession: config.maxUnresolvedPerSession ?? DEFAULT_MAX_UNRESOLVED_PER_SESSION,
    maxCallsPerTurn: config.maxCallsPerTurn ?? DEFAULT_MAX_CALLS_PER_TURN,
    issueWindowHours: config.issueWindowHours ?? DEFAULT_ISSUE_WINDOW_HOURS,
    maxIssuesPerTurn: config.maxIssuesPerTurn ?? DEFAULT_MAX_ISSUES_PER_TURN,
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
 * @param ctx - host context supplying tools, agents, and the domain facility.
 * @param config - validated bounds; a direct mount may pass an empty object.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const resolved = resolveConfig(config)
  const turns = new Map<string, TurnState>()
  // `storageDomain` is a declared injection, so the Loader has it ready
  // before this apply runs; awaiting the open here makes the tables visible
  // to the first turn instead of racing it.
  const domain = await ctx.storageDomain.open(evolveDomain)
  const tables: DetectorTables = {
    unresolved: domain.table('unresolved'),
    stats: domain.table('skill_stats'),
    issues: domain.table('issues'),
  }
  ctx.effect(() => () => domain.close(), 'evolve-detector.domain')

  ctx.on('session/event', (session: Session, event) => {
    if (event.type === 'turn/start') {
      turns.set(session.id, { turn: (event as TurnStartEvent).data.turn, calls: [], loads: [] })
      return
    }
    if (event.type !== 'turn/end') return
    const state = turns.get(session.id)
    turns.delete(session.id)
    const reason = (event as TurnEndEvent).data.reason
    // A turn that failed before its first tool call still carries an issue.
    if (state === undefined || (state.calls.length === 0 && turnAnomalyOf(reason) === undefined)) return
    void finishTurn(session, state, reason)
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
  async function finishTurn(session: Session, state: TurnState, reason: TurnEndEvent['data']['reason']): Promise<void> {
    // The turn/end append is still publishing when this listener runs; yield
    // so the records below never reenter it.
    await Promise.resolve()
    const aborted = reason.kind === 'aborted'
    const scan = scanUnresolved(state.calls, resolved.unresolvedThreshold, resolved.maxUnresolvedPerSession)
    const outcomes = aggregateTurn(state.loads, state.calls.map((call, index) => ({ index, failed: call.failed })), aborted)
    const workspacePath = session.header.cwd ?? ''
    const now = Date.now()
    const issueEvents = collectIssueEvents(state, session, reason, workspacePath, now, resolved.maxIssuesPerTurn)
    if (scan.unresolved.length > 0) {
      appendPluginRecord(session, PLUGIN_RECORD_UNRESOLVED, { session: session.id, unresolved: scan.unresolved })
    }
    if (outcomes.length > 0) appendPluginRecord(session, PLUGIN_RECORD_SKILL_OUTCOMES, { session: session.id, outcomes })
    if (scan.unresolved.length === 0 && outcomes.length === 0 && issueEvents.length === 0) return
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
      const summaries = await recordIssues(tables, issueEvents, resolved.issueWindowHours * 3_600_000, resolved.maxIssuesPerTurn)
      if (summaries.length > 0) {
        appendPluginRecord(session, PLUGIN_RECORD_ISSUES, { session: session.id, issues: summaries })
      }
    } catch (error: unknown) {
      ctx.logger.warn(`evolve-detector: persisting turn ${String(state.turn)} signals failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

}

/**
 * The issue events one finished turn contributes: every failed call, plus the
 * turn-ending anomaly when the turn failed rather than finished or was
 * cancelled by a hook. Bounded newest-first by the configured cap.
 * @param state - the turn's buffered calls.
 * @param session - Session whose turn ended.
 * @param reason - the `turn/end` reason.
 * @param workspacePath - the Session's workspace directory.
 * @param at - time to stamp on every event.
 * @param maxEvents - most events one turn contributes.
 * @returns the collected events, oldest first.
 */
function collectIssueEvents(
  state: TurnState,
  session: Session,
  reason: TurnEndEvent['data']['reason'],
  workspacePath: string,
  at: number,
  maxEvents: number,
): IssueEvent[] {
  const events: IssueEvent[] = []
  for (const call of state.calls) {
    if (!call.failed) continue
    events.push({
      tool: call.tool,
      code: call.signature.startsWith('code:') ? call.signature.slice(5) : '',
      message: call.message,
      source: 'tool',
      sessionId: session.id,
      turn: state.turn,
      workspacePath,
      at,
      anomaly: false,
    })
  }
  const anomaly = turnAnomalyOf(reason)
  if (anomaly !== undefined) {
    events.push({
      tool: '',
      code: anomaly.code,
      message: anomaly.message,
      source: 'turn',
      sessionId: session.id,
      turn: state.turn,
      workspacePath,
      at,
      anomaly: true,
    })
  }
  return events.length > maxEvents ? events.slice(events.length - maxEvents) : events
}

/**
 * Fold this turn's events into the global issue rows and return the rows that
 * are visible to a person after the update.
 * @param tables - the detector's tables.
 * @param events - issue events of one finished turn.
 * @param windowMs - recurrence window in milliseconds.
 * @param maxSummaries - most summaries the record carries.
 * @returns summaries of the visible rows this turn touched, last occurrence first.
 */
async function recordIssues(
  tables: DetectorTables,
  events: readonly IssueEvent[],
  windowMs: number,
  maxSummaries: number,
): Promise<IssueSummary[]> {
  const touched = new Map<string, IssueSummary>()
  for (const event of events) {
    const signature = issueSignatureOf(event)
    const key = issueKey(signature)
    const next = applyIssueEvent(tables.issues.get(key), event, signature, windowMs, EVOLVE_ROW_BOUNDS)
    await tables.issues.put(key, next)
    if (!issueVisible(next.state)) continue
    touched.set(signature, {
      signature,
      source: next.source,
      tool: next.tool,
      state: next.state,
      count: next.count,
    })
  }
  return [...touched.values()].slice(0, maxSummaries)
}

/**
 * Render the issue list: the open and regressed rows of one workspace. The
 * text around the data is Chinese, for a person reading `/evolve issues`.
 * @param rows - every issue row of the domain.
 * @param workspace - the calling Session's workspace directory; empty reads every workspace.
 * @param limit - most rows the text lists.
 * @returns the command text.
 */
export function renderIssues(rows: readonly IssueRow[], workspace: string, limit = 10): string {
  const visible = rows
    .filter(row => issueVisible(row.state))
    .filter(row => workspace === '' || row.workspaces.includes(workspace))
    .sort((left, right) => right.lastSeen - left.lastSeen)
    .slice(0, limit)
  if (visible.length === 0) return '暂无待修复 issue。'
  return [
    `待修复 issue（${workspace === '' ? '全部工作区' : `工作区 ${workspace}`}）：`,
    ...visible.map(row => `- ${renderIssueLine(row)}`),
  ].join('\n')
}

/**
 * Render `/evolve scan` text from the stored unresolved rows. The text around
 * the data is Chinese, for a person reading the command.
 * @param rows - every unresolved row of the domain.
 * @param workspace - the calling Session's workspace directory; empty reads every workspace.
 * @returns the command text.
 */
export function renderScan(rows: readonly UnresolvedRow[], workspace: string): string {
  const bySignature = new Map<string, { tool: string; count: number; sessions: Set<string>; lastMessage: string }>()
  for (const row of rows) {
    if (workspace !== '' && row.workspacePath !== workspace) continue
    const entry = bySignature.get(row.signature)
    if (entry === undefined) {
      bySignature.set(row.signature, {
        tool: row.tool, count: row.count, sessions: new Set([row.sessionId]), lastMessage: row.lastMessage,
      })
    } else {
      entry.count += row.count
      entry.sessions.add(row.sessionId)
      entry.lastMessage = row.lastMessage
    }
  }
  if (bySignature.size === 0) return '该工作区暂无重复失败记录。'
  const title = workspace === '' ? '全部工作区的重复失败（会话数 · 失败次数）：' : `工作区 ${workspace} 的重复失败（会话数 · 失败次数）：`
  const lines = [title]
  for (const [signature, entry] of [...bySignature.entries()].sort((left, right) => right[1].count - left[1].count)) {
    lines.push(`- ${entry.tool} · ${signature} · ${String(entry.sessions.size)} 个会话 · ${String(entry.count)} 次失败`)
    lines.push(`  最近：${entry.lastMessage}`)
  }
  return lines.join('\n')
}

/**
 * Render `/evolve skills` text from the stored outcome rows. The text around
 * the data is Chinese, for a person reading the command.
 * @param rows - every skill outcome row of the domain.
 * @returns the command text.
 */
export function renderSkillTotals(rows: readonly SkillTurnOutcome[]): string {
  const totals = totalsOf(rows)
  if (totals.size === 0) return '暂无 skill 加载记录。'
  const lines = ['skill 效果总计（加载次数 · 工具调用数 · 失败次数 · 中断轮次数）：']
  for (const [skill, entry] of [...totals.entries()].sort((left, right) => right[1].loads - left[1].loads)) {
    lines.push(`- ${skill}: ${entry.loads} · ${entry.toolCalls} · ${entry.failures} · ${entry.aborted}`)
  }
  return lines.join('\n')
}
