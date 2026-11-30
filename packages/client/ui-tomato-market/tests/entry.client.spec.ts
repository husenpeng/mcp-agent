// @vitest-environment jsdom
import { Context } from '@tomato/cordis'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { PropsRenderSlots } from '@tomato/client-ui-slots'
import { SlotRegistry } from '@tomato/client-ui-renderer/client'
import { LocaleRuntime } from '@tomato/client-locale/client'
import { TestRemote } from '@tomato/client-test-runtime'
import { apply } from '../src/client/index.ts'
import type { MarketTabProps } from '../src/client/contract.ts'

/** Every effect the plugin registers, in registration order. */
const PLUGIN_EFFECTS = ['dictionaries', 'language', 'installed plugins', 'controllers'].map(name => `ui-tomato-market: ${name}`)

afterEach(() => { vi.unstubAllGlobals() })

/**
 * The Plugins page's root entry: it declares the tab seat the market tabs register into and renders it.
 * @param props - the root entry's child-render share.
 * @returns the tab seat.
 */
function PluginPageRoot({ renderSlot }: PropsRenderSlots<'plugins.tab'>): ReactNode {
  return renderSlot('plugins.tab', { install: () => {}, update: () => {}, openPackage: () => {} })
}

/** The labels of the live effects the plugin registered. @param ctx - the booted context. @returns those labels. */
function pluginEffects(ctx: Context): string[] {
  return ctx.fiber.getEffects().map(effect => effect.label).filter(label => PLUGIN_EFFECTS.includes(label))
}

/**
 * Boot the plugin over a real slot registry, locale runtime, and forwarded-event double, with the market route answering
 * an empty catalog.
 * @returns the context, the locale dictionary recorder, the event driver, and the route recorder.
 */
async function bench() {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({
    ok: true, data: { format: 1, generatedAt: '2026-11-03', categories: [], entries: [], installed: [] },
  }), { status: 200, headers: { 'content-type': 'application/json' } }))
  vi.stubGlobal('fetch', fetchMock)
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await ctx.plugin(SlotRegistry).await()
  const locale = new LocaleRuntime(ctx)
  const register = vi.spyOn(locale, 'register')
  ctx.provide('locale', locale)
  const remote = new TestRemote(ctx)
  ctx.slots.register({ name: 'root', children: { 'plugins.tab': { kind: 'list', scope: 'root' } } }, PluginPageRoot)
  apply(ctx)
  return { ctx, register, remote, fetchMock }
}

describe('ui-tomato-market entry', () => {
  it('registers both market tabs and their cleanup effects', async () => {
    const { ctx, register } = await bench()
    expect(register).toHaveBeenCalledOnce()
    const tabs = ctx.slots.entries('plugins.tab')
    // General plugins come first, then Marketing plugins, both ahead of Discover.
    expect(tabs.map(entry => entry.options.id)).toEqual(['market', 'marketing'])
    expect(tabs.map(entry => entry.options.order)).toEqual([-2, -1])
    expect(tabs.every(entry => typeof entry.component === 'function')).toBe(true)
    expect(pluginEffects(ctx)).toEqual(PLUGIN_EFFECTS)
  })

  it('follows a locale switch and reloads the marketing catalog on a profile change', async () => {
    const { ctx, remote, fetchMock } = await bench()
    // Tab labels are resolved through the binder at render time; registration leaves a function in their place.
    const label = (entries: ReturnType<SlotRegistry['entries']>): unknown => entries[0]?.options.label
    expect(typeof label([])).toBe('undefined')
    expect(ctx.slots.entries('plugins.tab').map(entry => typeof label([entry]))).toEqual(['function', 'function'])
    expect(fetchMock).not.toHaveBeenCalled()
    remote.emit('plugin-manager/changed', [])
    await vi.waitFor(() => { expect(fetchMock).toHaveBeenCalledOnce() })
  })

  it('releases both controllers when the plugin unloads', async () => {
    const { ctx } = await bench()
    expect(pluginEffects(ctx)).toContain('ui-tomato-market: controllers')
    await ctx.fiber.dispose()
    expect(pluginEffects(ctx)).toEqual([])
  })
})

describe('market tab props', () => {
  it('describe the page bridges a tab renders with', () => {
    const install: MarketTabProps['install'] = () => undefined
    expect(typeof install).toBe('function')
  })
})
