// @vitest-environment jsdom
/** The issue panel renders the Host's rows, forwards the two decisions, and reloads after each one. */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { IssuePanel, workspaceName } from '../src/client/IssuePanel.tsx'
import { zh } from '../src/client/locales.ts'
import type { IssueIgnoreResult, IssueViewItem, IssueListResult } from '../src/types.ts'

/** Chinese reader of the panel's dictionary with `{name}` interpolation. */
function t(key: string, params: Record<string, unknown> = {}): string {
  const template = zh[key as keyof typeof zh] ?? key
  return template.replace(/\{(\w+)\}/gu, (_match, name: string) => {
    const value = params[name]
    return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
  })
}

/** One visible row as the Host lists it. */
function item(signature: string, overrides: Partial<IssueViewItem> = {}): IssueViewItem {
  return {
    signature,
    state: 'open',
    tool: 'read',
    code: 'FS_NOT_FOUND',
    detail: 'cannot read <name>: not found',
    count: 2,
    sessions: 1,
    workspace: '/work/client-monorepo',
    lastSeen: 2,
    line: 'read · FS_NOT_FOUND · cannot read <name>: not found · 2× in 1 session(s)',
    ...overrides,
  }
}

const NARRATED = item('sig-read', {
  title: 'read fails inside app.asar',
  suspectedCause: 'an asar archive is not a directory',
  suggestedFix: 'list the unpacked sibling instead',
})
const REGRESSION = item('sig-fill', {
  state: 'regression',
  tool: 'fill',
  code: 'STALE_UID',
  workspace: '/work/other/',
  line: 'fill · STALE_UID · uid <name> is stale · 3× in 2 session(s) · REGRESSION',
})

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

afterEach(cleanup)

describe('IssuePanel', () => {
  it('renders nothing while loading, when the domain is closed, and when no row is visible', async () => {
    const loadIssues = vi.fn(async (): Promise<IssueListResult> => ({ available: false, issues: [] }))
    const view = render(<IssuePanel loadIssues={loadIssues} ignoreIssue={vi.fn()} fixIssue={vi.fn()} t={t} />)
    expect(view.container.innerHTML).toBe('')
    await waitFor(() => { expect(loadIssues).toHaveBeenCalledTimes(1) })
    expect(view.container.innerHTML).toBe('')

    const empty = vi.fn(async (): Promise<IssueListResult> => ({ available: true, issues: [] }))
    view.rerender(<IssuePanel loadIssues={empty} ignoreIssue={vi.fn()} fixIssue={vi.fn()} t={t} />)
    await waitFor(() => { expect(view.container.innerHTML).toBe('') })
  })

  it('shows a retry action after a failed first read and lists the rows once the retry succeeds', async () => {
    const loadIssues = vi.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ available: true, issues: [NARRATED] } satisfies IssueListResult)
    const view = render(<IssuePanel loadIssues={loadIssues} ignoreIssue={vi.fn()} fixIssue={vi.fn()} t={t} />)

    const retry = await view.findByText('重试')
    expect(view.getByText('读取待修复 issue 失败')).toBeTruthy()

    fireEvent.click(retry)
    expect(await view.findByText('待修复 issue（1）')).toBeTruthy()
  })

  it('renders the title, the stats with the workspace directory, the narrative, and the regression badge', async () => {
    const loadIssues = vi.fn(async (): Promise<IssueListResult> => ({ available: true, issues: [NARRATED, REGRESSION] }))
    const view = render(<IssuePanel loadIssues={loadIssues} ignoreIssue={vi.fn()} fixIssue={vi.fn()} t={t} />)

    expect(await view.findByText('待修复 issue（2）')).toBeTruthy()
    expect(view.getByText('read fails inside app.asar')).toBeTruthy()
    expect(view.getByText('出现 2 次 · 1 个会话 · 工作区 client-monorepo')).toBeTruthy()
    expect(view.getByText('原因：an asar archive is not a directory')).toBeTruthy()
    expect(view.getByText('建议：list the unpacked sibling instead')).toBeTruthy()
    expect(view.getByText(REGRESSION.line)).toBeTruthy()
    expect(view.getByText('出现 2 次 · 1 个会话 · 工作区 other')).toBeTruthy()
    expect(view.getByText('复发')).toBeTruthy()
    expect(view.getAllByText('忽略')).toHaveLength(2)
    expect(view.getAllByText('修复')).toHaveLength(2)
  })

  it('ignores a row through its callback, disables its buttons while in flight, and reloads', async () => {
    const pending = deferred<IssueIgnoreResult>()
    const ignoreIssue = vi.fn(() => pending.promise)
    const loadIssues = vi.fn()
      .mockResolvedValueOnce({ available: true, issues: [NARRATED] } satisfies IssueListResult)
      .mockResolvedValueOnce({ available: true, issues: [] } satisfies IssueListResult)
    const view = render(<IssuePanel loadIssues={loadIssues} ignoreIssue={ignoreIssue} fixIssue={vi.fn()} t={t} />)
    const ignore = await view.findByText('忽略')
    const fix = view.getByText('修复')

    fireEvent.click(ignore)

    expect(ignoreIssue).toHaveBeenCalledWith('sig-read')
    expect(ignore).toHaveProperty('disabled', true)
    expect(fix).toHaveProperty('disabled', true)
    pending.resolve({ ok: true })
    await waitFor(() => { expect(loadIssues).toHaveBeenCalledTimes(2) })
    expect(view.queryByText('read fails inside app.asar')).toBeNull()
    expect(view.queryByRole('status')).toBeNull()
  })

  it('fixes a row through its callback and drops it once the reload no longer lists it', async () => {
    const fixIssue = vi.fn(async () => ({ ok: true as const }))
    const loadIssues = vi.fn()
      .mockResolvedValueOnce({ available: true, issues: [NARRATED] } satisfies IssueListResult)
      .mockResolvedValueOnce({ available: true, issues: [] } satisfies IssueListResult)
    const view = render(<IssuePanel loadIssues={loadIssues} ignoreIssue={vi.fn()} fixIssue={fixIssue} t={t} />)
    fireEvent.click(await view.findByText('修复'))

    await waitFor(() => { expect(fixIssue).toHaveBeenCalledWith('sig-read') })
    await waitFor(() => { expect(loadIssues).toHaveBeenCalledTimes(2) })
    expect(view.container.innerHTML).toBe('')
  })

  it('keeps the rows and shows a notice when the action did not complete', async () => {
    const ignoreIssue = vi.fn(async () => ({ ok: false as const, code: 'not-visible' as const }))
    const loadIssues = vi.fn(async (): Promise<IssueListResult> => ({ available: true, issues: [NARRATED] }))
    const view = render(<IssuePanel loadIssues={loadIssues} ignoreIssue={ignoreIssue} fixIssue={vi.fn()} t={t} />)
    fireEvent.click(await view.findByText('忽略'))

    expect((await view.findByRole('status')).textContent).toBe('操作未完成，请重试')
    expect(view.getByText('read fails inside app.asar')).toBeTruthy()
    expect(loadIssues).toHaveBeenCalledTimes(2)
  })

  it('reports a thrown action and keeps the notice when the reload that follows fails', async () => {
    const fixIssue = vi.fn(async () => { throw new Error('remote down') })
    const loadIssues = vi.fn()
      .mockResolvedValueOnce({ available: true, issues: [NARRATED] } satisfies IssueListResult)
      .mockRejectedValueOnce(new Error('remote down'))
    const view = render(<IssuePanel loadIssues={loadIssues} ignoreIssue={vi.fn()} fixIssue={fixIssue} t={t} />)
    fireEvent.click(await view.findByText('修复'))

    expect((await view.findByRole('status')).textContent).toBe('操作未完成，请重试')
    expect(view.getByText('read fails inside app.asar')).toBeTruthy()
    expect(view.getByText('修复')).toHaveProperty('disabled', false)
  })

  it('keeps the notice visible when the rows it belonged to are gone', async () => {
    const fixIssue = vi.fn(async () => ({ ok: false as const, code: 'launch-failed' as const }))
    const loadIssues = vi.fn()
      .mockResolvedValueOnce({ available: true, issues: [NARRATED] } satisfies IssueListResult)
      .mockResolvedValueOnce({ available: true, issues: [] } satisfies IssueListResult)
    const view = render(<IssuePanel loadIssues={loadIssues} ignoreIssue={vi.fn()} fixIssue={fixIssue} t={t} />)
    fireEvent.click(await view.findByText('修复'))

    expect((await view.findByRole('status')).textContent).toBe('操作未完成，请重试')
    expect(view.queryByRole('list')).toBeNull()
  })
})

describe('workspaceName', () => {
  it('names the last directory of a workspace path', () => {
    expect(workspaceName('')).toBe('-')
    expect(workspaceName('/work/client-monorepo/')).toBe('client-monorepo')
    expect(workspaceName('C:\\work\\client-monorepo')).toBe('client-monorepo')
    expect(workspaceName('relative')).toBe('relative')
  })
})
