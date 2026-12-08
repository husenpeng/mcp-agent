/**
 * Browser half of the issue worklist: mounts this package's Host Remote
 * contribution, then fills the Trajectory view's `conversation.trajectory.issues`
 * list with one panel per Session.
 *
 * The Remote contribution is mounted here rather than in the central
 * `@tomato/api-remotes` assembly because this package is optional and
 * experimental; the assembly cannot depend on it. The UI waits for the
 * namespace with `ctx.inject` after the mount, so a failed mount never leaves
 * registrations behind.
 * @module @tomato/client-ui-evolve-issues/client
 */

// Type-only: the locale plugin's Context merge (ctx.locale).
import type {} from '@tomato/client-locale/client'
// Type-only: the Remote carrier's Context merge (ctx.remote) and the generated
// `evolveIssues` namespace declaration.
import type {} from '@tomato/api-remotes/client'
import type {} from '@tomato/api-session-controller/client'
import type {} from '@tomato/api-workspace-controller/client'
// Type-only: the `conversation.trajectory.issues` SlotMap row (declared by the
// slot's owning package) and the renderer's ctx.slots must be in the program
// for the register call to type.
import type {} from '@tomato/client-ui-renderer/client'
import type {} from '@tomato/client-ui-trajectory/client'
import type {} from '@tomato/client-ui-workspace/client'
import type { Context as ClientContext } from '@tomato/cordis'
import type { SessionId } from '@tomato/session/types'
import type { TypertRemoteContribution } from '@tomato/typert-protocol'
import remote from '@tomato/client-ui-evolve-issues/remote'
import type { IssueIgnoreResult, IssueListResult } from '../types.ts'
import { IssuePanel, type IssuePanelInjected } from './IssuePanel.tsx'
import { launchFix, type FixIssueOutcome, type FixLaunchServices } from './fix-session.ts'
import { en, ja, es, fr, de, ru, pt, zh, type EvolveIssuesLocaleKey } from './locales.ts'

export type { EvolveIssuesLocaleKey } from './locales.ts'
export type { FixIssueOutcome } from './fix-session.ts'
export type { IssuePanelInjected } from './IssuePanel.tsx'

/** Dictionary namespace owned by this plugin. */
export const NS = 'evolve.issues'

declare module '@tomato/client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Issue worklist copy. */
    'evolve.issues': EvolveIssuesLocaleKey
  }
}

/** Required services: the Remote carrier, the slot registry, locale, and the Session-starting services. */
export const inject = ['remote', 'slots', 'locale', 'sessions', 'uiWorkspace', 'workspaces']

/**
 * Register the dictionaries and the panel; the registration rides the slot
 * service's effect wrapper, so plugin unload removes the panel.
 * @param ctx - browser context that already carries the mounted Remote namespace.
 */
function registerUi(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-evolve-issues: dictionaries')
  const t = ctx.locale.bind(NS)
  const warn = (message: string): void => { ctx.logger.warn(message) }
  const services: FixLaunchServices = {
    workspaceIdOf: path => ctx.workspaces.list.getSnapshot().items.find(item => item.path === path)?.workspaceId,
    connectWorkspace: workspaceId => ctx.uiWorkspace.connectWorkspace(workspaceId),
    openSession: (sessionId) => { ctx.uiWorkspace.openSession(sessionId) },
    prompt: async (sessionId, text) => {
      const binding = ctx.sessions.binding(sessionId)
      if (binding === undefined) return false
      return (await binding.session.prompt([{ type: 'text', text }], 'queue')).ok
    },
    warn,
  }
  ctx.slots.inject('conversation.trajectory.issues', () => ctx.slots.register({
    name: 'conversation.trajectory.issues',
    id: 'evolve-issues',
    locale: NS,
    inject: (sessionId: SessionId): IssuePanelInjected => ({
      loadIssues: async (): Promise<IssueListResult> => {
        const result = await ctx.remote.evolveIssues.list()
        if (!result.ok) throw new Error(result.error.message)
        return result.value
      },
      ignoreIssue: async (signature): Promise<IssueIgnoreResult> => {
        const result = await ctx.remote.evolveIssues.ignore({ signature })
        if (!result.ok) throw new Error(result.error.message)
        return result.value
      },
      fixIssue: async (signature): Promise<FixIssueOutcome> => {
        const result = await ctx.remote.evolveIssues.fix({ signature })
        if (!result.ok) {
          warn(`evolve issues: fix request failed: ${result.error.message}`)
          return { ok: false, code: 'launch-failed' }
        }
        if (!result.value.ok) return result.value
        return await launchFix(services, result.value, sessionId, t('fallbackPrefix', { path: result.value.workspacePath }))
      },
    }),
  }, IssuePanel))
}

/**
 * Mount the generated Remote contribution and then the panel.
 * @param ctx - browser plugin context.
 * @returns disposer that withdraws the panel before the Remote contribution.
 */
export async function apply(ctx: ClientContext): Promise<() => Promise<void>> {
  const contribution: TypertRemoteContribution = remote
  const unmountRemote = await ctx.remote.$mount(contribution)
  const ui = ctx.inject(['remote.evolveIssues', ...inject.slice(1)], (child) => { registerUi(child) })
  try {
    await ui
  } catch (error: unknown) {
    await ui.dispose()
    await unmountRemote()
    throw error
  }
  return async () => {
    await ui.dispose()
    await unmountRemote()
  }
}
