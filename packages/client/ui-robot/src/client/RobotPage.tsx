/**
 * Tomato Rbot main page: the template and robot gallery, the specification
 * editor, one robot's conversations, and the standard conversation surface.
 */
import type { ReactNode } from 'react'
import { useEffect, useMemo, useState } from 'react'
import type { InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime, PropsStore } from '@tomato/client-ui-slots'
import { Button, IconPlusOutlineMedium, StateDot, Tag } from '@tomato/client-ui-primitives'
import type {
  Robot, RobotId, RobotSpec, RobotSpecIssue, RobotSpecRevision, RobotTemplate,
} from '@tomato/api-robot-controller/client'
import type { SessionReference } from '@tomato/api-session-controller/client'
import type { SessionId } from '@tomato/session/types'
import type {} from '@tomato/experimental-robot/session'
import { RobotAvatar } from './RobotAvatar.tsx'
import { RobotConfigEditor } from './RobotConfigEditor.tsx'
import type { RobotConfigSubmitOptions } from './RobotConfigEditor.tsx'
import { RobotCreateFlow } from './RobotCreateFlow.tsx'
import { RobotGallery } from './RobotGallery.tsx'
import type { RobotConversationRow, RobotIdentity, RobotInjected, RobotReferenceData } from './types.ts'
import type { RobotPageStore } from './store.ts'
import { isInstalled, needsInstallation } from './spec.ts'
import { NS } from './locales.ts'
import css from './RobotPage.module.css'

/** Prefix of the hidden agent preset a robot's conversations record. */
const ROBOT_PRESET_PREFIX = 'robot:'

/**
 * Read a reportable message from a registry action that rejected instead of
 * settling as a `RemoteResult`.
 * @param error - rejection value.
 * @returns the message a banner shows.
 */
function rejectionMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Fields the page reads from one Session list row. */
interface ConversationSummaryView {
  /** Coarse durable origin; a subagent transcript never belongs to the rail. */
  readonly origin?: 'subagent'
  readonly projectionValues?: Readonly<{
    robotConversation?: { readonly robotId: string } | null
    agentPreset?: string | null
  }>
}

/** The robot a session list entry belongs to, from its conversation record or preset. */
function robotOfSession(row: ConversationSummaryView): string | undefined {
  if (row.origin === 'subagent') return undefined
  const conversation = row.projectionValues?.robotConversation
  if (conversation !== undefined && conversation !== null) return conversation.robotId
  const preset = row.projectionValues?.agentPreset
  return typeof preset === 'string' && preset.startsWith(ROBOT_PRESET_PREFIX)
    ? preset.slice(ROBOT_PRESET_PREFIX.length)
    : undefined
}

/** Whether one summary is the designated UI surface for its robot's conversations. */
function isConversation(row: { projectionValues?: Readonly<{ robotConversation?: unknown }> }): boolean {
  return row.projectionValues?.robotConversation !== undefined && row.projectionValues.robotConversation !== null
}

function timeOf(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

/** Props of the robot main page. */
export type RobotPageProps =
  PropsRuntime<'main'>
  & PropsRenderSlots<'robots.conversation'>
  & PropsStore<RobotPageStore>
  & InjectFace<RobotInjected>
  & PropsLocale<typeof NS>

/**
 * Render the gallery, the specification editor, or one robot's conversations and standard conversation.
 * @param props - slot runtime props, injected registry actions, and copy.
 * @returns the page body.
 */
export function RobotPage({
  useRobotPage, useRegistry, actions, registryActions, createWithConversation, references, locale, templateText,
  listDirectory, pickDirectory, useRemoteAccess, useSessions, SessionProvider, renderSlot, t,
}: RobotPageProps): ReactNode {
  const page = useRobotPage(snapshot => snapshot)
  const registry = useRegistry(snapshot => snapshot)
  const sessions = useSessions(snapshot => snapshot.byId)
  const canCreateSession = useRemoteAccess('session/create')
  const [created, setCreated] = useState<Robot>()
  const [createdSpec, setCreatedSpec] = useState<RobotSpecRevision>()
  const registered = page.robotId === undefined
    ? undefined
    : registry.robots.find(candidate => candidate.id === page.robotId)
  // The registry stream and the control RPC settle independently. Keep the
  // robot a create or hire just returned until its watch frame arrives, so the
  // page never drops back to the gallery for a robot that already exists.
  const robot = registered ?? (created !== undefined && created.id === page.robotId ? created : undefined)
  const [busy, setBusy] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState<RobotId>()
  const [error, setError] = useState<string>()
  const [issues, setIssues] = useState<readonly RobotSpecIssue[]>()
  const [referenceOptions, setReferenceOptions] = useState<RobotReferenceData>({
    presets: [],
    capabilities: { skills: [], plugins: [], tools: [], mcpServers: [], workspaceRoots: [], memoryAvailable: false },
  })
  /** Composition readiness for the selected robot; `undefined` while the RPC is pending. */
  const [prepared, setPrepared] = useState<{ robotId: RobotId; error?: string }>()
  /** Bumped after an edit or install so the composition is re-read. */
  const [prepareNonce, setPrepareNonce] = useState(0)
  const [opening, setOpening] = useState(false)
  /** The Session reference held for one exact conversation Session. */
  const [owned, setOwned] = useState<{ readonly sessionId: SessionId; readonly reference: SessionReference }>()
  /** Conversation Session whose retention settled without a readable reference. */
  const [unresolved, setUnresolved] = useState<SessionId>()
  // A confirmation belongs to the selection that opened it. Selection lives in
  // the page store, so leaving that robot or the detail view drops the pending
  // destructive action during render instead of reviving it on the next visit.
  if (confirmingDelete !== undefined && confirmingDelete !== page.robotId) setConfirmingDelete(undefined)

  const conversations = useMemo<readonly RobotConversationRow[]>(() => {
    if (robot === undefined) return []
    const rows: RobotConversationRow[] = []
    for (const summary of Object.values(sessions)) {
      const owner = robotOfSession(summary)
      const conversation = isConversation(summary)
      const run = summary.projectionValues?.robotRun
      const legacyRun = run !== undefined && run !== null && run.robotId === robot.id
      if (owner !== robot.id && !(legacyRun && !conversation)) continue
      rows.push({
        sessionId: summary.id,
        title: summary.blank ? undefined : summary.displayTitle,
        updatedAt: summary.updatedAt,
        running: summary.running,
        blank: summary.blank,
        legacy: !conversation,
      })
    }
    return rows.sort((left, right) => right.updatedAt - left.updatedAt)
  }, [sessions, robot])

  // Prefer a continuable conversation when no selection is stored; a legacy
  // run Session is read-only and should not become the default pane.
  const selected = page.conversationId === undefined
    ? conversations.find(row => !row.legacy) ?? conversations[0]
    : conversations.find(row => row.sessionId === page.conversationId)
  const selectedSessionId = selected?.sessionId
  const legacy = selected?.legacy === true
  const reference = owned !== undefined && owned.sessionId === selectedSessionId ? owned.reference : undefined
  const sessionUnavailable = selectedSessionId !== undefined && unresolved === selectedSessionId
  const conversationsRunning = conversations.some(row => row.running)

  useEffect(() => {
    let live = true
    void references().then((data) => { if (live) setReferenceOptions(data) }).catch(() => undefined)
    return () => { live = false }
  }, [references])

  useEffect(() => {
    if (robot === undefined) return
    let live = true
    setPrepared(undefined)
    void registryActions.prepareConversation({ robotId: robot.id }).then((result) => {
      if (!live) return
      setPrepared({ robotId: robot.id, ...result.ok ? {} : { error: result.error.message } })
    }, (error: unknown) => {
      if (live) setPrepared({ robotId: robot.id, error: rejectionMessage(error) })
    })
    return () => { live = false }
  }, [robot?.id, prepareNonce, registryActions])

  useEffect(() => {
    if (selectedSessionId === undefined) return
    const scope = { live: true }
    let held: SessionReference | undefined
    setUnresolved(undefined)
    void (async () => {
      let next: SessionReference | undefined
      try {
        next = await registryActions.retainSession(selectedSessionId)
      } catch {
        // A transport failure leaves the transcript unreadable here; the page
        // reports it instead of failing the enclosing main panel.
        if (scope.live) setUnresolved(selectedSessionId)
        return
      }
      if (!scope.live) {
        next?.release()
        return
      }
      held = next
      if (next === undefined) setUnresolved(selectedSessionId)
      else setOwned({ sessionId: selectedSessionId, reference: next })
    })()
    // Retiring the reference also retires the render state that names it: a
    // later selection of the same conversation must retain again, never render a
    // released reference.
    return () => {
      scope.live = false
      setUnresolved(undefined)
      if (held === undefined) return
      setOwned(current => current !== undefined && current.reference === held ? undefined : current)
      held.release()
    }
  }, [selectedSessionId, registryActions])

  // A legacy run Session has no agent preset, so a standard resume would drop
  // the robot composition; keep its transcript readable and the composer inert.
  useEffect(() => {
    if (selectedSessionId === undefined || !legacy) return
    registryActions.setComposerBlock(selectedSessionId, t('conversation.legacyReadOnly'))
    return () => { registryActions.setComposerBlock(selectedSessionId, undefined) }
  }, [selectedSessionId, legacy, registryActions, t])

  const submitSpec = (spec: RobotSpec, options: RobotConfigSubmitOptions = {}): void => {
    setBusy(true)
    setError(undefined)
    setIssues(undefined)
    void (async () => {
      const published = await registryActions.publish({ spec, ...(robot === undefined ? {} : { previous: robot.spec }) })
      if (!published.ok) {
        setBusy(false)
        setError(published.error.message)
        if (published.error.code === 'robot/spec-invalid') setIssues(published.error.details.issues)
        return
      }
      const target = robot === undefined
        ? await registryActions.instantiate({ ref: published.value.ref })
        : await registryActions.rebind({ robotId: robot.id, ref: published.value.ref })
      if (!target.ok) {
        setBusy(false)
        setError(target.error.message)
        return
      }
      setCreated(target.value)
      setCreatedSpec(published.value)
      setPrepareNonce(value => value + 1)
      if (options.install === true) {
        try {
          const installation = await registryActions.install({ robotId: target.value.id })
          if (!installation.ok) setError(`${t('roster.installFailed')}: ${installation.error.message}`)
        } catch (caught: unknown) {
          setError(`${t('roster.installFailed')}: ${rejectionMessage(caught)}`)
        }
      }
      setBusy(false)
      actions.selectRobot(target.value.id)
    })()
  }

  const hire = async (template: RobotTemplate): Promise<void> => {
    setError(undefined)
    const hired = await registryActions.hire({
      templateId: template.id,
      locale: locale(),
      ...(referenceOptions.defaultWorkspaceRoot === undefined ? {} : { workspaceRoot: referenceOptions.defaultWorkspaceRoot }),
    })
    if (!hired.ok) {
      setError(`${t('roster.hireFailed')}: ${hired.error.message}`)
      return
    }
    setCreated(hired.value)
    actions.selectRobot(hired.value.id)
  }

  const startConversation = (): void => {
    if (robot === undefined || opening) return
    // Reuse an existing blank conversation instead of accumulating empty rows.
    const blank = conversations.find(row => !row.legacy && row.blank && !row.running)
    if (blank !== undefined) {
      actions.openConversation(blank.sessionId)
      return
    }
    setOpening(true)
    setError(undefined)
    void (async () => {
      let opened: Awaited<ReturnType<typeof registryActions.openConversation>>
      try {
        opened = await registryActions.openConversation({ robotId: robot.id })
      } catch (caught: unknown) {
        setOpening(false)
        setError(rejectionMessage(caught))
        return
      }
      setOpening(false)
      if (!opened.ok) {
        setError(opened.error.message)
        return
      }
      actions.openConversation(opened.value.sessionId)
    })()
  }

  const edition = robot === undefined
    ? undefined
    : registry.specs.find(spec => spec.ref.spec === robot.spec.spec)
      ?? (createdSpec !== undefined && createdSpec.ref.spec === robot.spec.spec ? createdSpec : undefined)

  if (page.view === 'create') {
    return (
      <div className={css.page}>
        <div className={css.main}>
          <RobotCreateFlow
            t={t}
            existingNames={registry.robots.map(candidate => candidate.name)}
            defaultWorkspaceRoot={referenceOptions.defaultWorkspaceRoot}
            listDirectory={listDirectory}
            pickDirectory={pickDirectory}
            busy={busy}
            error={error}
            issues={issues}
            onSubmit={submitSpec}
            onCancel={() => {
              setError(undefined)
              setIssues(undefined)
              actions.openRoster()
            }}
          />
        </div>
      </div>
    )
  }

  if (page.view === 'config' && robot !== undefined) {
    return (
      <div className={css.page}>
        <div className={css.configMain}>
          <RobotConfigEditor
            t={t}
            initial={edition?.spec}
            installed={isInstalled(robot)}
            busy={busy}
            issues={issues}
            presetOptions={referenceOptions.presets}
            capabilities={referenceOptions.capabilities}
            models={referenceOptions.models}
            defaultWorkspaceRoot={referenceOptions.defaultWorkspaceRoot}
            listDirectory={listDirectory}
            pickDirectory={pickDirectory}
            robotNames={registry.robots.map(candidate => candidate.name)}
            onSubmit={submitSpec}
            onCancel={() => { actions.selectRobot(robot.id) }}
          />
        </div>
      </div>
    )
  }

  if (robot === undefined) {
    return (
      <div className={css.page}>
        <div className={css.main}>
          <RobotGallery
            t={t}
            templates={registry.templates}
            robots={registry.robots}
            specs={registry.specs}
            conversationCounts={conversationCounts(sessions, registry.robots)}
            textOf={templateText}
            query={page.query}
            filter={page.filter}
            onQuery={actions.search}
            onFilter={actions.filterBy}
            onHire={hire}
            onOpen={(candidate) => { actions.selectRobot(candidate.id) }}
            onCreate={() => {
              setError(undefined)
              setIssues(undefined)
              actions.startCreate()
            }}
            onCreateWithChat={canCreateSession ? createWithConversation : undefined}
          />
          {error === undefined ? null : <p className={css.railError} role="alert">{error}</p>}
        </div>
      </div>
    )
  }

  const robotId = robot.id
  // The pending confirmation names one robot: selecting a different robot must
  // never inherit another's destructive action.
  const confirmDelete = confirmingDelete === robotId
  const identity: RobotIdentity = {
    name: robot.name,
    skills: edition?.spec.capability.skills ?? [],
  }
  const installed = isInstalled(robot)
  // A specification that declares nothing resolvable needs no install step;
  // one that does must be verified before its conversations can run.
  const installRequired = edition !== undefined && needsInstallation(edition.spec) && !installed
  const running = conversationsRunning || robot.state === 'running'
  const installRobot = (): void => {
    if (installing) return
    setInstalling(true)
    setError(undefined)
    void (async () => {
      try {
        const result = await registryActions.install({ robotId })
        if (!result.ok) setError(`${t('roster.installFailed')}: ${result.error.message}`)
        else setPrepareNonce(value => value + 1)
      } catch (caught: unknown) {
        // A transport or assembly failure still ends the attempt; leaving the
        // control in its pending label would report progress that is not there.
        setError(`${t('roster.installFailed')}: ${rejectionMessage(caught)}`)
      } finally {
        setInstalling(false)
      }
    })()
  }
  const removeRobot = (): void => {
    if (removing) return
    setRemoving(true)
    setError(undefined)
    void (async () => {
      try {
        const result = await registryActions.remove({ robotId })
        if (!result.ok) {
          setError(`${t('roster.deleteFailed')}: ${result.error.message}`)
          return
        }
        setCreated(undefined)
        setCreatedSpec(undefined)
        setConfirmingDelete(undefined)
        actions.back()
      } catch (caught: unknown) {
        setError(`${t('roster.deleteFailed')}: ${rejectionMessage(caught)}`)
      } finally {
        setRemoving(false)
      }
    })()
  }

  let detail: ReactNode
  if (prepared === undefined || prepared.robotId !== robotId) {
    detail = <div className={css.detailState} role="status">{t('conversation.preparing')}</div>
  } else if (prepared.error !== undefined) {
    detail = (
      <div className={css.detailState} role="alert">
        <span>{t('conversation.prepareFailed', { message: prepared.error })}</span>
        <Button size="sm" variant="outline" onClick={() => { setPrepareNonce(value => value + 1) }}>
          {t('conversation.retry')}
        </Button>
      </div>
    )
  } else if (selected === undefined) {
    detail = (
      <div className={css.detailState}>
        <span>{t('conversation.emptyTitle')}</span>
        <p>{t('conversation.emptyBody')}</p>
        <Button size="sm" variant="primary" disabled={opening || installRequired} onClick={startConversation}>
          {opening ? t('conversation.opening') : t('conversation.newAction')}
        </Button>
      </div>
    )
  } else if (reference === undefined) {
    detail = (
      <div className={css.detailState} role={sessionUnavailable ? 'alert' : 'status'}>
        {sessionUnavailable ? t('conversation.unavailable') : t('conversation.loading')}
      </div>
    )
  } else {
    detail = (
      <SessionProvider session={reference}>
        {renderSlot('robots.conversation', { robot: identity, legacy })}
      </SessionProvider>
    )
  }

  return (
    <div className={css.page}>
      <aside className={css.rail}>
        <div className={css.railHead}>
          <div className={css.toolbar}>
            <Button size="sm" variant="ghost" onClick={() => { actions.back() }}>{t('roster.back')}</Button>
            <div className={css.actions}>
              {installRequired
                ? (
                  <Button size="sm" variant="primary" disabled={installing} onClick={installRobot}>
                    {installing ? t('roster.installing') : t('roster.install')}
                  </Button>
                )
                : null}
              {confirmDelete
                ? null
                : (
                  <Button size="sm" variant="outline" onClick={() => { actions.configure(robot.id) }}>
                    {t('roster.edit')}
                  </Button>
                )}
              {confirmDelete
                ? (
                  <>
                    <Button size="sm" variant="outline" disabled={removing} onClick={removeRobot}>
                      {removing ? t('roster.deleting') : t('roster.deleteConfirm')}
                    </Button>
                    <Button size="sm" variant="ghost" disabled={removing} onClick={() => { setConfirmingDelete(undefined) }}>
                      {t('roster.cancel')}
                    </Button>
                  </>
                )
                : (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={running}
                    title={running ? t('roster.deleteRunning') : t('roster.deleteKeep')}
                    onClick={() => { setConfirmingDelete(robot.id) }}
                  >
                    {t('roster.delete')}
                  </Button>
                )}
            </div>
          </div>
          <div className={css.robotRow}>
            <RobotAvatar name={robot.name} skills={identity.skills} />
            <div className={css.robotInfo}>
              <h2 className={css.robotName}>{robot.name}</h2>
              <span className={css.robotState} data-running={running}>
                <StateDot state={running ? 'ongoing' : 'idle'} />
                {running ? t('roster.running') : t('roster.idle')}
                {edition !== undefined && needsInstallation(edition.spec)
                  ? <Tag tone={installed ? 'success' : 'warning'}>{installed ? t('roster.installed') : t('roster.notInstalled')}</Tag>
                  : null}
              </span>
              {edition === undefined ? null : <p className={css.mission}>{edition.spec.goal.mission}</p>}
            </div>
          </div>
          <Button size="sm" variant="primary" className={css.newConversation} disabled={opening || installRequired} onClick={startConversation}>
            <IconPlusOutlineMedium size={13} />
            {opening ? t('conversation.opening') : t('conversation.newAction')}
          </Button>
        </div>
        <div className={css.listLabel}>
          <span>{t('roster.conversations')}</span>
          <span>{conversations.length}</span>
        </div>
        <div className={css.runList}>
          {conversations.length === 0
            ? <p className={css.empty}>{t('roster.noConversations')}</p>
            : conversations.map(row => (
              <button
                key={row.sessionId}
                type="button"
                className={css.runItem}
                data-state={row.legacy ? 'legacy' : row.running ? 'running' : 'idle'}
                aria-current={selectedSessionId === row.sessionId ? 'true' : undefined}
                onClick={() => { actions.openConversation(row.sessionId) }}
              >
                <span className={css.runText}>{row.title ?? t('conversation.new')}</span>
                <span className={css.runMeta}>
                  <StateDot state={row.running ? 'ongoing' : 'idle'} />
                  <span className={css.runState}>
                    {row.legacy ? t('conversation.legacy') : row.running ? t('conversation.running') : t('conversation.idle')}
                  </span>
                  <span className={css.sep} aria-hidden="true">·</span>
                  <span>{timeOf(row.updatedAt)}</span>
                </span>
              </button>
            ))}
        </div>
        {installRequired
          ? <p className={css.railFoot}>{t('conversation.installFirst')}</p>
          : null}
        {error === undefined ? null : <p className={css.railError} role="alert">{error}</p>}
      </aside>
      <div className={css.detail}>{detail}</div>
    </div>
  )
}

/** Count each robot's conversation sessions for the gallery cards. */
function conversationCounts(
  sessions: Readonly<Record<string, ConversationSummaryView>>,
  robots: readonly { id: RobotId }[],
): ReadonlyMap<string, number> {
  const counts = new Map<string, number>()
  for (const summary of Object.values(sessions)) {
    const owner = robotOfSession(summary)
    if (owner === undefined) continue
    counts.set(owner, (counts.get(owner) ?? 0) + 1)
  }
  for (const robot of robots) if (!counts.has(robot.id)) counts.set(robot.id, 0)
  return counts
}
