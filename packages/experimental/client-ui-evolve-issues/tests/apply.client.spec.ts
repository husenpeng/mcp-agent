/** The browser half mounts its Remote contribution, registers the panel into the Trajectory list, forwards its face, and leaves cleanly. */
import { Context, Service } from '@tomato/cordis'
import { SlotRegistry } from '@tomato/client-ui-renderer/client'
import { LocaleRuntime } from '@tomato/client-locale/client'
import type { TypertRemoteContribution } from '@tomato/typert-protocol'
import { describe, expect, it, vi } from 'vitest'
import { apply, inject, NS } from '../src/client/index.ts'
import type { IssuePanelInjected } from '../src/client/index.ts'
import type { IssueFixResult, IssueIgnoreResult, IssueListResult } from '../src/types.ts'

const EMPTY_LIST: IssueListResult = { available: true, issues: [] }
const FIX_OK: IssueFixResult = { ok: true, prompt: 'fix it', workspacePath: '/work/registered' }

interface Bench {
  readonly ctx: Context
  readonly slots: SlotRegistry
  readonly face: IssuePanelInjected
  readonly unmount: ReturnType<typeof vi.fn>
  readonly mounted: TypertRemoteContribution[]
  readonly connectWorkspace: ReturnType<typeof vi.fn>
  readonly openSession: ReturnType<typeof vi.fn>
  readonly prompt: ReturnType<typeof vi.fn>
}

/**
 * Mount the slot tree the panel registers into and the browser half over scripted services.
 * @param script - Remote answers, Workspace registry rows, and whether the locale registration throws.
 * @returns the registered face and the service spies.
 */
async function bench(script: {
  remote?: Partial<Record<'list' | 'ignore' | 'fix', () => Promise<unknown>>>
  workspaces?: readonly string[]
  failLocale?: boolean
  connectWorkspace?: () => Promise<string>
} = {}): Promise<Bench> {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  ctx.slots.register({ name: 'root', children: { 'conversation.view': { kind: 'single', scope: 'session' } } } as never, () => null)
  ctx.slots.register({
    name: 'conversation.view',
    children: { 'conversation.trajectory.issues': { kind: 'list', scope: 'session' } },
  } as never, () => null)
  const unmount = vi.fn(async () => {})
  const mounted: TypertRemoteContribution[] = []
  class TestRemote extends Service {
    constructor() { super(ctx, 'remote') }
    async $mount(value: TypertRemoteContribution) {
      mounted.push(value)
      return unmount
    }
  }
  new TestRemote()
  const remote = {
    list: vi.fn(async () => ({ ok: true as const, value: EMPTY_LIST })),
    ignore: vi.fn(async () => ({ ok: true as const, value: { ok: true as const } satisfies IssueIgnoreResult })),
    fix: vi.fn(async () => ({ ok: true as const, value: FIX_OK })),
    ...script.remote,
  }
  ctx.provide('remote.evolveIssues', remote as never)
  if (script.failLocale) {
    ctx.provide('locale', {
      register: () => { throw new Error('dictionary rejected') },
      bind: () => () => '',
    } as never)
  } else {
    const locale = new LocaleRuntime(ctx)
    locale.setLocale('zh')
    ctx.provide('locale', locale)
  }
  const prompt = vi.fn(async () => ({ ok: true as const, value: { accepted: true as const } }))
  ctx.provide('sessions', {
    binding: (id: string) => id === 'missing' ? undefined : { session: { prompt } },
  } as never)
  ctx.provide('workspaces', {
    list: { getSnapshot: () => ({ items: (script.workspaces ?? ['/work/registered']).map(path => ({ workspaceId: `ws-${path}`, path, sessionIds: [] })) }) },
  } as never)
  const connectWorkspace = vi.fn(script.connectWorkspace ?? (async () => 'session-new'))
  const openSession = vi.fn()
  ctx.provide('uiWorkspace', { connectWorkspace, openSession } as never)
  const fiber = ctx.plugin({ inject: [...inject], apply })
  await fiber.await()
  const entry = ctx.slots.entries('conversation.trajectory.issues')[0]
  if (entry === undefined) throw new Error('panel entry missing')
  const injectFace = entry.inject as (sessionId: string) => object
  const face = injectFace('session-current') as IssuePanelInjected
  return { ctx, slots: ctx.slots, face, unmount, mounted, connectWorkspace, openSession, prompt }
}

describe('client-ui-evolve-issues apply', () => {
  it('declares the services it uses', () => {
    expect(inject).toEqual(['remote', 'slots', 'locale', 'sessions', 'uiWorkspace', 'workspaces'])
  })

  it('mounts the generated contribution once and registers one panel entry in its namespace', async () => {
    const { ctx, slots, unmount, mounted } = await bench()
    expect(mounted).toHaveLength(1)
    const entry = slots.entries('conversation.trajectory.issues')[0]
    expect(entry?.options).toMatchObject({ id: 'evolve-issues' })
    expect(entry?.locale).toBe(NS)
    expect(ctx.locale.bind(NS)('title', { count: 1 })).toBe('待修复 issue（1）')
    expect(unmount).not.toHaveBeenCalled()
    await ctx.fiber.dispose()
  })

  it('reads and decides through the Remote namespace, unwrapping its results and surfacing a transport failure', async () => {
    const { face, ctx } = await bench({
      remote: {
        list: vi.fn(async () => ({ ok: false as const, error: new Error('remote down') })),
        ignore: vi.fn(async () => ({ ok: false as const, error: new Error('remote down') })),
      },
    })
    await expect(face.loadIssues()).rejects.toThrow('remote down')
    await expect(face.ignoreIssue('sig')).rejects.toThrow('remote down')
    await ctx.fiber.dispose()
  })

  it('unwraps a successful list and ignore', async () => {
    const { face, ctx } = await bench()
    expect(await face.loadIssues()).toEqual(EMPTY_LIST)
    expect(await face.ignoreIssue('sig')).toEqual({ ok: true })
    await ctx.fiber.dispose()
  })

  it('starts the fix Session in the registered workspace of the issue', async () => {
    const { face, connectWorkspace, openSession, prompt, ctx } = await bench()
    expect(await face.fixIssue('sig')).toEqual({ ok: true })
    expect(connectWorkspace).toHaveBeenCalledWith('ws-/work/registered')
    expect(openSession).toHaveBeenCalledWith('session-new')
    expect(prompt).toHaveBeenCalledWith([{ type: 'text', text: 'fix it' }], 'queue')
    await ctx.fiber.dispose()
  })

  it('queues the fix behind the localized note in the current Session when the workspace is not registered', async () => {
    const { face, connectWorkspace, prompt, ctx } = await bench({ workspaces: [] })
    expect(await face.fixIssue('sig')).toEqual({ ok: true })
    expect(connectWorkspace).not.toHaveBeenCalled()
    expect(prompt).toHaveBeenCalledWith([{
      type: 'text',
      text: '（该 issue 属于工作区 /work/registered，请在该目录下修复）\nfix it',
    }], 'queue')
    await ctx.fiber.dispose()
  })

  it('returns a Host refusal as it came and starts nothing', async () => {
    const { face, connectWorkspace, prompt, ctx } = await bench({
      remote: { fix: vi.fn(async () => ({ ok: true as const, value: { ok: false as const, code: 'not-visible' as const } satisfies IssueFixResult })) },
    })
    expect(await face.fixIssue('sig')).toEqual({ ok: false, code: 'not-visible' })
    expect(connectWorkspace).not.toHaveBeenCalled()
    expect(prompt).not.toHaveBeenCalled()
    await ctx.fiber.dispose()
  })

  it('answers a failed launch as launch-failed and logs it', async () => {
    const refused = await bench({ remote: { fix: vi.fn(async () => ({ ok: false as const, error: new Error('remote down') })) } })
    const warn = vi.spyOn(refused.ctx.logger, 'warn').mockImplementation(() => {})
    expect(await refused.face.fixIssue('sig')).toEqual({ ok: false, code: 'launch-failed' })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('remote down'))
    await refused.ctx.fiber.dispose()

    const missing = await bench({ connectWorkspace: async () => 'missing' })
    expect(await missing.face.fixIssue('sig')).toEqual({ ok: false, code: 'launch-failed' })
    await missing.ctx.fiber.dispose()

    const declining = await bench()
    declining.prompt.mockResolvedValueOnce({ ok: false as const, error: new Error('refused') })
    expect(await declining.face.fixIssue('sig')).toEqual({ ok: false, code: 'launch-failed' })
    await declining.ctx.fiber.dispose()

    const throwing = await bench({ connectWorkspace: async () => { throw new Error('workspace offline') } })
    expect(await throwing.face.fixIssue('sig')).toEqual({ ok: false, code: 'launch-failed' })
    await throwing.ctx.fiber.dispose()

    const oddThrow = await bench({ connectWorkspace: async () => { throw 'workspace offline' } })
    const oddWarn = vi.spyOn(oddThrow.ctx.logger, 'warn').mockImplementation(() => {})
    expect(await oddThrow.face.fixIssue('sig')).toEqual({ ok: false, code: 'launch-failed' })
    expect(oddWarn).toHaveBeenCalledWith('evolve issues: fix Session launch failed: workspace offline')
    await oddThrow.ctx.fiber.dispose()
  })

  it('withdraws the panel before the Remote contribution on teardown', async () => {
    const { ctx, slots, unmount } = await bench()
    expect(slots.entries('conversation.trajectory.issues')).toHaveLength(1)
    await ctx.fiber.dispose()
    expect(slots.entries('conversation.trajectory.issues')).toHaveLength(0)
    expect(unmount).toHaveBeenCalledTimes(1)
  })

  it('unmounts the contribution and rethrows when the registration fails', async () => {
    const ctx = new Context()
    await ctx.plugin(SlotRegistry).await()
    const unmount = vi.fn(async () => {})
    class TestRemote extends Service {
      constructor() { super(ctx, 'remote') }
      async $mount() { return unmount }
    }
    new TestRemote()
    ctx.provide('remote.evolveIssues', {} as never)
    ctx.provide('locale', { register: () => { throw new Error('dictionary rejected') }, bind: () => () => '' } as never)
    ctx.provide('sessions', {} as never)
    ctx.provide('uiWorkspace', {} as never)
    ctx.provide('workspaces', {} as never)
    const fiber = ctx.plugin({ inject: [...inject], apply })
    await expect(fiber.await()).rejects.toThrow('dictionary rejected')
    expect(unmount).toHaveBeenCalledTimes(1)
    expect(ctx.slots.entries('conversation.trajectory.issues')).toHaveLength(0)
    await ctx.fiber.dispose()
  })
})
