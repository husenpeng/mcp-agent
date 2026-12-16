/**
 * Issue identity and lifecycle for the detector's durable worklist. Pure over
 * plain values: the same event sequence always yields the same rows, so the
 * rules below are exhausted by unit tests rather than by snapshots.
 *
 * A tool failure and a turn-ending anomaly share one identity space, because
 * a mechanic reads them from the same list: `<source>:<tool|turn>:<code|text>:<normalized detail>`.
 * The normalized detail separates causes that a structured code lumps
 * together (`INTERNAL`, `CAPABILITY_MISSING`) while collapsing the parts that
 * vary run to run (numbers, quoted names, paths, font families, setter names).
 * @module @tomato/evolve-detector/issues
 */

/** Where an issue signature came from: a failed tool, an interrupted turn, or a plugin's own run. */
export type IssueSource = 'tool' | 'turn' | 'runtime'

/**
 * Lifecycle of one issue row. `tracking` is the state before the recurrence
 * rule is satisfied — it exists so counts survive across Sessions instead of
 * being thrown away until a threshold is met. Only `open` and `regression` are
 * shown to a person. `fixed` and `ignored` are a person's verdicts through
 * `/evolve`: a later recurrence overturns `fixed` into `regression`, while
 * `ignored` keeps counting occurrences but never reopens.
 */
export type IssueState = 'tracking' | 'open' | 'fixed' | 'regression' | 'ignored'

/** One failure that contributes to an issue row. */
export interface IssueEvent {
  /** Tool that failed, or `''` for a turn-ending anomaly. */
  readonly tool: string
  /** Structured failure code when the failure carried one. */
  readonly code: string
  /** Failure text; the row keeps only its bounded normalized detail. */
  readonly message: string
  /** Where the failure came from. */
  readonly source: IssueSource
  /** Session the failure happened in. */
  readonly sessionId: string
  /** Turn the failure happened in. */
  readonly turn: number
  /** Workspace directory the Session ran in. */
  readonly workspacePath: string
  /** When the failure happened, in epoch milliseconds. */
  readonly at: number
  /** Whether one occurrence is enough to open the issue (turn-ending anomalies). */
  readonly anomaly: boolean
}

/** One issue row as a plugin record announces it. */
export interface IssueSummary {
  /** Global identity. */
  readonly signature: string
  /** Where the signature came from. */
  readonly source: IssueSource
  /** Tool that failed, or `''` for a turn-ending anomaly. */
  readonly tool: string
  /** Lifecycle state after the turn. */
  readonly state: IssueState
  /** Occurrences inside the window. */
  readonly count: number
}

/** The `turn/end` reason fields the anomaly rule reads. */
export interface TurnEndLike {
  /** Turn-end reason kind. */
  readonly kind: string
  /** Structured failure when the kind is `error`. */
  readonly error?: { readonly code?: string; readonly message?: string }
  /** Cancellation cause when the kind is `aborted`. */
  readonly reason?: { readonly kind?: string; readonly reason?: string }
}

/**
 * The issue a turn-ending anomaly contributes, or undefined when the turn
 * ended normally or the person cancelled it.
 * @param reason - the `turn/end` reason.
 * @returns structured code and message, or undefined.
 */
export function turnAnomalyOf(reason: TurnEndLike): { readonly code: string; readonly message: string } | undefined {
  switch (reason.kind) {
    case 'error':
      return { code: reason.error?.code ?? '', message: anomalyMessage('error', reason.error) }
    case 'max-tokens':
      return { code: 'MAX_TOKENS', message: anomalyMessage('max-tokens', undefined) }
    case 'orphaned':
      return { code: 'ORPHANED', message: anomalyMessage('orphaned', undefined) }
    case 'aborted':
      return reason.reason?.kind === 'hook'
        ? { code: 'ABORTED', message: anomalyMessage('aborted', { message: reason.reason.reason ?? '' }) }
        : undefined
    default:
      return undefined
  }
}

/** One durable issue row. */
export interface IssueRow {
  /** Global identity, shared across Sessions and workspaces. */
  readonly signature: string
  /** Where the signature came from. */
  readonly source: IssueSource
  /** Tool that failed, or `''` for a turn-ending anomaly. */
  readonly tool: string
  /** Structured failure code, or `''`. */
  readonly code: string
  /** Bounded normalized first line that separates causes inside one code. */
  readonly detail: string
  /** Lifecycle state. */
  readonly state: IssueState
  /** Occurrences inside the current window. */
  readonly count: number
  /** Sessions that hit the signature inside the current window, newest last. */
  readonly sessions: readonly string[]
  /** `session#turn` references, newest last. */
  readonly refs: readonly string[]
  /** Workspace directories that hit the signature. */
  readonly workspaces: readonly string[]
  /** Newest bounded failure message. */
  readonly lastMessage: string
  /** First occurrence inside the current window. */
  readonly firstSeen: number
  /** Newest occurrence. */
  readonly lastSeen: number
  /** Short human title the curator wrote, when it has written one. */
  readonly title?: string | undefined
  /** Suspected cause the curator wrote, when it has written one. */
  readonly suspectedCause?: string | undefined
  /** Suggested fix direction the curator wrote, when it has written one. */
  readonly suggestedFix?: string | undefined
  /** When the curator last rewrote the narrative. */
  readonly narrativeAt?: number | undefined
}

/** Row bounds the writer clips to before storing. */
export interface IssueBounds {
  /** Most session ids one row keeps. */
  readonly maxSessions: number
  /** Most `session#turn` references one row keeps. */
  readonly maxRefs: number
  /** Most workspace directories one row keeps. */
  readonly maxWorkspaces: number
  /** Most characters one stored message keeps. */
  readonly maxMessageChars: number
  /** Most characters one normalized detail keeps. */
  readonly maxDetailChars: number
}

const DEFAULT_BOUNDS: IssueBounds = {
  maxSessions: 20,
  maxRefs: 8,
  maxWorkspaces: 8,
  maxMessageChars: 300,
  maxDetailChars: 160,
}

/**
 * Collapse the parts of a failure message that vary run to run so that the
 * same cause keeps one identity. Two observed families get their own rule
 * because a longer family name would otherwise split the group: a missing
 * font and one Figma style setter both name the specific member.
 * @param message - failure message, usually the first line of a tool error.
 * @param maxChars - bound on the returned text.
 * @returns the normalized detail.
 */
export function normalizeIssueDetail(message: string, maxChars = DEFAULT_BOUNDS.maxDetailChars): string {
  const newline = message.indexOf('\n')
  const firstLine = newline === -1 ? message : message.slice(0, newline)
  const normalized = firstLine
    .replace(/^Font .+? could not be loaded/u, 'Font <font> could not be loaded')
    .replace(/\bin set_[A-Za-z0-9_]+:/gu, 'in set_<setter>:')
    .replace(/"[^"]*"/gu, '<name>')
    .replace(/'[^']*'/gu, '<name>')
    .replace(/(?:\/Users|~)\/[^\s,;)]+/gu, '<path>')
    .replace(/\b\d+(?:\.\d+)?\b/gu, '<n>')
    .replace(/\s+/gu, ' ')
    .trim()
  return normalized.slice(0, maxChars)
}

/**
 * Identity of one failure as an issue.
 * @param event - failure contributing to the row.
 * @returns the global signature.
 */
export function issueSignatureOf(event: IssueEvent): string {
  // A tool failure is scoped by the tool name; the other sources are scoped by
  // their own kind, so a runtime failure never merges into a turn anomaly.
  const scope = event.source === 'tool' ? event.tool.trim() : event.source
  const code = event.code.trim() === '' ? 'text' : event.code.trim()
  return `${event.source}:${scope}:${code}:${normalizeIssueDetail(event.message)}`
}

/**
 * Code-level origin of one issue row, for lines a tool or a model reads.
 * @param row - stored issue row.
 * @returns the tool name for a tool failure, or the source kind.
 */
function issueScope(row: IssueRow): string {
  return row.source === 'tool' ? row.tool : row.source
}

/**
 * Human-facing origin of one issue row, for the fix prompt a person reads.
 * @param row - stored issue row.
 * @returns the tool name for a tool failure, or the kind's Chinese label.
 */
export function issueSourceLabel(row: IssueRow): string {
  switch (row.source) {
    case 'tool': return row.tool
    case 'turn': return '轮次中断'
    case 'runtime':
      return '插件运行期'
  }
}

/**
 * Add one failure to a row, opening the issue once the recurrence rule is met.
 * A row older than the window starts over, so an issue fixed long ago does not
 * inherit a stale count. A recurrence after `fixed` is a regression; a
 * recurrence after `ignored` stays ignored while its count and references
 * keep updating.
 * @param row - the stored row, or undefined when this is the first occurrence.
 * @param event - the failure to record.
 * @param signature - identity from {@link issueSignatureOf}.
 * @param windowMs - recurrence window in milliseconds.
 * @param bounds - row bounds to clip to.
 * @returns the updated row, ready to store.
 */
export function applyIssueEvent(
  row: IssueRow | undefined,
  event: IssueEvent,
  signature: string,
  windowMs: number,
  bounds: IssueBounds = DEFAULT_BOUNDS,
): IssueRow {
  const reference = `${event.sessionId}#${String(event.turn)}`
  const fresh = row === undefined || event.at - row.lastSeen > windowMs
  if (fresh) {
    return {
      signature,
      source: event.source,
      tool: event.tool,
      code: event.code,
      detail: normalizeIssueDetail(event.message, bounds.maxDetailChars),
      state: event.anomaly ? 'open' : 'tracking',
      count: 1,
      sessions: [event.sessionId],
      refs: [reference],
      workspaces: [event.workspacePath],
      lastMessage: event.message.slice(0, bounds.maxMessageChars),
      firstSeen: event.at,
      lastSeen: event.at,
    }
  }
  const sessions = appendBounded(row.sessions, event.sessionId, bounds.maxSessions)
  const repeated = row.sessions.includes(event.sessionId)
  const reopened = row.state === 'fixed' ? 'regression' : undefined
  const opened = row.state === 'tracking' && (event.anomaly || sessions.length >= 2 || repeated) ? 'open' : undefined
  return {
    ...row,
    state: reopened ?? opened ?? row.state,
    count: row.count + 1,
    sessions,
    refs: appendBounded(row.refs, reference, bounds.maxRefs),
    workspaces: appendBounded(row.workspaces, event.workspacePath, bounds.maxWorkspaces),
    lastMessage: event.message.slice(0, bounds.maxMessageChars),
    lastSeen: event.at,
  }
}

/**
 * Append a value unless it is already present, dropping the oldest entry past
 * the bound.
 * @param values - current list, oldest first.
 * @param value - value to append.
 * @param max - most entries the list keeps.
 * @returns the new list.
 */
function appendBounded(values: readonly string[], value: string, max: number): readonly string[] {
  if (values.includes(value)) return values
  const next = [...values, value]
  return next.length > max ? next.slice(next.length - max) : next
}

/**
 * Whether a row is worth showing or injecting: `open` and `regression` only.
 * @param state - lifecycle state.
 * @returns true for the two visible states.
 */
export function issueVisible(state: IssueState): boolean {
  return state === 'open' || state === 'regression'
}

/**
 * One line for a person or a prompt: tool, code, detail, and recurrence. The
 * text around the data is Chinese; the tool name, the code, and the detail
 * are the row's own values.
 * @param row - stored issue row.
 * @returns the rendered line.
 */
export function renderIssueLine(row: IssueRow): string {
  const scope = issueScope(row)
  const code = row.code === '' ? '' : ` · ${row.code}`
  const state = row.state === 'regression' ? ' · 复发' : ''
  return `${scope}${code} · ${row.detail} · ${String(row.count)} 次 / ${String(row.sessions.length)} 个会话${state}`
}

/**
 * Lines describing the visible issues, for the curator's model request.
 * @param rows - issue rows of one workspace.
 * @param limit - most rows rendered.
 * @returns the input text, empty when no row is visible.
 */
export function renderIssueNarrativeInput(rows: readonly IssueRow[], limit: number): string {
  const visible = rows
    .filter(row => issueVisible(row.state))
    .sort((left, right) => right.count - left.count)
    .slice(0, limit)
  if (visible.length === 0) return ''
  const blocks = visible.map((row) => {
    const scope = issueScope(row)
    return [
      `signature: ${row.signature}`,
      `source: ${row.source} · tool: ${scope} · code: ${row.code === '' ? '-' : row.code}`,
      `detail: ${row.detail}`,
      `occurrences: ${String(row.count)} in ${String(row.sessions.length)} session(s)`,
      `last: ${row.lastMessage}`,
    ].join('\n')
  })
  return blocks.join('\n\n')
}

/**
 * Compact issue lines for a prompt section: one line per issue, tagged with
 * the directory name it was hit in.
 * @param rows - every issue row of the domain.
 * @param limit - most lines rendered.
 * @returns the section text, empty when no row is visible.
 */
export function renderIssuePromptLines(rows: readonly IssueRow[], limit: number): string {
  const visible = rows
    .filter(row => issueVisible(row.state))
    .sort((left, right) => right.count - left.count)
    .slice(0, limit)
  if (visible.length === 0) return ''
  return visible.map((row) => {
    const workspace = workspaceLabel(row.workspaces.at(-1))
    return `- [${workspace}] ${renderIssueLine(row)}${row.suggestedFix === undefined ? '' : ` → ${row.suggestedFix}`}`
  }).join('\n')
}

/**
 * The first user message of a fix Session: the issue as the detector and the
 * curator recorded it, then what the fix Session should do. The text is
 * Chinese because a person reads it in the composer before the Session starts.
 * @param row - the issue row to fix.
 * @param owner - repository that owns the fix, when the caller attributes it
 * away from the workspace the failure was observed in.
 * @returns the prompt text.
 */
export function renderFixPrompt(row: IssueRow, owner?: string): string {
  const lines = [
    '这是一条由系统自动整理的待修复 issue，请在它所属的工作区内定位根因并修复。',
    '',
    `签名：${row.signature}`,
    `来源工具：${issueSourceLabel(row)}`,
    `错误码：${row.code === '' ? '-' : row.code}`,
    `归一化详情：${row.detail}`,
    `最近一次错误消息：${row.lastMessage}`,
    `出现次数与会话数：${String(row.count)} 次 / ${String(row.sessions.length)} 个会话`,
    `记录引用：${row.refs.join(', ')}`,
  ]
  if (row.title !== undefined) lines.push(`标题：${row.title}`)
  if (row.suspectedCause !== undefined) lines.push(`疑似原因：${row.suspectedCause}`)
  if (row.suggestedFix !== undefined) lines.push(`建议修复：${row.suggestedFix}`)
  const workspace = owner ?? row.workspaces.at(-1) ?? '未知'
  lines.push(
    '',
    `请在该 issue 所属的工作区（${workspace}）定位根因并修复；修复后简述改动内容与验证方式。若以上信息不足以定位问题，请先说明还缺少哪些信息。`,
  )
  return lines.join('\n')
}

/**
 * Last directory name of a workspace path, for a compact prompt tag.
 * @param path - workspace directory, when the row names one.
 * @returns the directory name, or `-` when the path is absent or empty.
 */
function workspaceLabel(path: string | undefined): string {
  if (path === undefined) return '-'
  const trimmed = path.replace(/[\\/]+$/u, '')
  if (trimmed === '') return '-'
  // No trailing separator remains, so the text after the last one is the name.
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  return cut === -1 ? trimmed : trimmed.slice(cut + 1)
}

/**
 * Bound the newest failure message of a turn-ending anomaly, so a stored row
 * never carries a whole provider payload.
 * @param kind - turn-end reason kind.
 * @param error - structured failure when the reason carried one.
 * @param maxChars - bound on the returned text.
 * @returns the message to store.
 */
export function anomalyMessage(
  kind: string,
  error: { readonly message?: string } | undefined,
  maxChars = DEFAULT_BOUNDS.maxMessageChars,
): string {
  const message = error?.message?.trim()
  if (message !== undefined && message !== '') return message.slice(0, maxChars)
  return `turn ended: ${kind}`
}
