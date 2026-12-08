// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { DirectoryListing } from '@tomato/api-remotes/client'
import { makeTranslate } from '@tomato/client-test-runtime'
import { zh as commonZh } from '@tomato/client-locale/src/locales/zh.ts'
import { RobotConfigEditor } from '../src/client/RobotConfigEditor.tsx'
import { zh } from '../src/client/locales.ts'
import { emptyRobotSpec } from '../src/client/spec.ts'

afterEach(cleanup)

const t = makeTranslate({ ...commonZh, ...zh })

type EditorProps = Parameters<typeof RobotConfigEditor>[0]

const CATALOG: NonNullable<EditorProps['capabilities']> = {
  plugins: [{ value: 'marketing-ops', label: 'marketing-ops' }],
  skills: [
    { value: 'creator-scout', label: 'creator-scout' },
    { value: 'outreach-composer-v2', label: 'outreach-composer-v2' },
  ],
  tools: [{ value: 'read', label: 'read' }, { value: 'bash', label: 'bash', description: 'Run a command' }],
  mcpServers: [{ value: 'playwright-mcp', label: 'playwright-mcp' }],
  workspaceRoots: [{ value: '/work/alpha', label: 'Alpha' }],
  memoryAvailable: true,
}

const MODELS: NonNullable<EditorProps['models']> = {
  groups: [
    {
      provider: 'acme',
      label: 'Acme Gateway',
      models: [
        { model: 'acme-large', label: 'Acme Large', description: '128k context' },
        { model: 'acme-blocked', label: 'Acme Blocked', blockedReason: 'Deployment policy' },
      ],
    },
  ],
  defaultLabel: 'DeepSeek / DeepSeek V4 Flash',
  partial: false,
}

const LISTING: DirectoryListing = {
  path: '/work/beta',
  home: '/home/me',
  crumbs: [{ name: 'beta', path: '/work/beta', hidden: false }],
  entries: [],
  truncated: false,
}

function mount(props: Partial<EditorProps> = {}) {
  const onSubmit = vi.fn<EditorProps['onSubmit']>()
  render(
    <RobotConfigEditor
      t={t}
      onSubmit={onSubmit}
      onCancel={vi.fn()}
      {...props}
    />,
  )
  return { onSubmit }
}

function fillBasics(name = 'Creator Scout', mission = 'List new creators every week'): void {
  fireEvent.change(screen.getByLabelText('名称'), { target: { value: name } })
  fireEvent.change(screen.getByLabelText('每次运行做什么 *'), { target: { value: mission } })
}

function fillCriterion(value = 'Ten creators are listed'): void {
  fireEvent.click(screen.getByRole('button', { name: /添加一条成功标准/ }))
  fireEvent.change(screen.getByLabelText('成功标准 1'), { target: { value } })
}

describe('robot configuration page', () => {
  it('renders the identity, capability, and runtime cards with the six preflight checks', () => {
    mount()
    const main = screen.getByRole('region', { name: '配置表单' })
    within(main).getByText('身份与任务')
    within(main).getByText('能力')
    within(main).getByText('运行环境')
    const preflight = within(main).getByLabelText('安装预检')
    for (const label of ['名称待修', '任务未填', '成功标准缺失', '技能引用', '目录未选择', '权限组合']) {
      within(preflight).getByText(label)
    }
    within(main).getByText('6 项检查 · 2 项通过 · 4 项待修')
    expect(screen.queryByRole('region', { name: '高级设置' })).toBeNull()
  })

  it('saves an incomplete draft without requiring a filled success criteria list', () => {
    const { onSubmit } = mount()
    fillBasics()
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
    expect(onSubmit).toHaveBeenCalledOnce()
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({
      name: 'Creator Scout',
      goal: { mission: 'List new creators every week', strategy: 'plan' },
      capability: { permissionPreset: 'workspace-write', sandbox: 'workspace' },
    })
    expect(onSubmit.mock.calls[0]![1]).toEqual({})
  })

  it('enables installation only when all six checks pass', () => {
    const { onSubmit } = mount({ capabilities: CATALOG, defaultWorkspaceRoot: '/work' })
    const install = screen.getByRole('button', { name: '安装并启用' }) as HTMLButtonElement
    expect(install.disabled).toBe(true)
    fillBasics()
    fillCriterion()
    expect(install.disabled).toBe(false)
    fireEvent.click(install)
    expect(onSubmit).toHaveBeenCalledOnce()
    expect(onSubmit.mock.calls[0]![1]).toEqual({ install: true })
    expect(onSubmit.mock.calls[0]![0].goal.successCriteria).toEqual(['Ten creators are listed'])
  })

  it('reports the name problem in place and refuses to save it', () => {
    const { onSubmit } = mount({ robotNames: ['Creator Scout', 'Digest'] })
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'x' } })
    screen.getByText('名称至少需要 2 个字符。')
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'A/B' } })
    screen.getByText('只能使用字母、数字、空格与连字符。')
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'Digest' } })
    screen.getByText('已有同名机器人，请换一个名称。')
    fireEvent.change(screen.getByLabelText('每次运行做什么 *'), { target: { value: 'List creators' } })
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
    expect(onSubmit).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: 'New Scout' } })
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
    expect(onSubmit).toHaveBeenCalledOnce()
  })

  it('lets the edited robot keep its own name', () => {
    const base = emptyRobotSpec()
    const initial = { ...base, name: 'Creator Scout' }
    mount({ initial, robotNames: ['Creator Scout'] })
    expect(screen.queryByText('已有同名机器人，请换一个名称。')).toBeNull()
    screen.getByText('可用')
  })

  it('adds, judges, and removes success criteria', () => {
    mount()
    fillCriterion('效果更好')
    screen.getByText('需可判断')
    fireEvent.change(screen.getByLabelText('成功标准 1'), { target: { value: 'Ten creators are listed' } })
    screen.getByText('可判定')
    fireEvent.click(screen.getByRole('button', { name: '移除第 1 条成功标准' }))
    expect(screen.queryByLabelText('成功标准 1')).toBeNull()
  })

  it('flags an unpublished skill and suggests its v2 replacement', () => {
    const base = emptyRobotSpec()
    mount({
      initial: { ...base, name: 'Creator Scout', capability: { ...base.capability, skills: ['outreach-composer'] } },
      capabilities: CATALOG,
    })
    screen.getByText('outreach-composer · 已下架')
    screen.getByText('outreach-composer 已下架，移除它或替换为 outreach-composer-v2。')
  })

  it('adds and removes a skill through the resource picker', () => {
    const { onSubmit } = mount({ capabilities: CATALOG })
    fillBasics()
    fireEvent.click(screen.getByRole('button', { name: /Skills 广场/ }))
    const dialog = screen.getByRole('dialog', { name: '选择技能' })
    fireEvent.click(within(dialog).getByRole('button', { name: /creator-scout/ }))
    fireEvent.click(within(dialog).getByRole('button', { name: /确认使用/ }))
    screen.getByRole('button', { name: '移除 creator-scout' })
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
    expect(onSubmit.mock.calls[0]![0].capability.skills).toEqual(['creator-scout'])
  })

  it('selects plugins and MCP servers from local catalogs', () => {
    mount({ capabilities: CATALOG })
    fillBasics()
    fireEvent.click(screen.getByRole('button', { name: /选择插件/ }))
    let dialog = screen.getByRole('dialog', { name: '选择插件' })
    fireEvent.click(within(dialog).getByRole('button', { name: /marketing-ops/ }))
    fireEvent.click(within(dialog).getByRole('button', { name: /确认使用/ }))
    fireEvent.click(screen.getByRole('button', { name: /选择服务器/ }))
    dialog = screen.getByRole('dialog', { name: '选择 MCP 服务器' })
    fireEvent.click(within(dialog).getByRole('button', { name: /playwright-mcp/ }))
    fireEvent.click(within(dialog).getByRole('button', { name: /确认使用/ }))
    screen.getByRole('button', { name: '移除 marketing-ops' })
    screen.getByRole('button', { name: '移除 playwright-mcp' })
  })

  it('starts a rootless draft in the viewed workspace and browses another folder', async () => {
    const listDirectory = vi.fn(async () => LISTING)
    const pickDirectory = vi.fn(async () => null)
    const { onSubmit } = mount({ capabilities: CATALOG, defaultWorkspaceRoot: '/projects/current', listDirectory, pickDirectory })
    fillBasics()
    screen.getByText('/projects/current')
    fireEvent.click(screen.getByRole('button', { name: '选择目录' }))
    const dialog = screen.getByRole('dialog', { name: '选择工作目录' })
    fireEvent.click(within(dialog).getByRole('button', { name: '浏览文件夹…' }))
    const folder = await screen.findByRole('dialog', { name: '浏览文件夹' })
    await within(folder).findByText('这里没有子文件夹。')
    fireEvent.click(within(folder).getByRole('button', { name: '选择此文件夹' }))
    // The browsed folder becomes the first root (the one the robot works in),
    // and the picker lists it even though the host catalog does not.
    const picked = within(screen.getByRole('dialog', { name: '选择工作目录' }))
    expect(picked.getAllByText('/work/beta').length).toBeGreaterThan(0)
    fireEvent.click(picked.getByRole('button', { name: /确认使用 2 项/ }))
    screen.getByText(/work\/beta/)
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
    expect(onSubmit.mock.calls[0]![0].capability.workspaceRoots).toEqual(['/work/beta', '/projects/current'])
  })

  it('cancels a browse without changing the list and keeps one row when the same folder is picked twice', async () => {
    const listDirectory = vi.fn(async () => LISTING)
    const pickDirectory = vi.fn(async () => null)
    const { onSubmit } = mount({ capabilities: CATALOG, defaultWorkspaceRoot: '/projects/current', listDirectory, pickDirectory })
    fillBasics()
    fireEvent.click(screen.getByRole('button', { name: '选择目录' }))
    const dialog = screen.getByRole('dialog', { name: '选择工作目录' })
    fireEvent.click(within(dialog).getByRole('button', { name: '浏览文件夹…' }))
    const folder = await screen.findByRole('dialog', { name: '浏览文件夹' })
    await within(folder).findByText('这里没有子文件夹。')
    fireEvent.click(within(folder).getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog', { name: '浏览文件夹' })).toBeNull()
    for (const _attempt of [1, 2]) {
      fireEvent.click(within(dialog).getByRole('button', { name: '浏览文件夹…' }))
      const opened = await screen.findByRole('dialog', { name: '浏览文件夹' })
      await within(opened).findByText('这里没有子文件夹。')
      fireEvent.click(within(opened).getByRole('button', { name: '选择此文件夹' }))
    }
    within(dialog).getByText('已选 2 项')
    fireEvent.click(within(dialog).getByRole('button', { name: /确认使用 2 项/ }))
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
    expect(onSubmit.mock.calls[0]![0].capability.workspaceRoots).toEqual(['/work/beta', '/projects/current'])
  })

  it('selects a permission card and a sandbox level', () => {
    const { onSubmit } = mount()
    fillBasics()
    fireEvent.click(screen.getByRole('radio', { name: /可写工作区/ }))
    fireEvent.click(screen.getByRole('radio', { name: '完全隔离' }))
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
    expect(onSubmit.mock.calls[0]![0].capability).toMatchObject({ permissionPreset: 'workspace-write', sandbox: 'full' })
  })

  it('shows permission cards for the deployment presets', () => {
    mount({ presetOptions: [{ value: 'custom-safe', label: 'Custom safe' }] })
    screen.getByRole('radio', { name: /Custom safe/ })
    expect(screen.queryByRole('radio', { name: /不受限/ })).toBeNull()
  })

  it('writes and clears the per-reply token limit from the main form', () => {
    const { onSubmit } = mount()
    fillBasics()
    const limit = screen.getByLabelText('单次回复 Token 上限')
    fireEvent.change(limit, { target: { value: '32000' } })
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
    expect(onSubmit.mock.calls[0]![0].goal.maxOutputTokens).toBe(32_000)
    fireEvent.change(limit, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
    expect(onSubmit.mock.calls[1]![0].goal).not.toHaveProperty('maxOutputTokens')
  })

  it('rejects an invalid token limit and keeps installation disabled', () => {
    const { onSubmit } = mount({ capabilities: CATALOG, defaultWorkspaceRoot: '/work' })
    fillBasics()
    fillCriterion()
    const install = screen.getByRole('button', { name: '安装并启用' }) as HTMLButtonElement
    expect(install.disabled).toBe(false)
    fireEvent.change(screen.getByLabelText('单次回复 Token 上限'), { target: { value: '0' } })
    const main = screen.getByRole('region', { name: '配置表单' })
    within(main).getByText('输出上限必须大于 0。')
    expect(install.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('单次回复 Token 上限'), { target: { value: '2.5' } })
    within(main).getByText('请输入正整数。')
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('keeps the token limit in the main form rather than the advanced page', () => {
    mount()
    fireEvent.click(screen.getByRole('button', { name: /高级设置/ }))
    const advanced = screen.getByRole('region', { name: '高级设置' })
    expect(within(advanced).queryByLabelText('单次回复 Token 上限')).toBeNull()
  })

  it('selects a model route and saves it', () => {
    const { onSubmit } = mount({ models: MODELS })
    fillBasics()
    const trigger = screen.getByRole('button', { name: '选择模型 模型' })
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: /Acme Large/ }))
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
    expect(onSubmit.mock.calls[0]![0].goal.model).toEqual({ provider: 'acme', model: 'acme-large' })
  })

  it('renders the advanced design cards and the more-fields heading', () => {
    mount()
    fireEvent.click(screen.getByRole('button', { name: /高级设置/ }))
    const advanced = screen.getByRole('region', { name: '高级设置' })
    within(advanced).getByText('触发器与定时调度')
    within(advanced).getByText('运行方式、预算与工具门禁')
    within(advanced).getByText('记忆策略与容量配额')
    within(advanced).getByText('子代理协作与防环保护')
    within(advanced).getByText('高级配置防呆拦截与异常状态')
    within(advanced).getByText('更多规格字段')
  })

  it('builds a cron plan from the visual weekday and time controls', () => {
    const base = emptyRobotSpec({ name: 'Creator Scout', mission: 'List creators' })
    const initial = { ...base, goal: { ...base.goal, triggers: [{ kind: 'cron' as const, expression: '0 9 * * 1', timeZone: 'Asia/Shanghai' }] } }
    const { onSubmit } = mount({ initial })
    fireEvent.click(screen.getByRole('button', { name: /高级设置/ }))
    fireEvent.click(screen.getByRole('button', { name: '周四' }))
    fireEvent.click(screen.getByRole('button', { name: '每天' }))
    fireEvent.change(screen.getByLabelText('执行时间'), { target: { value: '10:15' } })
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
    expect(onSubmit.mock.calls[0]![0].goal.triggers).toEqual([{ kind: 'cron', expression: '15 10 * * *', timeZone: 'Asia/Shanghai' }])
  })

  it('edits the guarded budget and timeout enums', () => {
    const { onSubmit } = mount()
    fireEvent.click(screen.getByRole('button', { name: /高级设置/ }))
    fireEvent.click(screen.getByRole('button', { name: '+' }))
    fireEvent.click(screen.getByRole('radio', { name: '30 分钟' }))
    fireEvent.change(screen.getByLabelText('单次预算（USD）'), { target: { value: '2.5' } })
    fillBasics()
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
    expect(onSubmit.mock.calls[0]![0].goal).toMatchObject({ budget: { toolCalls: 105, millis: 1_800_000, cost: 2.5 } })
  })

  it('locks the daily budget and disables workspace write under a read-only preset', () => {
    const base = emptyRobotSpec()
    mount({ initial: { ...base, name: 'Reader', capability: { ...base.capability, permissionPreset: 'readonly' } } })
    fireEvent.click(screen.getByRole('button', { name: /高级设置/ }))
    const daily = screen.getByLabelText('每日预算（USD）') as HTMLInputElement
    expect(daily.disabled).toBe(true)
    screen.getByText('只读权限下工作区写入不可用')
  })

  it('adds a subagent peer and keeps the deployment depth locked', () => {
    const { onSubmit } = mount()
    fillBasics()
    fireEvent.click(screen.getByRole('button', { name: /高级设置/ }))
    screen.getByText('1 层（部署默认）')
    fireEvent.click(screen.getByRole('button', { name: '+ 添加对等机器人' }))
    fireEvent.change(screen.getByLabelText('添加对等机器人'), { target: { value: 'Helper' } })
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
    expect(onSubmit.mock.calls[0]![0].a2a.peers).toEqual([
      { peer: 'Helper', budget: { tokens: 10_000, millis: 60_000, cost: 0, toolCalls: 10 }, requiresApproval: false },
    ])
  })

  it('opens the advanced page on request', () => {
    mount()
    expect(screen.queryByRole('region', { name: '高级设置' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /高级设置/ }))
    const advanced = screen.getByRole('region', { name: '高级设置' })
    within(advanced).getByText('定位与权限')
    within(advanced).getByText('目标与执行')
    expect(screen.queryByRole('region', { name: '配置表单' })).toBeNull()
    fireEvent.click(within(advanced).getByRole('button', { name: /返回配置/ }))
    screen.getByRole('region', { name: '配置表单' })
  })

  it('opens advanced settings when the provider rejects an advanced field', () => {
    mount({ issues: [{ path: 'capability.tools', message: 'tools overlap' }] })
    const advanced = screen.getByRole('region', { name: '高级设置' })
    within(advanced).getByText('定位与权限')
    within(advanced).getByText('tools overlap')
  })

  it('keeps the required hint after an empty save attempt', () => {
    mount()
    fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
    screen.getAllByText('必填')
  })
})
