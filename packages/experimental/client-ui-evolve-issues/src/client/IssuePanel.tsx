/** Issue worklist above the Trajectory ledger: one row per visible issue with Ignore and Fix. */

import { useCallback, useEffect, useId, useState } from 'react'
import { Button } from '@tomato/client-ui-primitives'
import type { InjectFace, PropsLocale } from '@tomato/client-ui-slots'
import type { IssueIgnoreResult, IssueListResult, IssueViewItem } from '../types.ts'
import type { FixIssueOutcome } from './fix-session.ts'
import css from './IssuePanel.module.css'

/** Host calls the panel reads and decides through; every member is plain data or a callback. */
export type IssuePanelInjected = {
  /** Read the visible rows; rejects when the Remote call fails. */
  loadIssues: () => Promise<IssueListResult>
  /** Move one row out of the list; rejects when the Remote call fails. */
  ignoreIssue: (signature: string) => Promise<IssueIgnoreResult>
  /** Mark one row fixed and start its fix Session; rejects when the Remote call fails. */
  fixIssue: (signature: string) => Promise<FixIssueOutcome>
}

/** In-place notices: a failed read, or an action that did not complete. */
type Notice = 'loadFailed' | 'actionFailed'

/** One settled read of the list. */
type Loaded = Pick<IssueListResult, 'available' | 'issues'>

/** Panel state: loading until the first read settles, then failed or loaded. */
type State =
  | { readonly status: 'loading' }
  | { readonly status: 'failed' }
  | ({ readonly status: 'ready' } & Loaded)

const LOADING: State = { status: 'loading' }

/** Last directory name of a workspace path, or `-` when the row names none. */
export function workspaceName(path: string): string {
  const trimmed = path.replace(/[\\/]+$/u, '')
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  const name = cut === -1 ? trimmed : trimmed.slice(cut + 1)
  return name === '' ? '-' : name
}

/** State after one read: a failed read keeps the list out until Retry succeeds. */
function stateOf(loaded: Loaded | undefined): State {
  return loaded === undefined ? { status: 'failed' } : { status: 'ready', ...loaded }
}

/**
 * Render the open-issue list of one Session.
 * @param props.loadIssues - reads the rows.
 * @param props.ignoreIssue - hides one row.
 * @param props.fixIssue - starts the fix Session of one row.
 * @param props.t - locale reader of the `evolve.issues` namespace.
 * @returns nothing while loading, the domain is closed, or no row is visible; otherwise the list.
 */
export function IssuePanel({
  loadIssues, ignoreIssue, fixIssue, t,
}: InjectFace<IssuePanelInjected> & PropsLocale<'evolve.issues'>) {
  const [state, setState] = useState<State>(LOADING)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const titleId = useId()

  const read = useCallback(async (): Promise<Loaded | undefined> => {
    try {
      return await loadIssues()
    } catch {
      return undefined
    }
  }, [loadIssues])

  const retry = useCallback((): void => {
    void read().then((loaded) => { setState(stateOf(loaded)) })
  }, [read])

  useEffect(() => { retry() }, [retry])

  const act = useCallback(async (
    signature: string,
    action: (signature: string) => Promise<{ readonly ok: boolean }>,
  ): Promise<void> => {
    setBusy(signature)
    let ok: boolean
    try {
      ok = (await action(signature)).ok
    } catch {
      ok = false
    }
    const loaded = await read()
    setNotice(ok && loaded !== undefined ? null : 'actionFailed')
    setBusy(null)
    if (loaded !== undefined) setState({ status: 'ready', ...loaded })
  }, [read])

  const noticeNode = notice === null ? null : (
    <span className={css.notice} role="status">{t(notice)}</span>
  )

  if (state.status === 'loading') return null
  if (state.status === 'failed') {
    return (
      <div className={css.root}>
        <span className={css.notice} role="alert">{t('loadFailed')}</span>
        <Button variant="ghost" size="sm" onClick={retry}>{t('retry')}</Button>
      </div>
    )
  }
  if (!state.available || state.issues.length === 0) {
    return noticeNode === null ? null : <div className={css.root}>{noticeNode}</div>
  }
  return (
    <section className={css.root} aria-labelledby={titleId}>
      <div className={css.header}>
        <h3 id={titleId} className={css.title}>{t('title', { count: state.issues.length })}</h3>
        {noticeNode}
      </div>
      <ul className={css.list}>
        {state.issues.map((row: IssueViewItem) => {
          const disabled = busy === row.signature
          return (
            <li key={row.signature} className={css.item}>
              <div className={css.body}>
                <div className={css.summary}>
                  <span className={css.summaryText}>{row.title ?? row.line}</span>
                  {row.state === 'regression' && <span className={css.badge}>{t('regression')}</span>}
                </div>
                <div className={css.stats}>
                  {t('stats', { count: row.count, sessions: row.sessions, workspace: workspaceName(row.workspace) })}
                </div>
                {row.suspectedCause !== undefined && (
                  <div className={css.detail}>{t('cause', { cause: row.suspectedCause })}</div>
                )}
                {row.suggestedFix !== undefined && (
                  <div className={css.detail}>{t('suggestion', { suggestion: row.suggestedFix })}</div>
                )}
              </div>
              <div className={css.actions}>
                <Button variant="ghost" size="sm" disabled={disabled}
                  onClick={() => { void act(row.signature, ignoreIssue) }}>{t('ignore')}</Button>
                <Button variant="outline" size="sm" disabled={disabled}
                  onClick={() => { void act(row.signature, fixIssue) }}>{t('fix')}</Button>
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
