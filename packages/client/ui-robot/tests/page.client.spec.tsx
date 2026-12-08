// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { brandString } from '@tomato/branded'
import { createSnapshotStore } from '@tomato/client-store'
import { allowAllAccess, bindSnapshotSelector, makeTranslate, SlotTestRuntime } from '@tomato/client-test-runtime'
import { zh as commonZh } from '@tomato/client-locale/src/locales/zh.ts'
import type { Robot, RobotId, RobotRunsSnapshot, RobotSpecRevision, RobotTemplate, RobotTemplateId } from '@tomato/api-robot-controller/client'
import type { SessionListState, SessionSummary } from '@tomato/api-session-controller/client'
import { RemoteError, type RemoteResult } from '@tomato/typert-protocol'
import type { SessionProviderComponent } from '@tomato/client-ui-slots'
import type { RobotSpecId, RunId } from '@tomato/experimental-robot/types'
import type { SessionId } from '@tomato/session/types'
import { RobotPage, type RobotPageProps } from '../src/client/RobotPage.tsx'
import { emptyRobotSpec } from '../src/client/spec.ts'
import { createRobotPageStore } from '../src/client/store.ts'
import { templateTextFor } from '../src/client/template-text.ts'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

const t = makeTranslate({ ...commonZh, ...zh }) as RobotPageProps['t']

const TEMPLATE: RobotTemplate = {
  id: brandString<RobotTemplateId>('youtube-data-insight'),
  category: 'youtube',
  text: {
    en: { category: 'YouTube', name: 'YouTube insight', description: 'Channels', mission: 'm', successCriteria: [], acceptance: [] },
    zh: { category: 'YouTube', name: 'YouTube 数据洞察师', description: '频道分析', mission: 'm', successCriteria: [], acceptance: [] },
  },
  spec: { ...emptyRobotSpec(), io: { input: emptyRobotSpec().io.input, output: emptyRobotSpec().io.output } },
}

const HIRED: Robot = {
  id: brandString<RobotId>('hired'), name: 'YouTube 数据洞察师', state: 'idle', createdAt: 0,
  spec: { spec: brandString<RobotSpecId>('spec-hired'), revision: 1 },
}

type Hire = RobotPageProps['registryActions']['hire']

const unused = (): never => { throw new Error('robot page fixture does not provide this action') }

/** One conversation row the fixture serves through the Session list. */
interface SessionRow {
  readonly id: SessionId
  readonly title: string
  readonly updatedAt: number
  readonly running?: boolean
  readonly blank?: boolean
  readonly conversation?: boolean
  readonly run?: boolean
  readonly origin?: 'subagent'
}

function sessionList(rows: readonly SessionRow[]): SessionListState {
  const byId: Record<string, SessionSummary> = {}
  for (const row of rows) {
    byId[row.id] = {
      id: row.id,
      displayTitle: row.title,
      running: row.running === true,
      blank: row.blank === true,
      updatedAt: row.updatedAt,
      retainedBy: { mainView: 0 },
      ...(row.origin === undefined ? {} : { origin: row.origin }),
      projectionValues: {
        ...(row.conversation === false ? { robotConversation: null } : { robotConversation: { robotId: HIRED.id } }),
        ...(row.run === true ? { robotRun: { robotId: HIRED.id, runId: brandString<RunId>('run-1') } } : {}),
        agentPreset: row.conversation === false ? null : `robot:${HIRED.id}`,
      },
    }
  }
  return { ids: rows.map(row => row.id), byId, phase: 'ready', projectionsBySession: {} }
}

/** Fixture overrides for one page mount. */
interface MountOptions {
  readonly defaultWorkspaceRoot?: string
  readonly rows?: readonly SessionRow[]
  readonly retainSession?: RobotPageProps['registryActions']['retainSession']
  readonly SessionProvider?: SessionProviderComponent
  readonly renderSlot?: RobotPageProps['renderSlot']
  readonly actions?: Partial<RobotPageProps['registryActions']>
  readonly referencesFail?: boolean
}

function mount(snapshot: RobotRunsSnapshot, hire: Hire, options: MountOptions = {}) {
  const {
    defaultWorkspaceRoot, rows = [], retainSession = unused, SessionProvider, actions: overrides = {},
    referencesFail = false, renderSlot = () => null,
  } = options
  // The session-scope seat is required; this fixture renders the page outside a Session.
  const SessionProviderSeat: SessionProviderComponent = SessionProvider ?? (({ children }) => <>{children}</>)
  const page = createRobotPageStore().create()
  const registry = createSnapshotStore(snapshot, { flush: 'sync' })
  const sessions = createSnapshotStore(sessionList(rows), { flush: 'sync' })
  const unusedStandardHook = (): never => { throw new Error('robot page fixture does not provide global state') }
  const prepareConversation = vi.fn<RobotPageProps['registryActions']['prepareConversation']>(
    () => Promise.resolve({ ok: true, value: { presetId: `robot:${HIRED.id}` } }),
  )
  const openConversation = vi.fn<RobotPageProps['registryActions']['openConversation']>(
    () => Promise.resolve({ ok: true, value: { sessionId: brandString<SessionId>('opened') } }),
  )
  const setComposerBlock = vi.fn<RobotPageProps['registryActions']['setComposerBlock']>()
  const props: RobotPageProps = {
    usePanelInfo: unusedStandardHook,
    useWorkspaces: unusedStandardHook,
    useSessions: bindSnapshotSelector(sessions),
    useSessionStatus: unusedStandardHook,
    useSessionRetainInfo: unusedStandardHook,
    useContextMenu: unusedStandardHook,
    useResource: unusedStandardHook,
    ...allowAllAccess,
    t,
    useRobotPage: bindSnapshotSelector(page),
    useStore: bindSnapshotSelector(page),
    useRegistry: bindSnapshotSelector(registry),
    actions: page.actions,
    registryActions: {
      publish: unused, instantiate: unused, rebind: unused, install: unused, remove: unused, hire,
      prepareConversation, openConversation, setComposerBlock, retainSession,
      ...overrides,
    },
    createWithConversation: vi.fn(),
    references: () => referencesFail ? Promise.reject(new Error('catalog unavailable')) : Promise.resolve({
      presets: [],
      capabilities: { skills: [], plugins: [], tools: [], mcpServers: [], workspaceRoots: [], memoryAvailable: false },
      ...(defaultWorkspaceRoot === undefined ? {} : { defaultWorkspaceRoot }),
    }),
    locale: () => 'zh',
    templateText: template => templateTextFor(template, 'zh'),
    listDirectory: async (path?: string) => ({
      path: path ?? '/home/me',
      home: '/home/me',
      crumbs: [{ name: 'me', path: path ?? '/home/me', hidden: false }],
      entries: [],
      truncated: false,
    }),
    pickDirectory: async () => null,
    renderSlot,
    SessionProvider: SessionProviderSeat,
  }
  const view = render(<RobotPage {...props} />)
  const rerender = (): void => { view.rerender(<RobotPage {...props} />) }
  return { page, registry, sessions, rerender, prepareConversation, openConversation, setComposerBlock }
}

const CONVERSATION: SessionId = brandString<SessionId>('robot-conversation')

describe('robot page', () => {
  it('installs a robot whose specification declares skills before a conversation can start', async () => {
    const base = emptyRobotSpec({ name: 'Insight', mission: 'Report insight', successCriteria: [] })
    const spec: RobotSpecRevision = {
      ref: { spec: brandString<RobotSpecId>('spec-insight'), revision: 1 },
      spec: { ...base, capability: { ...base.capability, skills: ['brand-insight'] } },
      publishedAt: 0,
    }
    const robot: Robot = { ...HIRED, id: brandString<RobotId>('uninstalled'), name: 'Insight', spec: spec.ref }
    const install = vi.fn<RobotPageProps['registryActions']['install']>(() => Promise.resolve({ ok: true, value: robot }))
    const { page, rerender } = mount(
      { specs: [spec], robots: [robot], runs: [], templates: [] },
      unused,
      { actions: { install } },
    )
    page.actions.selectRobot(robot.id)
    rerender()
    expect(screen.getByText('未安装')).toBeDefined()
    expect(screen.getAllByText('先安装这个机器人，再开始会话。').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: '安装' }))
    await waitFor(() => { expect(install).toHaveBeenCalledWith({ robotId: robot.id }) })
  })

  it('reports missing dependencies and then shows the installed state', async () => {
    const base = emptyRobotSpec({ name: 'Insight', mission: 'Report insight', successCriteria: [] })
    const spec: RobotSpecRevision = {
      ref: { spec: brandString<RobotSpecId>('spec-missing'), revision: 1 },
      spec: { ...base, capability: { ...base.capability, plugins: ['@tomato/missing'] } },
      publishedAt: 0,
    }
    const robot: Robot = { ...HIRED, id: brandString<RobotId>('missing-deps'), name: 'Insight', spec: spec.ref }
    const failure: RemoteResult<Robot> = {
      ok: false,
      error: new RemoteError('robot/capabilities-missing', 'plugin "@tomato/missing" is unavailable', {
        missing: [{ kind: 'plugin', name: '@tomato/missing' }],
      }),
    }
    const install = vi.fn<RobotPageProps['registryActions']['install']>(() => Promise.resolve(failure))
    const { page, registry, rerender } = mount(
      { specs: [spec], robots: [robot], runs: [], templates: [] },
      unused,
      { actions: { install } },
    )
    page.actions.selectRobot(robot.id)
    rerender()
    fireEvent.click(screen.getByRole('button', { name: '安装' }))
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe('安装失败: plugin "@tomato/missing" is unavailable')
    })

    registry.set({
      specs: [spec],
      robots: [{ ...robot, installation: { ref: spec.ref, installedAt: 1 } }],
      runs: [],
      templates: [],
    })
    rerender()
    expect(screen.getByText('已安装')).toBeDefined()
    expect(screen.queryByRole('button', { name: '安装' })).toBeNull()
  })

  it('reports a rejected install and restores the install control', async () => {
    const base = emptyRobotSpec({ name: 'Insight', mission: 'Report insight', successCriteria: [] })
    const spec: RobotSpecRevision = {
      ref: { spec: brandString<RobotSpecId>('spec-rejected'), revision: 1 },
      spec: { ...base, capability: { ...base.capability, skills: ['brand-insight'] } },
      publishedAt: 0,
    }
    const robot: Robot = { ...HIRED, id: brandString<RobotId>('rejected'), name: 'Insight', spec: spec.ref }
    const install = vi.fn<RobotPageProps['registryActions']['install']>(() => Promise.reject(new Error('connection reset')))
    const { page, rerender } = mount(
      { specs: [spec], robots: [robot], runs: [], templates: [] },
      unused,
      { actions: { install } },
    )
    page.actions.selectRobot(robot.id)
    rerender()
    fireEvent.click(screen.getByRole('button', { name: '安装' }))
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe('安装失败: connection reset')
    })
    // The pending label is a progress claim; a rejected attempt must not leave it.
    expect(screen.getByRole('button', { name: '安装' })).toBeDefined()
  })

  it('reports a rejected delete and keeps the confirmation open', async () => {
    const remove = vi.fn<RobotPageProps['registryActions']['remove']>(() => Promise.reject(new Error('robot is running')))
    const { page, rerender } = mount(
      { specs: [], robots: [HIRED], runs: [], templates: [] },
      unused,
      { actions: { remove } },
    )
    page.actions.selectRobot(HIRED.id)
    rerender()
    fireEvent.click(screen.getByRole('button', { name: '删除' }))
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }))
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe('删除失败: robot is running')
    })
    expect(screen.getByRole('button', { name: '确认删除' })).toBeDefined()
    expect(page.getSnapshot().robotId).toBe(HIRED.id)
  })

  it('does not carry a pending delete confirmation to another robot', () => {
    const other: Robot = {
      ...HIRED,
      id: brandString<RobotId>('other'),
      name: 'Other',
      spec: { spec: brandString<RobotSpecId>('spec-other'), revision: 1 },
    }
    const { page, rerender } = mount(
      { specs: [], robots: [HIRED, other], runs: [], templates: [] },
      unused,
    )
    page.actions.selectRobot(HIRED.id)
    rerender()
    fireEvent.click(screen.getByRole('button', { name: '删除' }))
    expect(screen.getByRole('button', { name: '确认删除' })).toBeDefined()
    page.actions.selectRobot(other.id)
    rerender()
    expect(screen.queryByRole('button', { name: '确认删除' })).toBeNull()
    expect(screen.getByRole('button', { name: '删除' })).toBeDefined()
    page.actions.selectRobot(HIRED.id)
    rerender()
    expect(screen.queryByRole('button', { name: '确认删除' })).toBeNull()
    expect(screen.getByRole('button', { name: '删除' })).toBeDefined()
  })

  it('deletes the robot after one confirmation and keeps the roster', async () => {
    const remove = vi.fn<RobotPageProps['registryActions']['remove']>(() => Promise.resolve({ ok: true, value: undefined }))
    const { page, rerender } = mount(
      { specs: [], robots: [HIRED], runs: [], templates: [] },
      unused,
      { actions: { remove } },
    )
    page.actions.selectRobot(HIRED.id)
    rerender()
    fireEvent.click(screen.getByRole('button', { name: '删除' }))
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }))
    await waitFor(() => { expect(remove).toHaveBeenCalledWith({ robotId: HIRED.id }) })
    await waitFor(() => { expect(page.getSnapshot().robotId).toBeUndefined() })
    expect(page.getSnapshot().view).toBe('roster')
  })

  it('opens on the gallery and opens the robot a hire creates', async () => {
    const hire = vi.fn<Hire>(() => Promise.resolve({ ok: true, value: HIRED }))
    const { page, registry, rerender } = mount({ specs: [], robots: [], runs: [], templates: [TEMPLATE] }, hire)
    screen.getByRole('region', { name: '招聘市场' })
    fireEvent.click(screen.getByRole('button', { name: '聘用 YouTube 数据洞察师' }))
    await waitFor(() => { expect(page.getSnapshot().robotId).toBe(HIRED.id) })
    expect(hire).toHaveBeenCalledWith({ templateId: TEMPLATE.id, locale: 'zh' })
    expect(page.getSnapshot().view).toBe('roster')
    registry.set({ specs: [], robots: [HIRED], runs: [], templates: [TEMPLATE] })
    rerender()
    await waitFor(() => { expect(screen.queryByRole('region', { name: '招聘市场' })).toBeNull() })
    screen.getByRole('button', { name: '返回列表' })
  })

  it('hires a template into the Workspace the page is viewing', async () => {
    const hire = vi.fn<Hire>(() => Promise.resolve({ ok: true, value: HIRED }))
    mount({ specs: [], robots: [], runs: [], templates: [TEMPLATE] }, hire, { defaultWorkspaceRoot: '/projects/hire' })
    // The page reads its reference data after mount; a hire needs that value.
    await act(async () => { await Promise.resolve() })
    fireEvent.click(screen.getByRole('button', { name: '聘用 YouTube 数据洞察师' }))
    await waitFor(() => { expect(hire).toHaveBeenCalledWith({ templateId: TEMPLATE.id, locale: 'zh', workspaceRoot: '/projects/hire' }) })
  })

  it('reports a failed hire under the gallery', async () => {
    const failure: RemoteResult<Robot> = {
      ok: false,
      error: new RemoteError('robot/conflict', 'name taken', { message: 'name taken' }),
    }
    mount({ specs: [], robots: [], runs: [], templates: [TEMPLATE] }, () => Promise.resolve(failure))
    fireEvent.click(screen.getByRole('button', { name: '聘用 YouTube 数据洞察师' }))
    expect((await screen.findByRole('alert')).textContent).toBe('聘用失败: name taken')
  })

  it('lists conversations, selects one, and binds the standard conversation slot', async () => {
    const runtime = await SlotTestRuntime.create()
    try {
      const older = brandString<SessionId>('older')
      await runtime.sessions.add({ id: CONVERSATION, summary: { title: '整理竞品报告' } })
      await runtime.sessions.add({ id: older, summary: { title: '上周复盘' } })
      const references = new Map([
        [CONVERSATION, runtime.sessions.retain(CONVERSATION)],
        [older, runtime.sessions.retain(older)],
      ])
      const retainSession = vi.fn<RobotPageProps['registryActions']['retainSession']>(
        sessionId => Promise.resolve(references.get(sessionId)),
      )
      const renderSlot = vi.fn(() => null)
      const rows: SessionRow[] = [
        { id: CONVERSATION, title: '整理竞品报告', updatedAt: 2 },
        { id: older, title: '上周复盘', updatedAt: 1 },
      ]
      const { page, rerender } = mount(
        { specs: [], robots: [HIRED], runs: [], templates: [] },
        unused,
        { rows, retainSession, renderSlot },
      )
      page.actions.selectRobot(HIRED.id)
      rerender()
      await act(async () => { await Promise.resolve() })
      expect(screen.getByText('整理竞品报告')).toBeDefined()
      expect(screen.getByText('上周复盘')).toBeDefined()
      fireEvent.click(screen.getByRole('button', { name: /上周复盘/ }))
      rerender()
      await act(async () => { await Promise.resolve() })
      expect(page.getSnapshot().conversationId).toBe('older')
      expect(retainSession).toHaveBeenCalledWith('older')
      expect(renderSlot).toHaveBeenCalledWith('robots.conversation', { robot: { name: HIRED.name, skills: [] }, legacy: false })
    } finally {
      await runtime.dispose()
    }
  })

  it('keeps a subagent transcript out of the conversation rail', async () => {
    const rows: SessionRow[] = [
      { id: CONVERSATION, title: '整理竞品报告', updatedAt: 2 },
      { id: brandString<SessionId>('child'), title: '子任务', updatedAt: 3, origin: 'subagent' },
    ]
    const { page, rerender } = mount(
      { specs: [], robots: [HIRED], runs: [], templates: [] },
      unused,
      { rows },
    )
    page.actions.selectRobot(HIRED.id)
    rerender()
    await act(async () => { await Promise.resolve() })
    expect(screen.getByText('整理竞品报告')).toBeDefined()
    expect(screen.queryByText('子任务')).toBeNull()
  })

  it('opens a new conversation and selects the returned Session', async () => {
    const openConversation = vi.fn<RobotPageProps['registryActions']['openConversation']>(
      () => Promise.resolve({ ok: true, value: { sessionId: CONVERSATION } }),
    )
    const { page, rerender } = mount(
      { specs: [], robots: [HIRED], runs: [], templates: [] },
      unused,
      { actions: { openConversation } },
    )
    page.actions.selectRobot(HIRED.id)
    rerender()
    await act(async () => { await Promise.resolve() })
    fireEvent.click(screen.getAllByRole('button', { name: '新建会话' })[0]!)
    await waitFor(() => { expect(openConversation).toHaveBeenCalledWith({ robotId: HIRED.id }) })
    await waitFor(() => { expect(page.getSnapshot().conversationId).toBe(CONVERSATION) })
  })

  it('reuses an existing blank conversation instead of opening another', async () => {
    const openConversation = vi.fn()
    const rows: SessionRow[] = [{ id: CONVERSATION, title: '', updatedAt: 1, blank: true }]
    const { page, rerender } = mount(
      { specs: [], robots: [HIRED], runs: [], templates: [] },
      unused,
      { rows, actions: { openConversation } },
    )
    page.actions.selectRobot(HIRED.id)
    rerender()
    await act(async () => { await Promise.resolve() })
    fireEvent.click(screen.getAllByRole('button', { name: '新建会话' })[0]!)
    expect(openConversation).not.toHaveBeenCalled()
    expect(page.getSnapshot().conversationId).toBe('robot-conversation')
  })

  it('keeps a legacy run conversation readable and blocks its composer', async () => {
    const legacy: SessionId = brandString<SessionId>('legacy-run')
    const rows: SessionRow[] = [{ id: legacy, title: '旧版运行记录', updatedAt: 1, conversation: false, run: true }]
    const { page, rerender, setComposerBlock } = mount(
      { specs: [], robots: [HIRED], runs: [], templates: [] },
      unused,
      { rows },
    )
    page.actions.selectRobot(HIRED.id)
    rerender()
    await act(async () => { await Promise.resolve() })
    expect(screen.getByText('历史运行')).toBeDefined()
    expect(setComposerBlock).toHaveBeenCalledWith('legacy-run', '这是旧版运行记录，只能查看；请新建会话继续对话。')
    page.actions.back()
    rerender()
    expect(setComposerBlock).toHaveBeenLastCalledWith('legacy-run', undefined)
  })

  it('shows the composition failure and retries without rendering the composer', async () => {
    const prepareConversation = vi.fn<RobotPageProps['registryActions']['prepareConversation']>(
      () => Promise.resolve({
        ok: false,
        error: new RemoteError('robot/conflict', 'unavailable skill: office-docx', { message: 'unavailable skill' }),
      }),
    )
    const renderSlot = vi.fn(() => null)
    const { page, rerender } = mount(
      { specs: [], robots: [HIRED], runs: [], templates: [] },
      unused,
      { actions: { prepareConversation }, renderSlot },
    )
    page.actions.selectRobot(HIRED.id)
    rerender()
    await act(async () => { await Promise.resolve() })
    expect(screen.getByRole('alert').textContent).toContain('unavailable skill: office-docx')
    expect(renderSlot).not.toHaveBeenCalled()
    prepareConversation.mockResolvedValue({ ok: true, value: { presetId: `robot:${HIRED.id}` } })
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    await waitFor(() => { expect(prepareConversation).toHaveBeenCalledTimes(2) })
  })

  it('reports a conversation Session the Client cannot resolve', async () => {
    const retainSession = vi.fn<RobotPageProps['registryActions']['retainSession']>(() => Promise.resolve(undefined))
    const rows: SessionRow[] = [{ id: CONVERSATION, title: '整理竞品报告', updatedAt: 1 }]
    const { page, rerender } = mount(
      { specs: [], robots: [HIRED], runs: [], templates: [] },
      unused,
      { rows, retainSession },
    )
    page.actions.selectRobot(HIRED.id)
    rerender()
    await act(async () => { await Promise.resolve() })
    screen.getByText('这个会话暂时无法读取。')
  })

  it('returns to the roster and opens the editor from the rail', () => {
    const { page, rerender } = mount({ specs: [], robots: [HIRED], runs: [], templates: [] }, unused)
    page.actions.selectRobot(HIRED.id)
    rerender()
    fireEvent.click(screen.getByRole('button', { name: '返回列表' }))
    rerender()
    expect(page.getSnapshot().robotId).toBeUndefined()
    page.actions.selectRobot(HIRED.id)
    rerender()
    fireEvent.click(screen.getByRole('button', { name: '编辑配置' }))
    rerender()
    expect(page.getSnapshot().view).toBe('config')
    fireEvent.click(screen.getByRole('button', { name: '返回机器人' }))
    rerender()
    expect(page.getSnapshot().view).toBe('roster')
  })

  it('opens a robot and the guided creation flow from the gallery', () => {
    const { page, rerender } = mount({ specs: [], robots: [HIRED], runs: [], templates: [] }, unused)
    fireEvent.click(screen.getByRole('region', { name: '我的机器人' }).querySelector('button')!)
    rerender()
    expect(page.getSnapshot().robotId).toBe(HIRED.id)
    fireEvent.click(screen.getByRole('button', { name: '返回列表' }))
    rerender()
    fireEvent.click(screen.getByRole('button', { name: '创建机器人' }))
    rerender()
    expect(page.getSnapshot().view).toBe('create')
    screen.getByRole('heading', { name: '创建机器人' })
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    rerender()
    expect(page.getSnapshot().view).toBe('roster')
    expect(page.getSnapshot().robotId).toBeUndefined()
  })

  it('creates a robot from the guided flow and opens its page', async () => {
    const mission = '每天检查竞品账号有没有更新，出现爆款就把链接和数据发给我'
    const revision: RobotSpecRevision = {
      ref: { spec: brandString<RobotSpecId>('spec-created'), revision: 1 },
      spec: emptyRobotSpec({ name: '竞品侦察兵', mission }),
      publishedAt: 0,
    }
    const created: Robot = {
      id: brandString<RobotId>('created'), name: '竞品侦察兵', state: 'idle', createdAt: 0, spec: revision.ref,
    }
    const publish = vi.fn<RobotPageProps['registryActions']['publish']>(() => Promise.resolve({ ok: true, value: revision }))
    const instantiate = vi.fn<RobotPageProps['registryActions']['instantiate']>(() => Promise.resolve({ ok: true, value: created }))
    const { page, rerender } = mount(
      { specs: [], robots: [HIRED], runs: [], templates: [] },
      unused,
      { actions: { publish, instantiate } },
    )
    fireEvent.click(screen.getByRole('button', { name: '创建机器人' }))
    rerender()
    fireEvent.change(screen.getByLabelText('这个机器人每次运行要替你做什么？'), { target: { value: mission } })
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '竞品侦察兵' } })
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))
    fireEvent.click(screen.getByRole('button', { name: '创建机器人' }))
    await waitFor(() => { expect(publish).toHaveBeenCalledOnce() })
    expect(publish.mock.calls[0]![0].spec).toMatchObject({
      name: '竞品侦察兵',
      goal: { mission, successCriteria: [] },
    })
    await waitFor(() => { expect(instantiate).toHaveBeenCalledWith({ ref: revision.ref }) })
    await waitFor(() => { expect(page.getSnapshot().robotId).toBe(created.id) })
    // The rail opens the new robot before the registry stream delivers its frame.
    screen.getByRole('heading', { name: '竞品侦察兵' })
  })

  it('reports a rejected creation and keeps the flow open', async () => {
    const publish = vi.fn<RobotPageProps['registryActions']['publish']>(() => Promise.resolve({
      ok: false,
      error: new RemoteError('robot/spec-invalid', 'name must be unique', {
        issues: [{ path: 'name', message: 'must be unique' }],
      }),
    }))
    const { page, rerender } = mount(
      { specs: [], robots: [HIRED], runs: [], templates: [] },
      unused,
      { actions: { publish } },
    )
    fireEvent.click(screen.getByRole('button', { name: '创建机器人' }))
    rerender()
    fireEvent.change(screen.getByLabelText('这个机器人每次运行要替你做什么？'), { target: { value: '盯住竞品更新' } })
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '竞品侦察兵' } })
    fireEvent.click(screen.getByRole('button', { name: '下一步' }))
    fireEvent.click(screen.getByRole('button', { name: '创建机器人' }))
    expect((await screen.findByRole('alert')).textContent).toBe('name must be unique')
    expect(page.getSnapshot().view).toBe('create')
  })

  it('keeps the page usable when reference lists fail to load', async () => {
    mount({ specs: [], robots: [HIRED], runs: [], templates: [] }, unused, { referencesFail: true })
    await act(async () => { await Promise.resolve() })
    expect(screen.getByLabelText('搜索机器人名称或描述')).toBeDefined()
  })

  it('retains afresh when another selection released the same conversation Session', async () => {
    const runtime = await SlotTestRuntime.create()
    try {
      const sessionId = await runtime.sessions.add({ id: 'robot-conversation-reselect', summary: { title: '竞品报告' } })
      const other: Robot = {
        id: brandString<RobotId>('other'), name: '另一个机器人', state: 'idle', createdAt: 0,
        spec: { spec: brandString<RobotSpecId>('spec-other'), revision: 1 },
      }
      // Production SessionProvider rejects a reference whose last owner released it.
      const renderedSessions: SessionId[] = []
      const SessionProvider: SessionProviderComponent = ({ session, children }) => {
        if (session !== undefined) {
          if (runtime.sessions.retainInfo(session.sessionId).getSnapshot().referenceCount === 0) {
            throw new Error(`Session reference "${session.sessionId}" is released`)
          }
          renderedSessions.push(session.sessionId)
        }
        return <>{children}</>
      }
      const retainSession = vi.fn<RobotPageProps['registryActions']['retainSession']>(
        () => Promise.resolve(runtime.sessions.retain(sessionId)),
      )
      const rows: SessionRow[] = [{ id: sessionId, title: '竞品报告', updatedAt: 1 }]
      const { page, rerender } = mount(
        { specs: [], robots: [HIRED, other], runs: [], templates: [] },
        unused,
        { rows, retainSession, SessionProvider },
      )
      page.actions.selectRobot(HIRED.id)
      rerender()
      await act(async () => { await Promise.resolve() })
      expect(renderedSessions).toEqual([sessionId])
      // Selecting another robot clears the conversation and releases its reference.
      page.actions.selectRobot(other.id)
      rerender()
      await act(async () => { await Promise.resolve() })
      expect(runtime.sessions.retainInfo(sessionId).getSnapshot().referenceCount).toBe(0)
      // The same conversation retained again must render a new, live reference.
      page.actions.selectRobot(HIRED.id)
      rerender()
      await act(async () => { await Promise.resolve() })
      expect(retainSession).toHaveBeenCalledTimes(2)
      expect(renderedSessions).toEqual([sessionId, sessionId])
    } finally {
      await runtime.dispose()
    }
  })

  it('returns from a robot to the gallery and keeps the search state in the store', () => {
    const { page, rerender } = mount({ specs: [], robots: [HIRED], runs: [], templates: [] }, unused)
    fireEvent.change(screen.getByLabelText('搜索机器人名称或描述'), { target: { value: 'You' } })
    fireEvent.click(screen.getByRole('button', { name: '空闲' }))
    expect(page.getSnapshot()).toMatchObject({ query: 'You', filter: 'idle' })
    page.actions.selectRobot(HIRED.id)
    rerender()
    fireEvent.click(screen.getByRole('button', { name: '返回列表' }))
    expect(page.getSnapshot()).toMatchObject({ robotId: undefined, query: 'You', filter: 'idle' })
  })
})
