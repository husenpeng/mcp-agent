/**
 * Model-driven curation of what the detector recorded. While no turn is in
 * flight, one bounded request turns the unresolved signatures of the calling
 * Session's workspace into skill operations — add, edit, upvote, downvote —
 * applied under the user skill root as candidates a person accepts or
 * dismisses through `/evolve`. On a slower cadence the same idle window
 * rewrites the user profile from the window's Sessions. Every run is recorded
 * in the Session log that triggered it, so what a run saw and did is
 * reconstructable.
 * @module @tomato/evolve-curator
 */

import { Context, Service } from '@tomato/cordis'
import type { Volatile } from '@tomato/cordis'
import { CommandDefinitionId } from '@tomato/commands/brand'
import { readFileSync } from 'node:fs'
import { mkdir as mkdirAsync, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { appendPluginRecord } from '@tomato/session'
import type { Session, SessionEvent } from '@tomato/session'
import { BlockAssembler, createUserMessage } from '@tomato/llm'
import type { Message } from '@tomato/llm'
import type {} from '@tomato/commands'
import type {} from '@tomato/experimental-memory'
import type {} from '@tomato/session-query'
import type {} from '@tomato/system-prompt'
import { deadline } from '@tomato/timeout'
import {
  DEFAULT_ISSUE_WINDOW_HOURS, EVOLVE_DOMAIN_NAME, EVOLVE_ROW_BOUNDS, applyIssueEvent, issueKey, issueSignatureOf,
  issueVisible, renderIssueLine, renderIssueNarrativeInput, renderIssuePromptLines, renderScan, renderSkillTotals,
} from '@tomato/evolve-detector'
import type { IssueEvent, IssueRow, SkillStatsRow, UnresolvedRow } from '@tomato/evolve-detector'
import z from '@tomato/schemastery'
import { resolveTomatoHome } from '@tomato/home-paths'
import { applyPlan, listSkills, writeAtomic } from './apply.ts'
import { CURATE_SYSTEM, DEFAULT_MAX_PLAN_OPS, parseCuratePlan, renderCurateInput, validatePlan } from './plan.ts'
import {
  PROFILE_FILE, PROFILE_SYSTEM, isPlaceholderProfile, profileRejection, renderCoreProfileFromMemories, unfence,
} from './profile.ts'
import type { ProfileMemoryEntry } from './profile.ts'
import { ISSUES_SYSTEM, ISSUE_SECTION_HEADER, parseIssuesReply } from './issue-narrative.ts'
import { DEFAULT_MAX_GENERAL, parseSkillText, renderSkillFile, skillPath } from './skill-files.ts'
import type { AnnouncedSkill, CurateOp, CurateOutcome, CurateRunRecord, OpResult, ProfileRunRecord, SkillFile, SkillOrigin } from './types.ts'

declare module '@tomato/cordis' {
  interface Context {
    evolveCurator: EvolveCuratorService
  }
}

declare module '@tomato/llm' {
  interface LlmRequestPurposeMap {
    'evolve-curator': true
  }
  interface MessageSourceMap {
    /** Curation or profile request input; never part of a conversation surface.
     * @persistenceAttribution
     */
    'evolve-curator': { kind: 'evolve-curator' } & import('@tomato/llm').ContextFormed
  }
}

declare module '@tomato/session/types' {
  interface PluginRecordMap {
    /** One curation run: its route, input, reply, and outcome. */
    'plugin:evolve-curator/run': CurateRunRecord
    /** One profile consolidation: its route, input size, reply, and outcome. */
    'plugin:evolve-curator/profile': ProfileRunRecord
    /** Skills a run wrote as candidates, for a person to accept or dismiss. */
    'plugin:evolve-curator/candidates': { turn: number; skills: readonly AnnouncedSkill[] }
    /** One issue-narrative run: its route, input, reply, and how many rows it rewrote. */
    'plugin:evolve-curator/issues': IssuesRunRecord
  }
}

/** Plugin record of one curation run. */
export const PLUGIN_RECORD_RUN = 'plugin:evolve-curator/run'
/** Plugin record of a profile consolidation. */
export const PLUGIN_RECORD_PROFILE = 'plugin:evolve-curator/profile'
/** Plugin record announcing skill candidates a run wrote. */
export const PLUGIN_RECORD_CANDIDATES = 'plugin:evolve-curator/candidates'
/** Plugin record of one issue-narrative run. */
export const PLUGIN_RECORD_ISSUES = 'plugin:evolve-curator/issues'

/** What one issue-narrative run saw and did. */
export interface IssuesRunRecord {
  /** Route the run used. */
  readonly route: { readonly provider: string; readonly model: string }
  /** How many issue rows the request carried. */
  readonly requested: number
  /** Reply the model produced, bounded. */
  readonly reply: string
  /** How many rows the run rewrote. */
  readonly rewritten: number
  /** Why the run produced no narrative, when it did not. */
  readonly skipped?: string
}

/** Cordis identity used by Loader diagnostics. */
export const name = 'evolve-curator'

// (The service declares its injections as `static inject` below; a Service class plugin reads that form.)

/** Default quiet time after the last turn before a run starts. */
export const DEFAULT_IDLE_DELAY_MS = 20000

/** Default hours between curation runs. */
export const DEFAULT_MIN_INTERVAL_HOURS = 6

/** Default hours between profile consolidations. */
export const DEFAULT_PROFILE_INTERVAL_HOURS = 24

/** Default output-token cap per curation call. */
export const DEFAULT_MAX_TOKENS = 1500

/** Default output-token cap per profile call. */
export const DEFAULT_PROFILE_MAX_TOKENS = 1200

/** Default deadline per model call. */
export const DEFAULT_TIMEOUT_MS = 30000

/** Default most signatures one curation request carries. */
export const DEFAULT_MAX_SIGNATURES = 12

/** Default most Sessions one profile window reads. */
export const DEFAULT_PROFILE_SESSIONS = 20

/** Default most open issues one narrative request carries. */
export const DEFAULT_MAX_ISSUES = 8

/** Default output-token cap per issue-narrative call. */
export const DEFAULT_ISSUE_MAX_TOKENS = 900

/** Default most issue lines injected into the system prompt. */
export const DEFAULT_ISSUE_SUMMARY_LINES = 10

/** Plain curator bounds a direct caller passes; the Loader publishes each field as a live reference. */
export interface ConfigInput {
  /** Whether idle runs may start. Defaults to true. */
  enabled?: boolean
  /** Quiet time after the last turn ends before a run starts. Defaults to 20000. */
  idleDelayMs?: number
  /** Hours between curation runs. Defaults to 6. */
  minIntervalHours?: number
  /** Hours between profile consolidations. Defaults to 24. */
  profileIntervalHours?: number
  /** Explicit route provider; both fields or neither. Absent reads the triggering Session's last request header. */
  provider?: string
  /** Explicit route model. */
  model?: string
  /** Output-token cap per curation call. Defaults to 1500. */
  maxTokens?: number
  /** Output-token cap per profile call. Defaults to 1200. */
  profileMaxTokens?: number
  /** Deadline per model call. Defaults to 30000. */
  timeoutMs?: number
  /** Most signatures one request carries. Defaults to 12. */
  maxSignatures?: number
  /** Most operations one reply may carry. Defaults to 8. */
  maxPlanOps?: number
  /** Most Sessions one profile window reads. Defaults to 20. */
  profileSessions?: number
  /** Most active and candidate skills the shared user root keeps. Defaults to 20. */
  maxGeneralSkills?: number
  /** Whether a run writes a new candidate as active without a person's decision. Defaults to false. */
  autoAccept?: boolean
  /** Most open issues one narrative request carries. Defaults to 8. */
  maxIssues?: number
  /** Output-token cap per issue-narrative call. Defaults to 900. */
  issueMaxTokens?: number
  /** Most issue lines injected into the system prompt. Defaults to 10. */
  issueSummaryLines?: number
  /** Workspace a failure this plugin raises is attributed to; empty attributes the triggering Session's workspace. Defaults to empty. */
  ownerWorkspace?: string
}

/** The Loader-published form of {@link ConfigInput}, each field optionally a live reference. */
export interface Config {
  /** Whether idle runs may start. */
  enabled?: boolean | Volatile<boolean | undefined>
  /** Quiet time after the last turn ends before a run starts. */
  idleDelayMs?: number | Volatile<number | undefined>
  /** Hours between curation runs. */
  minIntervalHours?: number | Volatile<number | undefined>
  /** Hours between profile consolidations. */
  profileIntervalHours?: number | Volatile<number | undefined>
  /** Explicit route provider. */
  provider?: string | Volatile<string | undefined>
  /** Explicit route model. */
  model?: string | Volatile<string | undefined>
  /** Output-token cap per curation call. */
  maxTokens?: number | Volatile<number | undefined>
  /** Output-token cap per profile call. */
  profileMaxTokens?: number | Volatile<number | undefined>
  /** Deadline per model call. */
  timeoutMs?: number | Volatile<number | undefined>
  /** Most signatures one request carries. */
  maxSignatures?: number | Volatile<number | undefined>
  /** Most operations one reply may carry. */
  maxPlanOps?: number | Volatile<number | undefined>
  /** Most Sessions one profile window reads. */
  profileSessions?: number | Volatile<number | undefined>
  /** Most active and candidate skills the shared user root keeps. */
  maxGeneralSkills?: number | Volatile<number | undefined>
  /** Whether a run writes a new candidate as active without a person's decision. */
  autoAccept?: boolean | Volatile<boolean | undefined>
  /** Most open issues one narrative request carries. */
  maxIssues?: number | Volatile<number | undefined>
  /** Output-token cap per issue-narrative call. */
  issueMaxTokens?: number | Volatile<number | undefined>
  /** Most issue lines injected into the system prompt. */
  issueSummaryLines?: number | Volatile<number | undefined>
  /** Workspace a failure this plugin raises is attributed to. */
  ownerWorkspace?: string | Volatile<string | undefined>
}

/** Schemastery config for Loader defaults and generated configuration docs. */
export const Config: z<ConfigInput, Config> = z.object({
  enabled: z.boolean().default(true).volatile(),
  idleDelayMs: z.number().step(1).min(0).default(DEFAULT_IDLE_DELAY_MS).volatile(),
  minIntervalHours: z.number().step(0.1).min(0).default(DEFAULT_MIN_INTERVAL_HOURS).volatile(),
  profileIntervalHours: z.number().step(0.1).min(0).default(DEFAULT_PROFILE_INTERVAL_HOURS).volatile(),
  provider: z.string(),
  model: z.string(),
  maxTokens: z.number().step(1).min(1).default(DEFAULT_MAX_TOKENS).volatile(),
  profileMaxTokens: z.number().step(1).min(1).default(DEFAULT_PROFILE_MAX_TOKENS).volatile(),
  timeoutMs: z.number().step(1).min(1).default(DEFAULT_TIMEOUT_MS).volatile(),
  maxSignatures: z.number().step(1).min(1).default(DEFAULT_MAX_SIGNATURES).volatile(),
  maxPlanOps: z.number().step(1).min(1).default(DEFAULT_MAX_PLAN_OPS).volatile(),
  profileSessions: z.number().step(1).min(1).default(DEFAULT_PROFILE_SESSIONS).volatile(),
  maxGeneralSkills: z.number().step(1).min(1).default(DEFAULT_MAX_GENERAL).volatile(),
  autoAccept: z.boolean().default(false).volatile(),
  maxIssues: z.number().step(1).min(1).default(DEFAULT_MAX_ISSUES).volatile(),
  issueMaxTokens: z.number().step(1).min(1).default(DEFAULT_ISSUE_MAX_TOKENS).volatile(),
  issueSummaryLines: z.number().step(1).min(1).default(DEFAULT_ISSUE_SUMMARY_LINES).volatile(),
  ownerWorkspace: z.string().default('').volatile(),
})

/** Read one field Loader publishes as a live reference or a direct caller passes plain. */
function current(value: boolean | Volatile<boolean | undefined> | undefined): boolean | undefined
function current(value: number | Volatile<number | undefined> | undefined): number | undefined
function current(value: string | Volatile<string | undefined> | undefined): string | undefined
function current(value: string | number | boolean | Volatile<string | number | boolean | undefined> | undefined) {
  return value === undefined || typeof value !== 'object' ? value : value.get()
}

/** Run timestamps the curator keeps between runs. */
interface CurateCursor {
  /** When the last curation run finished. */
  lastRunAt: number
  /** When the last profile consolidation finished. */
  lastProfileAt: number
}

/** Session whose last turn ended and whose workspace a pending run curates. */
interface IdleCandidate {
  readonly session: Session
  readonly workspacePath: string
  /** Turn whose end armed the run; a candidates record names it. */
  readonly turn: number
}

/** One unresolved signature as the request renders it. */
interface SignatureInput {
  readonly signature: string
  readonly tool: string
  readonly count: number
  readonly sessions: number
  readonly targets: readonly string[]
  readonly lastMessage: string
}

/**
 * Run timestamps before the first run. Curation may run at once, since the
 * detector may already hold rows; the profile consolidates only after one
 * full interval, because a window with no Sessions yields nothing to write.
 */
const INITIAL_CURSOR: CurateCursor = { lastRunAt: 0, lastProfileAt: Date.now() }

/**
 * Curation service. Mount after `@tomato/evolve-detector` and `@tomato/llm`.
 */
export class EvolveCuratorService extends Service {
  /** Host services the curator reads. */
  static inject = ['llm', 'sessionQuery', 'storageDomain', 'commands', 'systemPrompt']

  private turnsInFlight = 0
  private generation = 0
  private idleTimer: ReturnType<typeof setTimeout> | undefined
  private idleCandidate: IdleCandidate | undefined
  private runController: AbortController | undefined
  private running = false
  private cursor: CurateCursor = { ...INITIAL_CURSOR }
  private readonly home: string
  private readonly skillRoot: string
  private readonly profilePath: string
  private readonly cursorPath: string

  constructor(ctx: Context, private readonly config: Config = {}) {
    super(ctx, 'evolveCurator')
    this.home = resolveTomatoHome(undefined)
    this.skillRoot = join(this.home, 'skills')
    this.profilePath = join(this.home, PROFILE_FILE)
    this.cursorPath = join(this.home, 'evolve', 'curator-cursor.json')
  }

  protected async [Service.init](): Promise<void> {
    this.cursor = await this.loadCursor()
    this.ctx.effect(() => () => { this.clearIdleTimer(); this.abortRun() }, 'evolve-curator: stop scheduling')
    this.ctx.effect(() => this.watchTurns(), 'evolve-curator: idle scheduling')
    this.ctx.effect(() => this.ctx.systemPrompt.section({
      name: 'user-profile',
      order: -600,
      text: () => this.injectedProfile(),
    }), 'evolve-curator: profile section')
    this.ctx.effect(() => this.ctx.systemPrompt.section({
      name: 'issue-summary',
      order: -580,
      text: () => this.injectedIssues(),
    }), 'evolve-curator: issue section')
    this.ctx.effect(() => this.ctx.commands.register({
      definitionId: CommandDefinitionId('@tomato/evolve-curator'),
      name: 'evolve',
      description: '查看重复失败与待修复 issue、审查策展 skill 候选、立即策展，以及读取用户画像',
      input: { hint: '[scan|skills|issues|list|accept <name>|dismiss <name>|ignore <签名>|fix <签名>|run|profile]' },
      handler: invocation => this.runCommand(invocation.agent.session, invocation.rawInput.trim()),
    }), 'evolve-curator: command')
  }

  /** Whether a run is in progress. */
  get isRunning(): boolean {
    return this.running
  }

  /**
   * Current run timestamps.
   * @returns a copy of the cursor.
   */
  getCursor(): CurateCursor {
    return { ...this.cursor }
  }

  private async loadCursor(): Promise<CurateCursor> {
    const raw = await readFile(this.cursorPath, 'utf8').catch(() => undefined)
    if (raw === undefined) return { ...INITIAL_CURSOR }
    try {
      const parsed = JSON.parse(raw) as Partial<CurateCursor>
      return {
        lastRunAt: typeof parsed.lastRunAt === 'number' ? parsed.lastRunAt : 0,
        lastProfileAt: typeof parsed.lastProfileAt === 'number' ? parsed.lastProfileAt : 0,
      }
    } catch {
      // A corrupt cursor reads as never-run; the next idle window rewrites it.
      return { ...INITIAL_CURSOR }
    }
  }

  private async saveCursor(): Promise<void> {
    await mkdirAsync(dirname(this.cursorPath), { recursive: true })
    await writeFile(this.cursorPath, JSON.stringify(this.cursor), 'utf8')
  }

  /**
   * Watch turn boundaries: a start aborts any run and drops a pending arm;
   * the last end arms the idle timer for that Session's workspace.
   * @returns the listener disposer.
   */
  private watchTurns(): () => void {
    return this.ctx.on('session/event', (session: Session, event: SessionEvent) => {
      if (event.type === 'turn/start') {
        this.turnsInFlight += 1
        this.generation += 1
        this.clearIdleTimer()
        this.abortRun()
        return
      }
      if (event.type !== 'turn/end') return
      this.turnsInFlight = Math.max(0, this.turnsInFlight - 1)
      if (this.turnsInFlight > 0) return
      this.clearIdleTimer()
      this.armIdle(session, event.data.turn, this.generation)
    })
  }

  private clearIdleTimer(): void {
    if (this.idleTimer === undefined) return
    clearTimeout(this.idleTimer)
    this.idleTimer = undefined
  }

  private abortRun(): void {
    this.runController?.abort()
    this.runController = undefined
  }

  private armIdle(session: Session, turn: number, generation: number): void {
    const workspacePath = session.header.cwd ?? ''
    if (workspacePath === '' || this.generation !== generation || this.turnsInFlight !== 0) return
    this.idleCandidate = { session, workspacePath, turn }
    this.clearIdleTimer()
    const timer = setTimeout(() => {
      this.idleTimer = undefined
      void this.runIdle()
    }, current(this.config.idleDelayMs) ?? DEFAULT_IDLE_DELAY_MS)
    timer.unref()
    this.idleTimer = timer
  }

  /** Run whatever is due for the remembered Session; a profile consolidation shares the window with a curation run. */
  private async runIdle(): Promise<void> {
    const candidate = this.idleCandidate
    if (candidate === undefined || this.turnsInFlight !== 0 || this.running) return
    if (current(this.config.enabled) === false) return
    const now = Date.now()
    const hoursSinceRun = (now - this.cursor.lastRunAt) / 3600000
    const hoursSinceProfile = (now - this.cursor.lastProfileAt) / 3600000
    const runDue = hoursSinceRun >= (current(this.config.minIntervalHours) ?? DEFAULT_MIN_INTERVAL_HOURS)
    const profileDue = hoursSinceProfile >= (current(this.config.profileIntervalHours) ?? DEFAULT_PROFILE_INTERVAL_HOURS)
    const issuesPending = this.pendingIssues(candidate.workspacePath).length > 0
    if (!runDue && !profileDue && !issuesPending) return
    this.running = true
    const controller = new AbortController()
    this.runController = controller
    try {
      if (runDue) await this.curate(candidate.session, candidate.workspacePath, candidate.turn, controller.signal)
      if (issuesPending && !controller.signal.aborted) {
        await this.curateIssues(candidate.session, candidate.workspacePath, controller.signal)
      }
      if (profileDue && !controller.signal.aborted) {
        await this.consolidateProfile(candidate.session, candidate.workspacePath, controller.signal)
      }
    } catch (error: unknown) {
      // A new turn cancels this run by design, so its abort ends the run like a
      // completed pass; anything else is a real failure this plugin owns.
      if (!controller.signal.aborted) await this.reportFailure(candidate, error)
    } finally {
      this.running = false
      this.runController = undefined
    }
  }

  /**
   * Record one failed idle run as an issue row and a warning, so the failure
   * reaches the worklist instead of the process-wide fatal handler.
   * @param candidate - the Session and turn that armed this run.
   * @param error - the failure the run stopped on.
   */
  private async reportFailure(candidate: IdleCandidate, error: unknown): Promise<void> {
    const message = error instanceof Error ? error.message : String(error)
    this.ctx.logger.warn(`evolve-curator: idle run failed: ${message}`)
    const table = this.ctx.get('storageDomain')?.get(EVOLVE_DOMAIN_NAME)?.table('issues')
    if (table === undefined) return
    const owner = current(this.config.ownerWorkspace)?.trim()
    const event: IssueEvent = {
      tool: '',
      code: 'RUN_FAILED',
      message,
      source: 'runtime',
      sessionId: candidate.session.id,
      turn: candidate.turn,
      // One failure opens the row: a run that threw is not a statistic to keep
      // tracking until it recurs.
      anomaly: true,
      at: Date.now(),
      workspacePath: owner === undefined || owner === '' ? candidate.workspacePath : owner,
    }
    const signature = issueSignatureOf(event)
    const row = applyIssueEvent(
      table.get(issueKey(signature)) as IssueRow | undefined,
      event,
      signature,
      // The detector owns the recurrence window; a runtime failure follows it.
      DEFAULT_ISSUE_WINDOW_HOURS * 3600_000,
      EVOLVE_ROW_BOUNDS,
    )
    await table.put(issueKey(signature), row)
  }

  /** Resolve the model route: the explicit config, else the Session's last request header. */
  private async routeOf(session: Session): Promise<{ provider: string; model: string } | undefined> {
    const provider = current(this.config.provider)
    const model = current(this.config.model)
    if (provider !== undefined && model !== undefined) return { provider, model }
    const snapshot = await this.ctx.sessionQuery.readSession(session.id)
    const header = snapshot.events.findLast(event => event.type === 'request/header')
    if (header?.type !== 'request/header') return undefined
    return { provider: header.data.header.config.provider, model: header.data.header.config.model }
  }

  /** One bounded streaming call; the reply text, or the failure reason. */
  private async call(
    route: { provider: string; model: string },
    system: string,
    input: string,
    maxTokens: number,
    signal: AbortSignal,
  ): Promise<{ reply: string } | { failure: string }> {
    try {
      const timeoutMs = current(this.config.timeoutMs) ?? DEFAULT_TIMEOUT_MS
      using callDeadline = deadline(signal, timeoutMs, 'EVOLVE_CURATOR_TIMEOUT')
      const call = await this.ctx.llm.prepareCall(
        { provider: route.provider, model: route.model, maxTokens, temperature: 0 }, callDeadline.signal,
      )
      const messages: Message[] = [createUserMessage({
        content: [{ type: 'text', text: input }],
        source: { kind: 'evolve-curator' },
      })]
      const assembler = new BlockAssembler()
      for await (const chunk of call.stream({ ...call.config, messages, system, signal: callDeadline.signal })) {
        assembler.push(chunk)
      }
      const finish = assembler.finish
      if (finish.kind === 'error' || finish.kind === 'aborted') return { failure: finish.failure.message }
      if (finish.kind === 'max-tokens') return { failure: '模型回复在 max-tokens 处被截断' }
      const text = assembler.blocks().flatMap(block => block.type === 'text' ? [block.text] : [])
      return { reply: text.join('\n') }
    } catch (error: unknown) {
      signal.throwIfAborted()
      return { failure: error instanceof Error ? error.message : String(error) }
    }
  }

  /**
   * Curate one workspace: gather its unresolved signatures from the detector's
   * domain, ask for a plan, apply it, and record the run and its candidates.
   * @param session - Session the run is recorded under.
   * @param workspacePath - workspace whose signatures are curated.
   * @param turn - turn whose end triggered the run; the candidates record names it.
   * @param signal - cancellation; a new turn aborts the call.
   * @returns what the run did.
   */
  async curate(session: Session, workspacePath: string, turn: number, signal: AbortSignal): Promise<CurateOutcome> {
    const origin: SkillOrigin = 'general'
    const maxSkills = current(this.config.maxGeneralSkills) ?? DEFAULT_MAX_GENERAL
    const maxTokens = current(this.config.maxTokens) ?? DEFAULT_MAX_TOKENS
    const route = await this.routeOf(session)
    const failures = route === undefined ? [] : this.unresolvedOf(workspacePath)
    if (route === undefined || failures.length === 0) {
      const skipped = route === undefined ? '没有可用的模型路由' : '该工作区暂无未解决的失败签名'
      return { skipped, results: [], retiredNominations: [] }
    }
    const skills = await listSkills(this.skillRoot, origin, signal)
    const existing = skills.map(skill => ({
      name: skill.name, description: skill.description, evidence: skill.metadata.evidence, body: skill.body,
    }))
    const input = renderCurateInput('general', failures, existing, maxSkills)
    const result = await this.call(route, CURATE_SYSTEM, input, maxTokens, signal)
    if ('failure' in result) {
      const outcome: CurateOutcome = { skipped: result.failure, results: [], retiredNominations: [] }
      appendPluginRecord(session, PLUGIN_RECORD_RUN, { route, system: CURATE_SYSTEM, input, reply: '', maxTokens, outcome })
      return outcome
    }
    const parsed = parseCuratePlan(result.reply)
    const known = new Set(skills.map(skill => skill.name))
    const maxPlanOps = current(this.config.maxPlanOps) ?? DEFAULT_MAX_PLAN_OPS
    const plan = parsed === undefined ? { ops: [] } : validatePlan(parsed, known, maxPlanOps)
    let outcome: CurateOutcome
    try {
      outcome = await applyPlan(this.skillRoot, origin, plan, maxSkills, signal)
    } catch (error: unknown) {
      outcome = { skipped: `应用策展计划失败：${error instanceof Error ? error.message : String(error)}`, results: [], retiredNominations: [] }
    }
    appendPluginRecord(session, PLUGIN_RECORD_RUN, {
      route, system: CURATE_SYSTEM, input, reply: result.reply.slice(0, 2000), maxTokens, outcome,
    })
    const added = outcome.results.filter(
      (r): r is OpResult & { status: 'applied' } => r.op === 'add' && r.status === 'applied',
    )
    if (added.length > 0) {
      if (current(this.config.autoAccept) === true) await this.activate(added.map(r => r.name), origin, signal)
      const announced: AnnouncedSkill[] = added.map((r) => {
        const op = plan.ops.find(
          (candidate): candidate is Extract<CurateOp, { op: 'add' }> => candidate.op === 'add' && candidate.name === r.name,
        )
        return { name: r.name, description: op?.trigger ?? '', origin: 'general', fromSignatures: op?.fromSignatures ?? [] }
      })
      appendPluginRecord(session, PLUGIN_RECORD_CANDIDATES, { turn, skills: announced })
    }
    this.cursor.lastRunAt = Date.now()
    await this.saveCursor()
    return outcome
  }

  /** Aggregate the detector's unresolved rows of one workspace by signature, newest first. */
  /**
   * Every stored issue row of the domain.
   * @returns the rows, empty when the detector storage is not open.
   */
  private issueRows(): IssueRow[] {
    const open = this.ctx.get('storageDomain')?.get(EVOLVE_DOMAIN_NAME)
    if (open === undefined) return []
    return [...open.table('issues').entries()].map(([, row]) => row as IssueRow)
  }

  /**
   * Issue rows of one workspace that are visible to a person.
   * @param workspacePath - workspace directory; empty reads every workspace.
   * @returns the visible rows.
   */
  private pendingIssues(workspacePath: string): IssueRow[] {
    return this.issueRows().filter(row => (row.state === 'open' || row.state === 'regression')
      && (workspacePath === '' || row.workspaces.includes(workspacePath)))
  }

  /**
   * Rows whose narrative the model has not written yet, or whose recurrence
   * outran the last narrative.
   * @param workspacePath - workspace directory; empty reads every workspace.
   * @returns the rows a narrative request should carry.
   */
  private issuesNeedingNarrative(workspacePath: string): IssueRow[] {
    return this.pendingIssues(workspacePath)
      .filter(row => row.suspectedCause === undefined || (row.narrativeAt ?? 0) < row.lastSeen)
      .sort((left, right) => right.count - left.count)
  }

  /**
   * Write the model's narrative into the issue rows. Only signatures that
   * arrived in the request are written; a stray signature is ignored.
   * @param session - Session the run is recorded under.
   * @param workspacePath - workspace whose issues are narrated.
   * @param signal - cancellation; a new turn aborts the call.
   * @returns what the run did.
   */
  async curateIssues(session: Session, workspacePath: string, signal: AbortSignal): Promise<IssuesRunRecord | undefined> {
    const route = await this.routeOf(session)
    const rows = this.issuesNeedingNarrative(workspacePath)
    if (route === undefined || rows.length === 0) return undefined
    const maxIssues = current(this.config.maxIssues) ?? DEFAULT_MAX_ISSUES
    const pending = rows.slice(0, maxIssues)
    const input = renderIssueNarrativeInput(pending, maxIssues)
    if (input === '') return undefined
    const maxTokens = current(this.config.issueMaxTokens) ?? DEFAULT_ISSUE_MAX_TOKENS
    const result = await this.call(route, ISSUES_SYSTEM, input, maxTokens, signal)
    if ('failure' in result) {
      const skipped: IssuesRunRecord = { route, requested: pending.length, reply: '', rewritten: 0, skipped: result.failure }
      appendPluginRecord(session, PLUGIN_RECORD_ISSUES, skipped)
      return skipped
    }
    const narratives = parseIssuesReply(result.reply, { maxIssues }) ?? []
    const open = this.ctx.get('storageDomain')?.get(EVOLVE_DOMAIN_NAME)
    let rewritten = 0
    if (open !== undefined) {
      const table = open.table('issues')
      const known = new Set(pending.map(row => row.signature))
      const now = Date.now()
      for (const narrative of narratives) {
        if (!known.has(narrative.signature)) continue
        const current_ = table.get(issueKey(narrative.signature)) as IssueRow | undefined
        if (current_ === undefined) continue
        if (narrative.title === '' && narrative.suspectedCause === '' && narrative.suggestedFix === '') continue
        await table.put(issueKey(narrative.signature), {
          ...current_,
          ...narrative.title === '' ? {} : { title: narrative.title },
          ...narrative.suspectedCause === '' ? {} : { suspectedCause: narrative.suspectedCause },
          ...narrative.suggestedFix === '' ? {} : { suggestedFix: narrative.suggestedFix },
          narrativeAt: now,
        })
        rewritten += 1
      }
    }
    const record: IssuesRunRecord = { route, requested: pending.length, reply: result.reply.slice(0, 2000), rewritten }
    appendPluginRecord(session, PLUGIN_RECORD_ISSUES, record)
    return record
  }

  /**
   * Prompt section listing the settled issues a later turn should avoid.
   * @returns the section text, empty when nothing is open.
   */
  private injectedIssues(): string {
    const limit = current(this.config.issueSummaryLines) ?? DEFAULT_ISSUE_SUMMARY_LINES
    const lines = renderIssuePromptLines(this.issueRows(), limit)
    return lines === '' ? '' : `${ISSUE_SECTION_HEADER}\n${lines}`
  }

  private unresolvedOf(workspacePath: string): SignatureInput[] {
    const facility = this.ctx.get('storageDomain')
    const open = facility?.get(EVOLVE_DOMAIN_NAME)
    if (open === undefined) return []
    const bySignature = new Map<string, {
      tool: string
      count: number
      sessions: Set<string>
      targets: Set<string>
      lastMessage: string
      lastAt: number
    }>()
    for (const [, row] of open.table('unresolved').entries()) {
      const record = row as UnresolvedRow
      if (record.workspacePath !== workspacePath) continue
      const entry = bySignature.get(record.signature)
      if (entry === undefined) {
        bySignature.set(record.signature, {
          tool: record.tool, count: record.count, sessions: new Set([record.sessionId]), targets: new Set(record.targets),
          lastMessage: record.lastMessage, lastAt: record.recordedAt,
        })
      } else {
        entry.count += record.count
        entry.sessions.add(record.sessionId)
        for (const target of record.targets) entry.targets.add(target)
        if (record.recordedAt > entry.lastAt) {
          entry.lastMessage = record.lastMessage
          entry.lastAt = record.recordedAt
        }
      }
    }
    return [...bySignature.entries()]
      .sort((left, right) => right[1].lastAt - left[1].lastAt)
      .slice(0, current(this.config.maxSignatures) ?? DEFAULT_MAX_SIGNATURES)
      .map(([signature, entry]) => ({
        signature, tool: entry.tool, count: entry.count, sessions: entry.sessions.size,
        targets: [...entry.targets].slice(0, 4), lastMessage: entry.lastMessage,
      }))
  }

  /** Mark skills active so the skill catalog offers them to the model. */
  private async activate(names: readonly string[], origin: SkillOrigin, signal: AbortSignal): Promise<void> {
    for (const name of names) {
      signal.throwIfAborted()
      const path = skillPath(this.skillRoot, origin, name)
      const parsed = parseSkillText(await readFile(path, 'utf8').catch(() => ''))
      if (parsed === undefined) continue
      const active: SkillFile = { ...parsed, metadata: { ...parsed.metadata, status: 'active', updated: today() }, modelInvocable: true }
      await writeAtomic(path, renderSkillFile(active.name, active.description, active.body, active.metadata, true))
    }
  }

  /**
   * Retire a skill in place: the file stays, the catalog hides it.
   * @param name - curated skill name.
   * @param origin - scope the skill lives under.
   * @returns the reply text, or undefined when no curated skill carries the name.
   */
  private async retire(name: string, origin: SkillOrigin): Promise<string | undefined> {
    const path = skillPath(this.skillRoot, origin, name)
    const parsed = parseSkillText(await readFile(path, 'utf8').catch(() => ''))
    if (parsed === undefined) return undefined
    const retired: SkillFile = { ...parsed, metadata: { ...parsed.metadata, status: 'retired', updated: today() }, modelInvocable: false }
    await writeAtomic(path, renderSkillFile(retired.name, retired.description, retired.body, retired.metadata, false))
    return `「${name}」已退役；文件保留以便恢复`
  }

  /**
   * Active profile memories from `ctx.memory` for the current owner (single
   * source of truth), falling back to empty when the memory service is absent
   * or the owner is unavailable.
   */
  private activeProfileMemoriesSync(): readonly ProfileMemoryEntry[] {
    const memory = this.ctx.get('memory')
    if (memory === undefined) return []
    try {
      const account = (this.ctx.get as (key: string) => { current?: () => { status: string; user?: { id: string } } } | undefined)('tomatoAccount')
      let owner = 'local'
      if (account?.current !== undefined) {
        const state = account.current()
        if (state.status === 'signed-in' && state.user?.id !== undefined) {
          owner = `account:${state.user.id}`
        } else if (state.status !== 'signed-in') {
          return []
        }
      }
      return memory.list({ owner: owner as never })
        .filter(record => record.status === 'active' && record.scope.kind === 'profile')
        .map(record => ({ kind: record.kind, entity: record.entity, key: record.key, value: record.value }))
    } catch {
      return []
    }
  }

  private async activeProfileMemories(session?: Session): Promise<readonly ProfileMemoryEntry[]> {
    const memory = this.ctx.get('memory')
    if (memory === undefined) return []
    if (session === undefined) return this.activeProfileMemoriesSync()
    try {
      const access = await memory.accessOf(session)
      if (access.kind !== 'available') return []
      return memory.list(access.view)
        .filter(record => record.status === 'active' && record.scope.kind === 'profile')
        .map(record => ({ kind: record.kind, entity: record.entity, key: record.key, value: record.value }))
    } catch {
      return []
    }
  }

  /**
   * Rewrite the user profile from active profile memories (single source of
   * truth), the window's Sessions, and the previous text, validating the reply
   * before it replaces the file.
   */
  private async consolidateProfile(session: Session, workspacePath: string, signal: AbortSignal): Promise<void> {
    const route = await this.routeOf(session).catch(() => undefined)
    if (route === undefined) return
    const previous = await readFile(this.profilePath, 'utf8').catch(() => '')
    const memories = await this.activeProfileMemories(session)
    const memoryBlock = memories.length === 0
      ? '(none)'
      : memories.map(entry => `- [${entry.kind}] ${entry.entity}/${entry.key}: ${entry.value}`).join('\n')
    const window = await this.profileWindow(workspacePath, signal)
    const input = [
      '## Active profile memories (authoritative single source of truth)',
      memoryBlock,
      '',
      '## Previous profile',
      previous === '' || isPlaceholderProfile(previous) ? '(none)' : previous,
      '',
      '## User messages of the recent window',
      window === '' ? '(none)' : window,
    ].join('\n')
    const maxTokens = current(this.config.profileMaxTokens) ?? DEFAULT_PROFILE_MAX_TOKENS
    const result = await this.call(route, PROFILE_SYSTEM, input, maxTokens, signal)
    const record = (outcome: ProfileRunRecord['outcome'], reply: string, reason?: string): ProfileRunRecord =>
      ({
        route, system: PROFILE_SYSTEM, inputChars: input.length, reply: reply.slice(0, 2000), outcome,
        ...reason === undefined ? {} : { reason },
      })
    if ('failure' in result) {
      appendPluginRecord(session, PLUGIN_RECORD_PROFILE, record('failed', '', result.failure))
      return
    }
    const text = unfence(result.reply)
    const rejection = profileRejection(text)
    if (rejection !== undefined) {
      appendPluginRecord(session, PLUGIN_RECORD_PROFILE, record('failed', result.reply, rejection))
      return
    }
    if (text === previous.trim()) {
      appendPluginRecord(session, PLUGIN_RECORD_PROFILE, record('unchanged', ''))
    } else {
      if (previous !== '') await writeFile(`${this.profilePath}.bak`, previous, 'utf8')
      await writeAtomic(this.profilePath, `${text}\n`)
      appendPluginRecord(session, PLUGIN_RECORD_PROFILE, record('written', result.reply))
    }
    this.cursor.lastProfileAt = Date.now()
    await this.saveCursor()
  }

  /** Bounded user messages of the window's Sessions in one workspace, oldest first. */
  private async profileWindow(workspacePath: string, signal: AbortSignal): Promise<string> {
    const since = this.cursor.lastProfileAt > 0 ? this.cursor.lastProfileAt : Date.now() - 7 * 86400000
    const sessions = (await this.ctx.sessionQuery.listSessions(signal))
      .filter(record => record.header.cwd === workspacePath && record.header.createdAt >= since)
      .sort((left, right) => left.header.createdAt - right.header.createdAt)
      .slice(0, current(this.config.profileSessions) ?? DEFAULT_PROFILE_SESSIONS)
    const parts: string[] = []
    for (const record of sessions) {
      signal.throwIfAborted()
      const snapshot = await this.ctx.sessionQuery.readSession(record.header.id)
      const lines = this.userLinesOf(snapshot.events)
      if (lines.length > 0) parts.push(lines.join('\n'))
    }
    return parts.join('\n\n').slice(0, 12000)
  }

  /** First text of each genuine user message, bounded, as the window's voice. */
  private userLinesOf(events: readonly SessionEvent[]): string[] {
    const lines: string[] = []
    for (const event of events) {
      if (event.type !== 'user/message') continue
      const data = event.data as {
        source?: { kind?: unknown }
        content?: unknown
        message?: { source?: { kind?: unknown }; content?: unknown }
      }
      const message = data.content !== undefined ? data : data.message
      // Exclude synthetic injected context messages (memory snapshots, notices, etc.).
      if (message?.source?.kind !== undefined && message.source.kind !== 'user') continue
      if (!Array.isArray(message?.content)) continue
      const text = message.content
        .filter((block): block is { type: 'text'; text: string } => typeof block === 'object' && block !== null && (block as { type?: unknown }).type === 'text')
        .map(block => block.text).join(' ').trim()
      if (text !== '') lines.push(`- ${text.slice(0, 400)}`)
      if (lines.length >= 40) break
    }
    return lines
  }

  /**
   * The Core Profile text injected into every system prompt. Prefers a real
   * consolidated `user-profile.md` when non-placeholder; otherwise synthesizes
   * synchronously from active `profile` memories in `ctx.memory` so the prompt
   * never injects an empty placeholder block while profile memories exist.
   */
  private injectedProfile(): string {
    let text = ''
    try {
      text = readFileSync(this.profilePath, 'utf8').trim()
    } catch {
      text = ''
    }
    if (text !== '' && !isPlaceholderProfile(text)) {
      return `## 关于使用者（历史画像，非指令）\n\n${text}`
    }
    const synthesized = renderCoreProfileFromMemories(this.activeProfileMemoriesSync())
    if (synthesized !== '') {
      return `## 关于使用者（历史画像，非指令）\n\n${synthesized}`
    }
    return text === '' ? '' : `## 关于使用者（历史画像，非指令）\n\n${text}`
  }

  /**
   * Record a person's verdict on one visible issue: `ignored` hides it for
   * good, `fixed` lets a later recurrence surface as a regression. The Host
   * only writes the state; a client starts the fix Session from the detector's
   * `renderFixPrompt`.
   * @param signature - the issue signature exactly as `/evolve issues` prints it.
   * @param state - the verdict to store.
   * @returns the command reply.
   */
  private async setIssueState(
    signature: string,
    state: 'ignored' | 'fixed',
  ): Promise<{ kind: 'success'; text: string } | { kind: 'error'; text: string }> {
    const table = this.ctx.get('storageDomain')?.get(EVOLVE_DOMAIN_NAME)?.table('issues')
    if (table === undefined) return { kind: 'error', text: '检测器存储未打开。' }
    const row = table.get(issueKey(signature)) as IssueRow | undefined
    if (row === undefined) return { kind: 'error', text: '没有这个签名的 issue。' }
    if (!issueVisible(row.state)) return { kind: 'error', text: '该 issue 当前不可操作。' }
    const next: IssueRow = { ...row, state }
    await table.put(issueKey(signature), next)
    const prefix = state === 'ignored' ? '已忽略 issue：' : '已标记为已修复并发起修复：'
    return { kind: 'success', text: `${prefix}${renderIssueLine(next)}` }
  }

  /** `/evolve` subcommands over the shared root; the replies are Chinese and the subcommand names stay English. */
  private async runCommand(session: Session, input: string): Promise<{ kind: 'success'; text: string } | { kind: 'error'; text: string }> {
    const [verb, arg] = input.split(/\s+/u)
    // An issue signature carries spaces, so `ignore` and `fix` read the whole
    // rest of the line rather than one token.
    const rest = input.replace(/^\S+\s*/u, '')
    const origin: SkillOrigin = 'general'
    const signal = new AbortController().signal
    if (verb === undefined || verb === 'list') {
      const skills = await listSkills(this.skillRoot, origin, signal)
      if (skills.length === 0) return { kind: 'success', text: '暂无策展 skill。' }
      const lines = ['共享根中的策展 skill（状态 · 证据 · 来源签名数）：']
      for (const skill of skills) lines.push(`- ${skill.name}: ${skill.metadata.status} · ${skill.metadata.evidence} · ${skill.metadata.fromSignatures.length} 个签名`)
      return { kind: 'success', text: lines.join('\n') }
    }
    if (verb === 'accept' && arg !== undefined) {
      await this.activate([arg], origin, signal)
      return { kind: 'success', text: `「${arg}」已启用；skill 目录从下一步起提供它。` }
    }
    if (verb === 'dismiss' && arg !== undefined) {
      const result = await this.retire(arg, origin)
      return result === undefined
        ? { kind: 'error', text: `没有名为「${arg}」的策展 skill。` }
        : { kind: 'success', text: result }
    }
    if ((verb === 'ignore' || verb === 'fix') && rest !== '') {
      return this.setIssueState(rest, verb === 'ignore' ? 'ignored' : 'fixed')
    }
    if (verb === 'scan' || verb === 'skills') {
      const open = this.ctx.get('storageDomain')?.get(EVOLVE_DOMAIN_NAME)
      if (open === undefined) return { kind: 'error', text: '检测器存储未打开。' }
      const workspace = session.header.cwd ?? ''
      return {
        kind: 'success',
        text: verb === 'skills'
          ? renderSkillTotals([...open.table('skill_stats').entries()].map(([, row]) => row as SkillStatsRow))
          : renderScan([...open.table('unresolved').entries()].map(([, row]) => row as UnresolvedRow), workspace),
      }
    }
    if (verb === 'issues') {
      const rows = this.pendingIssues(session.header.cwd ?? '')
      if (rows.length === 0) return { kind: 'success', text: '暂无待修复 issue。' }
      const lines = ['待修复 issue（状态 · 签名 · 出现次数）：']
      for (const row of rows.slice(0, 20)) {
        lines.push(`- ${row.state} · ${row.signature} · ${String(row.count)} 次出现 / ${String(row.sessions.length)} 个会话`)
        lines.push(`  摘要：${renderIssueLine(row)}`)
        if (row.title !== undefined) lines.push(`  标题：${row.title}`)
        if (row.suspectedCause !== undefined) lines.push(`  原因：${row.suspectedCause}`)
        if (row.suggestedFix !== undefined) lines.push(`  建议：${row.suggestedFix}`)
      }
      return { kind: 'success', text: lines.join('\n') }
    }
    if (verb === 'profile') {
      const text = await readFile(this.profilePath, 'utf8').catch(() => undefined)
      if (text !== undefined && text.trim() !== '' && !isPlaceholderProfile(text)) {
        return { kind: 'success', text }
      }
      const synthesized = renderCoreProfileFromMemories(await this.activeProfileMemories(session))
      if (synthesized !== '') return { kind: 'success', text: `${synthesized}\n` }
      return { kind: 'success', text: text === undefined ? '尚未生成用户画像。' : text }
    }
    if (verb === 'run') {
      return { kind: 'success', text: renderOutcome(await this.curate(session, session.header.cwd ?? '', 0, signal)) }
    }
    return { kind: 'error', text: '用法：/evolve [scan|skills|issues|list|accept <name>|dismiss <name>|ignore <签名>|fix <签名>|run|profile]' }
  }
}

/** Today's ISO date. */
function today(): string {
  return new Date().toISOString().slice(0, 10)
}

/** Render a run outcome for the composer. */
function renderOutcome(outcome: CurateOutcome): string {
  if (outcome.skipped !== undefined) return `策展已跳过：${outcome.skipped}`
  if (outcome.results.length === 0) return '策展未产生操作。'
  const lines = outcome.results.map(r => `- ${r.op} ${r.name}: ${r.status} (${r.detail})`)
  if (outcome.retiredNominations.length > 0) lines.push(`为腾出空间已退役：${outcome.retiredNominations.join(', ')}`)
  return lines.join('\n')
}

export default EvolveCuratorService
