/** Optional Computer Use controls mounted through existing plugin-page and overlay slots. */
import type { Context } from '@tomato/cordis'
import type {} from '@tomato/cua/remote'
import type { TypertRemoteContribution } from '@tomato/typert-protocol'
import type {} from '@tomato/api-remotes/client'
import type {} from '@tomato/client-locale/client'
import type {} from '@tomato/client-ui-renderer/client'
import type {} from '@tomato/client-ui-layout/client'
import type {} from '@tomato/client-ui-plugin-manager/client'
import type {} from '@tomato/client-ui-settings/client'
import { createSnapshotStore } from '@tomato/client-store'
import type { ComposerChainProps } from '@tomato/client-ui-conversation/client'
import type { CuaLiveControlStatus } from '../access-types.ts'
import { ApplicationApproval, selectApplicationApproval } from './ApplicationApproval.tsx'
import { PermissionController } from './controller.ts'
import { CuaLiveNoticeToast, type CuaLiveNotice, type CuaLiveNoticeFace } from './LiveLauncher.tsx'
import { PermissionPanel, PermissionSetup, PermissionToast, type CuaLiveSettingsValues } from './PermissionPanel.tsx'
import { en, ja, es, fr, de, ru, pt, NS, zh, type CuaPermissionLocaleKey } from './locales.ts'

declare module '@tomato/client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Native permission controls and application consent. */
    cuaPermissions: CuaPermissionLocaleKey
  }
}

/** Existing browser registries needed by the optional permission UI. */
export const inject = ['remote', 'slots', 'locale', 'configForms']

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message.trim()
  if (typeof error === 'string') return error.trim()
  if (typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string') return error.message.trim()
  return ''
}

/**
 * Mount the optional permission Remote and its browser controls.
 * @param ctx Browser plugin context.
 * @param contribution Generated permission Remote definitions.
 * @returns Cleanup for the optional Remote and UI registrations.
 */
export async function mountCuaPermissions(ctx: Context, contribution: TypertRemoteContribution): Promise<() => Promise<void>> {
  const transport = ctx.plugin(async (owner) => { await owner.remote.$mount(contribution) })
  const ui = ctx.inject(['remote.cuaAccess', 'slots', 'locale'], (ctx) => {
    ctx.effect(() => ctx.locale.register(NS, { en, zh, ja, es, fr, de, ru, pt }))
    const controller = new PermissionController(ctx.remote.cuaAccess, () => ctx.locale.getSnapshot().active)
    const face = controller.face()
    ctx.slots.inject('conversation.composer', () => ctx.slots.register({
      name: 'conversation.composer', priority: -1, locale: NS,
      select: ({ pendingInteraction }: ComposerChainProps) => selectApplicationApproval(pendingInteraction),
      inject: () => ({ resolveText: (text: { en: string; [locale: string]: string }) => ctx.locale.resolveText(text) }),
    }, ApplicationApproval))
    ctx.inject(['pluginChanges'], (scope) => {
      const changes = scope.pluginChanges.bundle('@tomato/cua-bundle')
      const synchronize = () => { controller.setChanging(changes.getSnapshot()) }
      synchronize()
      scope.effect(() => {
        const unsubscribe = changes.subscribe(synchronize)
        return () => { unsubscribe(); controller.setChanging(false) }
      })
    })
    const liveStatusStore = createSnapshotStore<CuaLiveControlStatus>({
      supported: false, active: false, degraded: false, preempted: false, muted: false, cursorSpeed: 1,
    })
    const liveNoticeStore = createSnapshotStore<CuaLiveNotice | null>(null)
    let liveNoticeSequence = 0
    const refreshLive = (): void => {
      if (typeof ctx.remote.cuaAccess.liveStatus !== 'function') return
      void ctx.remote.cuaAccess.liveStatus().then((result) => {
        if (result.ok) liveStatusStore.set(result.value)
      }).catch(() => undefined)
    }
    const reportLiveError = (error: unknown, active = liveStatusStore.getSnapshot().active): void => {
      liveNoticeStore.set({
        id: ++liveNoticeSequence,
        operation: active ? 'stop' : 'start',
        message: errorMessage(error),
      })
      refreshLive()
    }
    const dismissLiveNotice = (): void => { liveNoticeStore.set(null) }
    const toggleLive = async (sessionId?: string): Promise<void> => {
      if (typeof ctx.remote.cuaAccess.liveToggle !== 'function') {
        throw new Error('CUA Live is unavailable on this host')
      }
      const result = await ctx.remote.cuaAccess.liveToggle(sessionId)
      if (!result.ok) throw result.error
      liveStatusStore.set(result.value)
      dismissLiveNotice()
    }
    refreshLive()
    const liveNoticeFace: CuaLiveNoticeFace = {
      hooks: { cuaLiveNotice: liveNoticeStore },
      dismissLiveNotice,
    }
    const desktopLive = (globalThis as { tomatoDesktop?: { cuaLive?: { subscribeToggle?: (cb: () => void) => () => void } } })
      .tomatoDesktop?.cuaLive
    if (desktopLive?.subscribeToggle !== undefined) {
      const unsubscribeHotkey = desktopLive.subscribeToggle(() => {
        void toggleLive().catch((error: unknown) => { reportLiveError(error) })
      })
      ctx.effect(() => unsubscribeHotkey)
    }
    const preset = ctx.configForms.get<{ default: string; selectedDefault?: string }>('agent-preset-registry')
    const liveSettings = ctx.configForms.get<CuaLiveSettingsValues>('cua-live')
    const settings = {
      ...face,
      hooks: { ...face.hooks, cuaDefaultPreset: preset, cuaLiveSettings: liveSettings, cuaLiveStatus: liveStatusStore },
      setPtcDefault: () => preset.set('selectedDefault', 'ptc'),
      toggleLive,
      saveLiveSettings: async (patch: CuaLiveSettingsValues) => {
        const ops = [
          { op: 'set' as const, path: ['primaryProvider'], value: patch.primaryProvider ?? '' },
          { op: 'set' as const, path: ['primaryModel'], value: patch.primaryModel ?? '' },
          { op: 'set' as const, path: ['fallbackRoutes'], value: patch.fallbackRoutes ?? [] },
          { op: 'set' as const, path: ['reviewerProvider'], value: patch.reviewerProvider ?? '' },
          { op: 'set' as const, path: ['reviewerModel'], value: patch.reviewerModel ?? '' },
          { op: 'set' as const, path: ['privacyBlocklist'], value: patch.privacyBlocklist ?? [] },
        ]
        return liveSettings.mutate(ops)
      },
      setPersistentPtc: async () => {
        const result = await ctx.remote.cuaAccess.enablePersistentPtc(); if (!result.ok) throw result.error
        face.refresh()
        return true
      },
    }
    ctx.effect(() => () => controller.dispose())
    ctx.on('connection/reset', () => { face.refresh(); refreshLive() })
    ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
      name: 'plugins.bundle.config', key: '@tomato/cua-bundle', locale: NS, inject: () => settings,
    }, PermissionPanel))
    ctx.slots.inject('plugins.bundle.activation', () => ctx.slots.register({
      name: 'plugins.bundle.activation', key: '@tomato/cua-bundle', locale: NS, inject: () => face,
    }, PermissionSetup))
    ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay', id: 'cua-permission-outcome', locale: NS, inject: () => face,
    }, PermissionToast))
    ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay', id: 'cua-live-notice', locale: NS, inject: () => liveNoticeFace,
    }, CuaLiveNoticeToast))
  })
  const dispose = ctx.effect(function* () {
    yield transport.dispose
    yield ui.dispose
  }, 'cua-permissions.mount')
  try { await Promise.all([transport, ui]) } catch (error) { await dispose(); throw error }
  return dispose
}
