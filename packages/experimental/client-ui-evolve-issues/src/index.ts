/**
 * Issue worklist Remote for the Trajectory panel: the detector's visible issue
 * rows, plus the two person decisions that move a row out of that list.
 * @module @tomato/client-ui-evolve-issues
 */
import type { Context } from '@tomato/cordis'
import { EVOLVE_DOMAIN_NAME, issueKey, issueVisible, renderFixPrompt, renderIssueLine } from '@tomato/evolve-detector'
import type { IssueRow } from '@tomato/evolve-detector'
import type { KvTable } from '@tomato/storage-domain'
import type {} from '@tomato/storage-domain'
import { Remote, TypertRemoteService } from '@tomato/typert-protocol'
import z from '@tomato/schemastery'
import type {
  IssueActionCode, IssueFixResult, IssueIgnoreResult, IssueListResult, IssueRequest, IssueViewItem,
} from './types.ts'

export type {
  IssueActionCode, IssueFixResult, IssueIgnoreResult, IssueListResult, IssueRequest, IssueViewItem,
} from './types.ts'

/** Most rows one list call returns, newest occurrence first. */
export const MAX_LISTED_ISSUES = 50

/** Deployment config for the issue worklist. */
interface Config {
  /**
   * Repository every fix Session opens in. Empty keeps the workspace the
   * failure was observed in, which is right only when that workspace owns the
   * failing code; a desktop app's own defects belong to its source repository.
   */
  fixWorkspace: string
}

/** Read and decide the detector's visible issue rows over Remote. */
export default class EvolveIssuesRemote extends TypertRemoteService {
  static inject = ['typert']

  // Inline schema, not a generic annotation: the Loader reads the plugin's
  // config type from this schema, and an annotated `z<Config>` hides it.
  static Config = z.object({
    fixWorkspace: z.string().default(''),
  })

  /**
   * @param ctx - Host Context. `storageDomain` is read when present, so the
   * service also activates in a profile that never loads the detector.
   * @param config - deployment attribution for fix Sessions.
   */
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'evolveIssues', { namespace: 'evolveIssues' })
  }

  /** Workspace a fix Session opens in: the attributed repository, else the row's own. */
  private fixWorkspace(row: IssueRow): string {
    const attributed = this.config.fixWorkspace.trim()
    return attributed === '' ? row.workspaces.at(-1) ?? '' : attributed
  }

  /** The detector's issue table, or undefined while its domain is not open. */
  private table(): KvTable<string, unknown> | undefined {
    return this.ctx.get('storageDomain')?.get(EVOLVE_DOMAIN_NAME)?.table('issues')
  }

  /** The row an action names, when it exists and is visible to a person. */
  private visibleRow(
    table: KvTable<string, unknown>,
    signature: string,
  ): IssueRow | { readonly ok: false; readonly code: IssueActionCode } {
    const row = table.get(issueKey(signature)) as IssueRow | undefined
    if (row === undefined) return { ok: false, code: 'not-found' }
    if (!issueVisible(row.state)) return { ok: false, code: 'not-visible' }
    return row
  }

  /**
   * List the visible issue rows, newest occurrence first.
   * @returns availability and at most {@link MAX_LISTED_ISSUES} rows.
   */
  @Remote('list')
  list(): Promise<IssueListResult> {
    const table = this.table()
    if (table === undefined) return Promise.resolve({ available: false, issues: [] })
    const issues = [...table.entries()]
      .map(([, row]) => row as IssueRow)
      .filter(row => issueVisible(row.state))
      .sort((left, right) => right.lastSeen - left.lastSeen)
      .slice(0, MAX_LISTED_ISSUES)
      .map((row): IssueViewItem => ({
        signature: row.signature,
        state: row.state === 'regression' ? 'regression' : 'open',
        tool: row.tool,
        code: row.code,
        detail: row.detail,
        count: row.count,
        sessions: row.sessions.length,
        workspace: row.workspaces.at(-1) ?? '',
        lastSeen: row.lastSeen,
        line: renderIssueLine(row),
        ...(row.title === undefined ? {} : { title: row.title }),
        ...(row.suspectedCause === undefined ? {} : { suspectedCause: row.suspectedCause }),
        ...(row.suggestedFix === undefined ? {} : { suggestedFix: row.suggestedFix }),
      }))
    return Promise.resolve({ available: true, issues })
  }

  /**
   * Move a visible row out of the list without changing anything else.
   * @param request - identity of the row to ignore.
   * @returns the outcome; a missing or already invisible row stays as it was.
   */
  @Remote('ignore')
  async ignore(request: IssueRequest): Promise<IssueIgnoreResult> {
    const table = this.table()
    if (table === undefined) return { ok: false, code: 'not-found' }
    const row = this.visibleRow(table, request.signature)
    if (!('signature' in row)) return row
    await table.put(issueKey(request.signature), { ...row, state: 'ignored' })
    return { ok: true }
  }

  /**
   * Mark a visible row fixed and render the first prompt of its fix Session.
   * @param request - identity of the row to fix.
   * @returns the prompt and its workspace, or the reason the row stayed as it was.
   */
  @Remote('fix')
  async fix(request: IssueRequest): Promise<IssueFixResult> {
    const table = this.table()
    if (table === undefined) return { ok: false, code: 'not-found' }
    const row = this.visibleRow(table, request.signature)
    if (!('signature' in row)) return row
    await table.put(issueKey(request.signature), { ...row, state: 'fixed' })
    const workspacePath = this.fixWorkspace(row)
    return { ok: true, prompt: renderFixPrompt(row, workspacePath === '' ? undefined : workspacePath), workspacePath }
  }
}
