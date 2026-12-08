// @vitest-environment jsdom
/** The browser contribution mounts its Remote, registrations, notice, and navigation, then leaves cleanly. */
import assert from 'node:assert/strict'
import { Context, Service } from '@tomato/cordis'
import { expect, it, vi } from 'vitest'
import { SlotRegistry } from '@tomato/client-ui-renderer/client'
import { LocaleRuntime } from '@tomato/client-locale/client'
import type { ObservableSnapshot } from '@tomato/client-store'
import type { TypertRemoteContribution } from '@tomato/typert-protocol'
import { apply, inject, ROW_PAGE_SETTLE_MS } from '../src/client/index.ts'
import { POLL_INTERVAL_MS } from '../src/client/controller.ts'
import type { MuseInsightsSnapshot } from '../src/types.ts'

const snapshot: MuseInsightsSnapshot = {
  available: true,
  day: '2026-11-02',
  recap: {
    day: '2026-11-02', generatedAt: 1, source: 'local', headline: '', summary: '', workItems: [], openTasks: [], sessions: [], messageCount: 0,
  },
  unfinished: { analyzedAt: 0, tasks: [] },
  analyzing: false,
  noticeIntervalMs: 60 * 60_000,
  taskNoticeIntervalMs: 60 * 60_000,
}

/** Registration shape the fake tab registry receives. */
interface TabDefinition {
  readonly id: string
  readonly kind: string
  readonly title: () => string
  readonly guide: readonly { readonly title: () => string; readonly description?: () => string }[]
}

interface MountedSidebar {
  readonly mounted: ObservableSnapshot<string | undefined>
  readonly openTab: ReturnType<typeof vi.fn<(kind: string, options?: { params?: { view?: string } }) => void>>
  tabsIn(sessionId: string): readonly { readonly id: string }[]
  setMounted(value: string | undefined): void
}

function sidebar(): MountedSidebar {
  let value: string | undefined
  const listeners = new Set<() => void>()
  const openTab = vi.fn<(kind: string, options?: { params?: { view?: string } }) => void>()
  return {
    mounted: {
      getSnapshot: () => value,
      subscribe: (listener) => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
    },
    openTab,
    tabsIn: () => [{ id: 'tab1' }],
    setMounted(next) {
      value = next
      for (const listener of [...listeners]) listener()
    },
  }
}

/** The tab injection face each page registration must expose. */
interface TabFace {
  readonly hooks: { readonly insights: ObservableSnapshot<unknown> }
  readonly onRefresh: (signal?: AbortSignal) => Promise<void>
  readonly workItemBindings?: BindingFace
}

/** One detail page's durable binding, as its signatures reach it. */
interface BindingFace {
  read(session: string, tab: string): unknown
  write(session: string, tab: string, target: { day: string; title: string }): void
}

/** The chip injection face the work item page's title registration must expose. */
interface TitleFace {
  readonly workItemBindings: BindingFace
}

/** The notice injection face the overlay registration must expose. */
interface NoticeFace {
  readonly onOpen: (view: 'recap' | 'unfinished') => void
  readonly onDismiss: () => void
}

function assertTabFace(value: Record<string, unknown>): asserts value is Record<string, unknown> & TabFace {
  assert(typeof value.onRefresh === 'function')
  assert(typeof value.hooks === 'object' && value.hooks !== null)
}

function assertNoticeFace(value: Record<string, unknown>): asserts value is Record<string, unknown> & NoticeFace {
  assert(typeof value.onOpen === 'function')
  assert(typeof value.onDismiss === 'function')
}

function assertTitleFace(value: Record<string, unknown>): asserts value is Record<string, unknown> & TitleFace {
  assert(typeof value.workItemBindings === 'object' && value.workItemBindings !== null)
}

it('mounts the Remote, its page type, notice, and navigation face, then withdraws both halves', async () => {
  const ctx = new Context()
  const unmount = vi.fn(async () => {})
  class TestRemote extends Service {
    constructor() { super(ctx, 'remote') }
    async $mount(value: TypertRemoteContribution) {
      expect((value as { spec?: { package?: string } }).spec?.package).toBe('@tomato/experimental-muse-insights')
      return unmount
    }
  }
  new TestRemote()
  const sidebarRight = sidebar()
  const startSession = vi.fn(() => {
    queueMicrotask(() => { sidebarRight.setMounted('session-2') })
  })
  const register = vi.fn<(definition: TabDefinition) => () => void>(() => () => {})
  const snapshotCall = vi.fn(async () => ({ ok: true as const, value: snapshot }))
  const refreshCall = vi.fn(async () => ({ ok: true as const, value: snapshot }))
  const configScope = {
    getSnapshot: () => ({
      status: 'ready' as const,
      value: { recapNoticeMinutes: 240, summaryIntervalMinutes: 120 },
      base: {}, user: {}, writable: true, revision: 1,
    }),
    subscribe: () => () => {},
    mutate: async () => true,
  }
  ctx.provide('remote.museInsights', { snapshot: snapshotCall, refresh: refreshCall } as never)
  ctx.provide('remote.credentials', { set: vi.fn(async () => ({ ok: true as const, value: undefined })) } as never)
  ctx.provide('sidebarRightTabs', { register } as never)
  ctx.provide('sidebarRight', sidebarRight as never)
  ctx.provide('uiWorkspace', { startSession } as never)
  const emptyWindow = { entries: [], hasMore: false, revision: 0, change: { kind: 'append', entries: [] } }
  ctx.provide('sessions', {
    binding: (id: string) => id === 'missing'
      ? undefined
      : { eventSource: { getSnapshot: () => emptyWindow, subscribe: () => () => {} } },
  } as never)
  ctx.provide('configForms', {
    get: () => configScope,
    whileServed: (namespaces: readonly string[], served: (available: ReadonlySet<string>) => () => void) => served(new Set(namespaces)),
  } as never)
  ctx.provide('locale', new LocaleRuntime(ctx))
  await ctx.plugin(SlotRegistry)
  ctx.slots.register({
    name: 'root',
    children: {
      'sidebar.right.pane.tab': { kind: 'keyed', scope: 'session' },
      'sidebar.right.pane.tab.title': { kind: 'keyed', scope: 'session' },
      'shell.overlay': { kind: 'list', scope: 'root' },
      'plugins.row.config': { kind: 'keyed', scope: 'root' },
      'conversation.view': { kind: 'list', scope: 'session' },
    },
  } as never, () => null)

  const dispose = await apply(ctx)
  expect(inject).toContain('sidebarRight')
  expect(register).toHaveBeenCalledTimes(2)
  const definition = register.mock.calls[0]?.[0]
  assert(definition !== undefined)
  expect(definition.kind).toBe('muse-insights')
  expect(definition.id).toBe('@tomato/experimental-muse-insights/recap')
  expect(definition.title()).toBe('Daily recap')
  expect(definition.guide).toHaveLength(1)
  const guide = definition.guide[0]
  assert(guide !== undefined)
  expect(guide.title()).toBe('Daily recap and tasks')
  expect(guide.description?.()).toBe('Today’s work summary and unfinished tasks')
  const itemDefinition = register.mock.calls[1]?.[0]
  assert(itemDefinition !== undefined)
  expect(itemDefinition.kind).toBe('museInsightsWorkItem')
  expect(itemDefinition.id).toBe('@tomato/experimental-muse-insights/work-item')
  expect(itemDefinition.title()).toBe('Work item')
  expect(ctx.slots.entries('sidebar.right.pane.tab')).toHaveLength(2)
  expect(ctx.slots.entries('sidebar.right.pane.tab.title')).toHaveLength(1)
  expect(ctx.slots.entries('shell.overlay')).toHaveLength(1)
  const tabEntry = ctx.slots.entries('sidebar.right.pane.tab')[0]!
  assert(typeof tabEntry.inject === 'function')
  const tabFace = tabEntry.inject()
  assertTabFace(tabFace)
  await tabFace.onRefresh()
  expect(refreshCall).toHaveBeenCalledTimes(1)
  const itemEntry = ctx.slots.entries('sidebar.right.pane.tab')[1]!
  assert(typeof itemEntry.inject === 'function')
  const itemFace = itemEntry.inject()
  assertTabFace(itemFace)
  await itemFace.onRefresh()
  expect(refreshCall).toHaveBeenCalledTimes(2)
  assert(itemFace.workItemBindings !== undefined)
  itemFace.workItemBindings.write('session-1', 'tab1', { day: '2026-11-02', title: 'Draft the plan' })
  expect(itemFace.workItemBindings.read('session-1', 'tab1')).toEqual({ day: '2026-11-02', title: 'Draft the plan' })
  const titleEntry = ctx.slots.entries('sidebar.right.pane.tab.title')[0]!
  assert(typeof titleEntry.inject === 'function')
  assertTitleFace(titleEntry.inject())
  const memoryEntry = ctx.slots.entries('conversation.view')[0]!
  expect(memoryEntry.options.id).toBe('memory')
  const memoryLabel = memoryEntry.options.label
  expect(typeof memoryLabel === 'function' ? memoryLabel() : memoryLabel).toBe('Memory')
  const noticeEntry = ctx.slots.entries('shell.overlay')[0]!
  assert(typeof noticeEntry.inject === 'function')
  const noticeFace = noticeEntry.inject()
  assertNoticeFace(noticeFace)
  await vi.waitFor(() => { expect(snapshotCall).toHaveBeenCalled() })
  noticeFace.onOpen('recap')
  expect(startSession).toHaveBeenCalledTimes(1)
  await vi.waitFor(() => {
    expect(sidebarRight.openTab).toHaveBeenCalledWith('muse-insights', { params: { view: 'recap' } })
  })
  noticeFace.onDismiss()
  await vi.waitFor(() => {
    expect(ctx.slots.entries('plugins.row.config').some(entry => entry.options.key === '@tomato/experimental-muse-bundle#optional-muse-insights')).toBe(true)
  })
  const configEntry = ctx.slots.entries('plugins.row.config')
    .find(entry => entry.options.key === '@tomato/experimental-muse-bundle#optional-muse-insights')
  assert(configEntry !== undefined)
  assert(typeof configEntry.inject === 'function')
  const configFace = configEntry.inject()
  assert(typeof configFace.hooks === 'object' && configFace.hooks !== null)
  assert(typeof configFace.save === 'function')
  assert(typeof configFace.discard === 'function')
  await dispose()
  expect(ctx.slots.entries('sidebar.right.pane.tab')).toHaveLength(0)
  expect(ctx.slots.entries('sidebar.right.pane.tab.title')).toHaveLength(0)
  expect(ctx.slots.entries('shell.overlay')).toHaveLength(0)
  expect(ctx.slots.entries('conversation.view')).toHaveLength(0)
  expect(ctx.slots.entries('plugins.row.config')).toHaveLength(0)
  expect(unmount).toHaveBeenCalledTimes(1)
  await ctx.fiber.dispose()
  expect(POLL_INTERVAL_MS).toBeGreaterThan(0)
})

it('pages the schema rows the Plugins page holds no entry for, and yields a key a companion registers', async () => {
  vi.useFakeTimers()
  try {
    const ctx = new Context()
    const unmount = vi.fn(async () => {})
    class TestRemote extends Service {
      constructor() { super(ctx, 'remote') }
      async $mount() { return unmount }
    }
    new TestRemote()
    const sidebarRight = sidebar()
    ctx.provide('remote.museInsights', { snapshot: vi.fn(async () => ({ ok: true as const, value: snapshot })), refresh: vi.fn() } as never)
    ctx.provide('remote.credentials', { set: vi.fn(async () => ({ ok: true as const, value: undefined })) } as never)
    ctx.provide('sidebarRightTabs', { register: () => () => {} } as never)
    ctx.provide('sidebarRight', sidebarRight as never)
    ctx.provide('uiWorkspace', { startSession: () => {} } as never)
    const emptyWindow = { entries: [], hasMore: false, revision: 0, change: { kind: 'append', entries: [] } }
    ctx.provide('sessions', {
      binding: (id: string) => id === 'missing'
        ? undefined
        : { eventSource: { getSnapshot: () => emptyWindow, subscribe: () => () => {} } },
    } as never)
    const scope = {
      getSnapshot: () => ({ status: 'ready' as const, value: {}, base: {}, user: {}, writable: true, revision: 1 }),
      subscribe: () => () => {},
      mutate: async () => true,
    }
    ctx.provide('configForms', { get: () => scope, whileServed: (namespaces: readonly string[], served: (available: ReadonlySet<string>) => () => void) => served(new Set(namespaces)) } as never)
    ctx.provide('locale', new LocaleRuntime(ctx))
    await ctx.plugin(SlotRegistry)
    ctx.slots.register({
      name: 'root',
      children: { 'plugins.row.config': { kind: 'keyed', scope: 'root' }, 'conversation.view': { kind: 'list', scope: 'session' } },
    } as never, () => null)
    // A companion already pages the focus row.
    ctx.slots.register({
      name: 'plugins.row.config', key: '@tomato/experimental-muse-bundle#optional-focus', locale: 'museInsights', inject: () => ({}),
    }, () => null)

    const dispose = await apply(ctx)
    await vi.advanceTimersByTimeAsync(ROW_PAGE_SETTLE_MS)
    const keys = ctx.slots.entries('plugins.row.config').map(entry => entry.options.key).sort()
    expect(keys).toEqual([
      '@tomato/experimental-muse-bundle#optional-embeddings-http',
      '@tomato/experimental-muse-bundle#optional-focus',
      '@tomato/experimental-muse-bundle#optional-memory',
      '@tomato/experimental-muse-bundle#optional-memory-dream',
      '@tomato/experimental-muse-bundle#optional-muse-insights',
      '@tomato/experimental-muse-bundle#optional-tool-memory',
    ])
    const memory = ctx.slots.entries('plugins.row.config').find(entry => entry.options.key === '@tomato/experimental-muse-bundle#optional-memory')
    assert(memory !== undefined)
    const face = (memory.inject as () => { title?: unknown; controller?: unknown; useRow?: unknown })()
    assert(typeof face.title === 'function')
    assert(typeof face.controller === 'object' && face.controller !== null)
    await dispose()
    expect(ctx.slots.entries('plugins.row.config').map(entry => entry.options.key)).toEqual(['@tomato/experimental-muse-bundle#optional-focus'])
    await ctx.fiber.dispose()
  } finally {
    vi.useRealTimers()
  }
})
