/** Supervisor-led work-team group chat backed by persistent rooms and real member Sessions. */
import type { FormEvent, KeyboardEvent, ReactNode } from 'react'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@tomato/client-ui-slots'
import {
  Button, IconCloseOutlineMedium, IconPauseOutlineMedium, IconPlayOutlineMedium,
  IconPlusOutlineMedium, IconSendOutlineMedium, IconTrashOutlineMedium, type MarkdownLabels, MarkdownText,
  MenuSurface, useAnchoredMaxHeight, useDismissOnOutsidePointer,
} from '@tomato/client-ui-primitives'
import type {
  Room, RoomMemberId, RoomMemberSpec, RoomMessage, RoomSpec, RoomWorkRecord,
} from '@tomato/api-robot-room-controller/types'
import { roomSpecWithDefaults } from './room-spec.ts'
import { WORK_TEAM_NS } from './work-team-locales.ts'
import type { WorkTeamInjected, RoomRobotOption } from './types.ts'
import css from './WorkTeamPage.module.css'

/** Props of the production work-team page. */
export type WorkTeamPageProps =
  PropsRuntime<'main'>
  & InjectFace<WorkTeamInjected>
  & PropsLocale<typeof WORK_TEAM_NS>

type Drawer =
  | { readonly kind: 'tickets' }
  | { readonly kind: 'member'; readonly member: RoomMemberId }
  | { readonly kind: 'settings' }

type GuardCommand = 'resume' | 'relaxOnce' | 'endEpisode'

interface NumberFieldProps {
  readonly label: string
  readonly value: number
  readonly min: number
  readonly max?: number
  readonly step?: number
  onChange(value: number): void
}

function NumberField(props: NumberFieldProps): ReactNode {
  return (
    <label>
      <span>{props.label}</span>
      <input
        type="number"
        aria-label={props.label}
        required
        min={props.min}
        max={props.max}
        step={props.step ?? 1}
        value={props.value}
        onChange={(event) => { props.onChange(Number(event.currentTarget.value)) }}
      />
    </label>
  )
}

interface MentionRequest {
  readonly start: number
  readonly end: number
  readonly query: string
}

function mentionAt(value: string, caret: number): MentionRequest | undefined {
  const match = value.slice(0, caret).match(/(?:^|\s)@([^\s@]*)$/u)
  if (match === null) return undefined
  const query = match[1] ?? ''
  return { start: caret - query.length - 1, end: caret, query }
}

function hasMention(value: string, member: RoomMemberSpec): boolean {
  return [...new Set([member.id, memberName(member)])].some((name) => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
    return new RegExp(`(?:^|\\s)@${escaped}(?=\\s|$)`, 'u').test(value)
  })
}

const COLORS = ['#e5484d', '#2563eb', '#059669', '#d97706', '#7c3aed', '#0891b2']

function initial(name: string): string {
  return Array.from(name.trim())[0] ?? '?'
}

function colorAt(index: number): string {
  return COLORS[index % COLORS.length] ?? '#e5484d'
}

function robotKey(robot: RoomRobotOption): string {
  return `${robot.spec}:${String(robot.revision)}`
}

function timeOf(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function memberName(member: RoomMemberSpec): string {
  return member.displayName ?? member.id
}

/** Render the persistent work-team group-chat page. */
export function WorkTeamPage(props: WorkTeamPageProps): ReactNode {
  const { useRooms, useRobots, actions, t } = props
  const createWithConversation = (): void => { props.createWithConversation(t('create.chatPrompt')) }
  const rooms = useRooms(snapshot => snapshot.rooms)
  const robots = useRobots(snapshot => snapshot.options)
  const [selected, setSelected] = useState<string | undefined>(() => props.initialRoomId())
  const [messages, setMessages] = useState<readonly RoomMessage[]>([])
  const [work, setWork] = useState<readonly RoomWorkRecord[]>([])
  const [workLoading, setWorkLoading] = useState(false)
  const [drawer, setDrawer] = useState<Drawer>()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [sending, setSending] = useState(false)
  const [text, setText] = useState('')
  const [mentionRequest, setMentionRequest] = useState<MentionRequest>()
  const [mentionActive, setMentionActive] = useState(0)
  const [error, setError] = useState<string>()
  const [deleting, setDeleting] = useState<Room>()
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const [draftName, setDraftName] = useState('')
  const [draftCharter, setDraftCharter] = useState('')
  const [draftGuard, setDraftGuard] = useState<RoomSpec['guard']>()
  const [draftBudget, setDraftBudget] = useState<RoomSpec['budget']>()
  const [guardPending, setGuardPending] = useState<GuardCommand>()
  const [resolvedGuard, setResolvedGuard] = useState<string>()
  const [newName, setNewName] = useState('')
  const [newCharter, setNewCharter] = useState('')
  const [newSupervisor, setNewSupervisor] = useState('')
  const [newMembers, setNewMembers] = useState<readonly string[]>([])
  const feed = useRef<HTMLDivElement>(null)
  const composerArea = useRef<HTMLElement>(null)
  const composerInput = useRef<HTMLTextAreaElement>(null)
  const mentionMenu = useRef<HTMLDivElement>(null)
  const mentionCaret = useRef<number>()
  const mentionListId = useId()
  const closeMentions = useCallback(() => { setMentionRequest(undefined) }, [])
  useDismissOnOutsidePointer(composerArea, mentionRequest !== undefined, closeMentions)
  const mentionMaxHeight = useAnchoredMaxHeight(mentionMenu, 320, mentionRequest)

  const room = rooms.find(candidate => candidate.id === selected) ?? rooms[0]
  const spec = room?.spec
  const configureWithConversation = (): void => {
    if (room === undefined || spec === undefined) return
    props.createWithConversation(t('create.configureChatPrompt', { teamId: room.id, name: spec.name }))
  }
  const members = useMemo(() => spec?.members.filter(member => member.enabled) ?? [], [spec])
  const coordinator = members.find(member => member.id === spec?.routing.coordinator)
    ?? members.find(member => member.role === 'coordinator')
  const selectedMember = drawer?.kind === 'member'
    ? members.find(member => member.id === drawer.member)
    : undefined
  const labels = useMemo(() => new Map(members.map(member => [member.id as string, memberName(member)])), [members])
  const robotLabels = useMemo(() => new Map(robots.map(robot => [robot.spec, robot.mission])), [robots])
  // Keep Markdown chrome stable so the shared renderer retains its memoized vocabulary.
  const markdownLabels: MarkdownLabels = useMemo(() => ({
    code: {
      copyLabel: t('markdown.copy'),
      copiedLabel: t('markdown.copied'),
      toolbarLabels: {
        codeLabel: t('markdown.code'),
        wrapLabel: t('markdown.wrap'),
        unwrapLabel: t('markdown.unwrap'),
      },
    },
    footnotes: t('markdown.footnotes'),
  }), [t])
  const addressedMembers = useMemo(() => members.filter(member => hasMention(text, member)), [members, text])
  const mentionCandidates = useMemo(() => {
    if (mentionRequest === undefined) return []
    const query = mentionRequest.query.toLocaleLowerCase()
    return members.filter(member => member.role !== 'observer'
      && `${memberName(member)} ${member.id}`.toLocaleLowerCase().includes(query))
  }, [members, mentionRequest])
  const mentionActiveIndex = Math.min(mentionActive, Math.max(0, mentionCandidates.length - 1))
  const mentionOptionId = (index: number): string => `${mentionListId}-option-${String(index)}`

  useEffect(() => {
    if (room !== undefined && room.id !== selected) setSelected(room.id)
    if (room === undefined) setSelected(undefined)
  }, [room, selected])

  useEffect(() => {
    if (room === undefined) { setMessages([]); return }
    let live = true
    let reading = false
    let cursor = 0
    let misses = 0
    const read = async (): Promise<void> => {
      if (reading) return
      reading = true
      const result = await actions.messages({ room: room.id, ...cursor === 0 ? {} : { afterSeq: cursor }, limit: 500 })
      reading = false
      if (!live) return
      if (!result.ok) {
        // Keep the last log and retry; only a repeated outage becomes a page error.
        misses += 1
        if (misses >= 3) setError(result.error.message)
        return
      }
      misses = 0
      setError(undefined)
      if (cursor === 0) {
        setMessages(result.value)
      } else if (result.value.length > 0) {
        setMessages((current) => {
          const known = new Set(current.map(message => message.id))
          return [...current, ...result.value.filter(message => !known.has(message.id))]
        })
      }
      cursor = result.value.at(-1)?.seq ?? cursor
    }
    void read()
    const timer = setInterval(() => { void read() }, 1000)
    return () => { live = false; clearInterval(timer) }
  }, [room?.id, actions])

  useEffect(() => {
    if (room === undefined || drawer === undefined || drawer.kind === 'settings') return
    let live = true
    let reading = false
    let misses = 0
    const read = async (): Promise<void> => {
      if (reading) return
      reading = true
      setWorkLoading(true)
      const result = await actions.work({ room: room.id })
      reading = false
      if (!live) return
      setWorkLoading(false)
      if (!result.ok) {
        // A transient ticket-table read keeps its previous rows.
        misses += 1
        if (misses >= 3) setError(result.error.message)
        return
      }
      misses = 0
      setWork(result.value)
      setError(undefined)
    }
    void read()
    const timer = setInterval(() => { void read() }, 2000)
    return () => { live = false; clearInterval(timer) }
  }, [room?.id, drawer, actions])

  useEffect(() => {
    const element = feed.current
    if (element !== null) element.scrollTop = element.scrollHeight
  }, [messages.length, room?.id])

  useEffect(() => {
    const caret = mentionCaret.current
    if (caret === undefined) return
    composerInput.current?.setSelectionRange(caret, caret)
    mentionCaret.current = undefined
  }, [text])

  useEffect(() => {
    if (mentionRequest === undefined) return
    document.getElementById(`${mentionListId}-option-${String(mentionActiveIndex)}`)?.scrollIntoView({ block: 'nearest' })
  }, [mentionRequest, mentionActiveIndex, mentionCandidates.length, mentionListId])

  const reportError = (detail: string): void => { setError(t('notice.failed', { detail })) }
  // The provider refuses a room that still owns work; each condition keeps its
  // own sentence instead of showing the provider's wording.
  const refusalCopy = (reason: string): string | undefined => reason === 'running'
    ? t('delete.refused.running')
    : reason === 'queued' ? t('delete.refused.queued')
      : reason === 'paused' ? t('delete.refused.paused')
        : reason === 'tripped' ? t('delete.refused.tripped') : undefined
  const confirmDelete = async (): Promise<void> => {
    const target = deleting
    if (target === undefined || deleteBusy) return
    setDeleteBusy(true)
    const result = await actions.remove({ room: target.id })
    setDeleteBusy(false)
    if (!result.ok) {
      setDeleting(undefined)
      const refusal = result.error.code === 'room/busy' ? refusalCopy(result.error.details.reason) : undefined
      setError(refusal ?? t('notice.failed', { detail: result.error.message }))
      return
    }
    setDeleting(undefined)
    // The deleted room's neighbour keeps the page usable: the list order decides.
    const index = rooms.findIndex(candidate => candidate.id === target.id)
    const remaining = rooms.filter(candidate => candidate.id !== target.id)
    setSelected(remaining[Math.max(0, Math.min(index, remaining.length - 1))]?.id)
    setDrawer(undefined)
    setMessages([])
    setWork([])
  }

  const updateMention = (value: string, caret: number | null): void => {
    setMentionRequest(caret === null ? undefined : mentionAt(value, caret))
    setMentionActive(0)
  }

  const selectMention = (member: RoomMemberSpec): void => {
    if (mentionRequest === undefined) return
    const mention = `@${memberName(member)}`
    const caret = mentionRequest.start + mention.length + 1
    setText(`${text.slice(0, mentionRequest.start)}${mention} ${text.slice(mentionRequest.end)}`)
    mentionCaret.current = caret
    setMentionRequest(undefined)
    setMentionActive(0)
  }

  const send = async (): Promise<void> => {
    if (room === undefined || text.trim() === '' || sending) return
    const value = text.trim()
    const mentions = addressedMembers.map(member => member.id)
    setSending(true)
    setMentionRequest(undefined)
    const result = await actions.post({ room: room.id, text: value, mentions })
    setSending(false)
    if (!result.ok) { reportError(result.error.message); return }
    setText('')
    setMessages(current => current.some(message => message.id === result.value.id) ? current : [...current, result.value])
  }

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    void send()
  }

  const composerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (mentionRequest !== undefined) {
      if (event.key === 'Escape') {
        event.preventDefault()
        setMentionRequest(undefined)
        return
      }
      if (event.key === 'Tab') {
        setMentionRequest(undefined)
        return
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        if (mentionCandidates.length > 0) {
          const delta = event.key === 'ArrowDown' ? 1 : -1
          setMentionActive((mentionActiveIndex + delta + mentionCandidates.length) % mentionCandidates.length)
        }
        return
      }
      if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
        event.preventDefault()
        const member = mentionCandidates[mentionActiveIndex]
        if (member !== undefined) selectMention(member)
        return
      }
    }
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    void send()
  }

  const togglePause = async (): Promise<void> => {
    if (room === undefined) return
    const result = room.state === 'tripped'
      ? await actions.resume({ room: room.id })
      : await actions.pause({ room: room.id, paused: room.state !== 'paused' })
    if (!result.ok) reportError(result.error.message)
  }

  const runGuardAction = async (command: GuardCommand, message: RoomMessage): Promise<void> => {
    if (room === undefined || guardPending !== undefined) return
    const guardId = `${room.id}:${message.id}`
    setGuardPending(command)
    try {
      const result = await actions[command]({ room: room.id })
      if (!result.ok) { reportError(result.error.message); return }
      setError(undefined)
      setResolvedGuard(guardId)
    } catch (cause: unknown) {
      reportError(cause instanceof Error ? cause.message : t('guard.failed'))
    } finally {
      setGuardPending(undefined)
    }
  }

  const openSettings = (): void => {
    if (spec === undefined) return
    setDraftName(spec.name)
    setDraftCharter(spec.charter)
    setDraftGuard(spec.guard)
    setDraftBudget(spec.budget)
    setDrawer({ kind: 'settings' })
  }

  const saveSettings = async (): Promise<void> => {
    if (room === undefined || spec === undefined || draftGuard === undefined || draftBudget === undefined) return
    if (draftName.trim() === '') { reportError(t('create.needName')); return }
    if (draftCharter.trim() === '') { reportError(t('create.needCharter')); return }
    const result = await actions.publish({
      id: room.id,
      spec: { ...spec, name: draftName, charter: draftCharter, guard: draftGuard, budget: draftBudget },
    })
    if (!result.ok) { reportError(result.error.message); return }
    setDrawer(undefined)
  }

  const openCreate = (): void => {
    setNewName('')
    setNewCharter('')
    setNewSupervisor(robots[0] === undefined ? '' : robotKey(robots[0]))
    setNewMembers([])
    setCreating(true)
  }

  const createRoom = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    const supervisor = robots.find(robot => robotKey(robot) === newSupervisor)
    const selectedRobots = robots.filter(robot => newMembers.includes(robotKey(robot)) && robotKey(robot) !== newSupervisor)
    if (newName.trim() === '') { reportError(t('create.needName')); return }
    if (newCharter.trim() === '') { reportError(t('create.needCharter')); return }
    if (supervisor === undefined) { reportError(t('create.needSupervisor')); return }
    if (selectedRobots.length === 0) { reportError(t('create.needMember')); return }
    const slug = (value: string): string => {
      const normalized = value.toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '')
      return normalized === '' ? `agent-${String(robots.indexOf(supervisor) + 1)}` : normalized
    }
    const roomMembers: RoomMemberSpec[] = [
      {
        id: 'supervisor' as RoomMemberId,
        robot: { spec: supervisor.spec, revision: supervisor.revision },
        displayName: supervisor.name,
        role: 'coordinator',
        wake: { kind: 'all-human' },
        a2a: { canAddress: '*', accepts: ['request', 'delegate', 'handoff', 'reply'], requiresApproval: [] },
        budget: { turnInputTokens: 48_000, turnOutputTokens: 6_000, dailyTokens: 600_000 },
        enabled: true,
      },
      ...selectedRobots.map((robot, index): RoomMemberSpec => ({
        id: `${slug(robot.spec)}-${String(index + 1)}` as RoomMemberId,
        robot: { spec: robot.spec, revision: robot.revision },
        displayName: robot.name,
        role: 'worker',
        wake: { kind: 'mention' },
        a2a: { canAddress: '*', accepts: ['request', 'delegate', 'handoff', 'reply'], requiresApproval: [] },
        budget: { turnInputTokens: 48_000, turnOutputTokens: 6_000, dailyTokens: 600_000 },
        enabled: true,
      })),
    ]
    const roomSpec = roomSpecWithDefaults({
      name: newName,
      charter: newCharter,
      members: roomMembers,
      coordinator: 'supervisor' as RoomMemberId,
    })
    const result = await actions.publish({ spec: roomSpec })
    if (!result.ok) { reportError(result.error.message); return }
    setCreating(false)
    setSelected(result.value.id)
  }

  const toggleNewMember = (key: string): void => {
    setNewMembers(current => current.includes(key) ? current.filter(value => value !== key) : [...current, key])
  }

  const visibleWork = selectedMember === undefined ? work : work.filter(record => record.member === selectedMember.id)
  const lastGuard = [...messages].reverse().find(message => message.kind === 'guard')
  const sessionOf = (member: RoomMemberSpec): string => room === undefined ? '' : `room-${room.id}-${member.id}`

  const toggleContext = (id: string): void => {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <div className={css.page}>
      {sidebarOpen ? <button type="button" className={css.sidebarBackdrop} aria-label={t('sidebar.close')} onClick={() => { setSidebarOpen(false) }} /> : null}
      <aside className={`${css.sidebar} ${sidebarOpen ? css.sidebarOpen : ''}`} aria-label={t('title')}>
        <div className={css.brand}>
          <div>
            <h1>{t('title')}</h1>
            <p>{t('subtitle')}</p>
          </div>
          <button type="button" className={css.mobileClose} aria-label={t('sidebar.close')} onClick={() => { setSidebarOpen(false) }}><IconCloseOutlineMedium /></button>
        </div>
        <div className={css.sidebarActions}>
          <Button onClick={openCreate}><IconPlusOutlineMedium />{t('sidebar.new')}</Button>
          <Button variant="outline" onClick={createWithConversation}>{t('sidebar.chatCreate')}</Button>
        </div>
        <div className={css.teamList}>
          {rooms.length === 0 ? (
            <div className={css.emptyTeams}>
              <strong>{t('sidebar.empty')}</strong>
              <span>{t('sidebar.emptyHint')}</span>
            </div>
          ) : rooms.map((candidate) => {
            const supervisor = candidate.spec.members.find(member => member.id === candidate.spec.routing.coordinator)
            return (
              <div key={candidate.id} className={css.teamRow}>
                <button
                  type="button"
                  className={`${css.teamItem} ${candidate.id === room?.id ? css.teamItemActive : ''}`}
                  onClick={() => { setSelected(candidate.id); setDrawer(undefined); setSidebarOpen(false); setMentionRequest(undefined) }}
                >
                  <span className={css.teamAvatar}>{initial(candidate.spec.name)}</span>
                  <span className={css.teamCopy}>
                    <span className={css.teamNameRow}>
                      <strong title={candidate.spec.name}>{candidate.spec.name}</strong>
                      <time>{timeOf(candidate.updatedAt)}</time>
                    </span>
                    <span className={css.teamMission} title={candidate.spec.charter}>{candidate.spec.charter}</span>
                    <span className={css.teamMeta}>
                      <span>{t('header.supervisor')} · {supervisor === undefined ? '—' : memberName(supervisor)}</span>
                      <span>{t('sidebar.members', { count: candidate.spec.members.length })}</span>
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  className={css.teamDelete}
                  aria-label={t('delete.label', { name: candidate.spec.name })}
                  title={t('delete.label', { name: candidate.spec.name })}
                  onClick={() => { setDeleting(candidate) }}
                >
                  <IconTrashOutlineMedium size={14} />
                </button>
              </div>
            )
          })}
        </div>
        <div className={css.sidebarFooter}>{t('sidebar.count', { count: rooms.length })}</div>
      </aside>

      <main className={css.maincontainer} id="maincontainer">
        {room === undefined || spec === undefined ? (
          <section className={css.emptyWorkspace}>
            <div className={css.emptySymbol}><IconPlusOutlineMedium size={28} /></div>
            <h2>{t('sidebar.empty')}</h2>
            <p>{t('sidebar.emptyHint')}</p>
            <div className={css.emptyActions}>
              <Button onClick={openCreate}>{t('sidebar.new')}</Button>
              <Button variant="outline" onClick={createWithConversation}>{t('sidebar.chatCreate')}</Button>
            </div>
          </section>
        ) : (
          <>
            <header className={css.header}>
              <button type="button" className={css.mobileMenu} onClick={() => { setSidebarOpen(true) }} aria-label={t('sidebar.open')}>
                <span /><span /><span />
              </button>
              <div className={css.headerCopy}>
                <div className={css.titleRow}>
                  <h2 title={spec.name}>{spec.name}</h2>
                  <span className={`${css.state} ${css[`state_${room.state}`]}`}>{t(`state.${room.state}`)}</span>
                </div>
                <p title={spec.charter}>{spec.charter}</p>
                <div className={css.supervisorLine}>
                  <span className={css.supervisorDot} />
                  <span>{t('header.supervisor')} <strong>{coordinator === undefined ? '—' : memberName(coordinator)}</strong></span>
                  <span>·</span>
                  <span>{t('header.members', { count: members.length })}</span>
                </div>
              </div>
              <div className={css.headerActions}>
                <Button variant="outline" size="sm" onClick={() => { setDrawer({ kind: 'tickets' }) }}>{t('header.tickets')}</Button>
                <Button variant="outline" size="sm" onClick={openSettings}>{t('header.settings')}</Button>
                <Button variant="ghost" size="sm" aria-label={room.state === 'active' ? t('header.pause') : t('header.resume')} onClick={() => { void togglePause() }}>
                  {room.state === 'active' ? <IconPauseOutlineMedium /> : <IconPlayOutlineMedium />}
                </Button>
              </div>
            </header>

            <section className={css.memberStrip} aria-label={t('members.title')}>
              <div className={css.memberStripLabel}>
                <strong>{t('members.title')}</strong>
                <span>{t('members.hint')}</span>
              </div>
              <div className={css.memberList}>
                {members.map((member, index) => (
                  <button type="button" className={css.memberChip} key={member.id} onClick={() => { setDrawer({ kind: 'member', member: member.id }) }}>
                    <span className={css.avatar} style={{ backgroundColor: colorAt(index) }}>
                      {initial(memberName(member))}
                      <i className={member.enabled ? css.online : css.offline} />
                    </span>
                    <span className={css.memberChipCopy}>
                      <strong>{memberName(member)}</strong>
                      <span>{t(`members.role.${member.role}`)}</span>
                    </span>
                  </button>
                ))}
              </div>
            </section>

            <div className={css.feed} ref={feed}>
              {messages.length === 0 ? (
                <div className={css.chatEmpty}>
                  <div className={css.chatEmptyAvatar}>{initial(coordinator === undefined ? spec.name : memberName(coordinator))}</div>
                  <h3>{t('chat.empty', { name: coordinator === undefined ? spec.name : memberName(coordinator) })}</h3>
                  <p>{t('chat.emptyHint')}</p>
                </div>
              ) : messages.map((message, index) => {
                const author = message.author
                const member = author.kind === 'member' ? members.find(candidate => candidate.id === author.id) : undefined
                const sessionRef = message.sessionRef
                const name = author.kind === 'human'
                  ? t('chat.you')
                  : author.kind === 'member' ? member === undefined ? author.id : memberName(member) : t('chat.system')
                if (message.kind === 'activity') {
                  return (
                    <div className={css.activity} key={message.id}>
                      <span className={message.activity?.done === true ? css.activityDone : css.activityRunning} />
                      <span>{name} · {message.activity?.done === true ? t('chat.finished') : t('chat.working')}</span>
                      {sessionRef === undefined ? null : (
                        <button type="button" onClick={() => { props.openSession(sessionRef.sessionId, room.id) }}>
                          {t('chat.openSession')}
                        </button>
                      )}
                    </div>
                  )
                }
                if (author.kind === 'system' || message.kind === 'guard') {
                  return (
                    <div className={message.kind === 'guard' ? css.guardMessage : css.systemMessage} key={message.id}>
                      <span>{message.text}</span>
                      {message.kind === 'guard' && room.state === 'tripped' && lastGuard?.id === message.id
                        && resolvedGuard !== `${room.id}:${message.id}` ? (
                          <div className={css.guardActions}>
                            <Button size="sm" disabled={guardPending !== undefined} onClick={() => { void runGuardAction('resume', message) }}>
                              {guardPending === 'resume' ? t('guard.processing') : t('guard.recover')}
                            </Button>
                            <Button size="sm" variant="outline" disabled={guardPending !== undefined} onClick={() => { void runGuardAction('relaxOnce', message) }}>
                              {guardPending === 'relaxOnce' ? t('guard.processing') : t('guard.relax')}
                            </Button>
                            <Button size="sm" variant="ghost" disabled={guardPending !== undefined} onClick={() => { void runGuardAction('endEpisode', message) }}>
                              {guardPending === 'endEpisode' ? t('guard.processing') : t('guard.end')}
                            </Button>
                          </div>
                        ) : null}
                    </div>
                  )
                }
                if (message.kind === 'approval' && message.approval !== undefined) {
                  const approval = message.approval
                  return (
                    <div className={css.approval} key={message.id}>
                      <strong>{t('approval.title')}</strong>
                      <p>{message.text}</p>
                      {approval.decision === undefined ? (
                        <div>
                          <Button size="sm" onClick={() => { void actions.approve({ room: room.id, approval: approval.id, decision: 'approved' }) }}>{t('approval.approve')}</Button>
                          <Button size="sm" variant="outline" onClick={() => { void actions.approve({ room: room.id, approval: approval.id, decision: 'rejected' }) }}>{t('approval.reject')}</Button>
                        </div>
                      ) : <span>{approval.decision === 'approved' ? t('approval.approved') : t('approval.rejected')}</span>}
                    </div>
                  )
                }
                const human = author.kind === 'human'
                const body = message.kind === 'a2a' ? message.a2a?.task ?? message.text : message.text
                const context = message.kind === 'a2a' ? message.a2a?.context : undefined
                return (
                  <article className={`${css.message} ${human ? css.messageHuman : ''}`} key={message.id}>
                    <span className={css.messageAvatar} style={{ backgroundColor: human ? '#171717' : colorAt(index) }}>{initial(name)}</span>
                    <div className={css.messageContent}>
                      <div className={css.messageMeta}>
                        <strong>{name}</strong>
                        {message.kind === 'a2a' ? <span>{t('chat.delegate')}</span> : null}
                        {message.kind === 'reply' ? <span>{t('chat.reply')}</span> : null}
                        <time>{timeOf(message.at)}</time>
                      </div>
                      {message.mentions.length > 0 ? <div className={css.mentions}>{message.mentions.map(id => <span key={id}>{t('chat.mention', { name: labels.get(id) ?? id })}</span>)}</div> : null}
                      <div className={human ? css.bubble : `${css.bubble} ${css.markdownBubble}`}>
                        {human ? body : <MarkdownText text={body} labels={markdownLabels} />}
                      </div>
                      {context !== undefined && context.trim() !== '' ? (
                        <div className={css.context}>
                          <button type="button" onClick={() => { toggleContext(message.id) }}>{expanded.has(message.id) ? t('chat.less') : t('chat.more')}</button>
                          {expanded.has(message.id) ? <pre>{context}</pre> : null}
                        </div>
                      ) : null}
                      {sessionRef === undefined ? null : (
                        <button type="button" className={css.sessionLink} onClick={() => { props.openSession(sessionRef.sessionId, room.id) }}>
                          {t('chat.openSession')}
                        </button>
                      )}
                    </div>
                  </article>
                )
              })}
            </div>

            <footer className={css.composerArea} ref={composerArea}>
              {mentionRequest === undefined ? null : (
                <MenuSurface ref={mentionMenu} className={css.mentionMenu} style={{ maxHeight: mentionMaxHeight }}>
                  <div className={css.mentionTitle}>{t('composer.mentionTitle')}</div>
                  <div className={css.mentionList} id={mentionListId} role="listbox" aria-label={t('composer.mentionList')}>
                    {mentionCandidates.length === 0 ? <div className={css.mentionEmpty}>{t('composer.mentionEmpty')}</div> : null}
                    {mentionCandidates.map((member, index) => (
                      <button
                        type="button"
                        id={mentionOptionId(index)}
                        role="option"
                        aria-selected={index === mentionActiveIndex}
                        className={`${css.mentionOption} ${index === mentionActiveIndex ? css.mentionOptionActive : ''}`}
                        key={member.id}
                        onMouseDown={(event) => { event.preventDefault(); selectMention(member) }}
                        onMouseMove={() => { setMentionActive(index) }}
                      >
                        <span
                          className={css.avatar}
                          style={{ backgroundColor: colorAt(members.indexOf(member)) }}
                        >
                          {initial(memberName(member))}
                        </span>
                        <span className={css.mentionOptionCopy}>
                          <strong>{memberName(member)}</strong>
                          <span>{t(`members.role.${member.role}`)}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </MenuSurface>
              )}
              {room.state === 'paused' ? <div className={css.locked}>{t('composer.locked')}</div> : null}
              <form className={css.composer} onSubmit={submit}>
                <textarea
                  ref={composerInput}
                  aria-label={t('composer.placeholder')}
                  aria-autocomplete="list"
                  aria-controls={mentionRequest === undefined ? undefined : mentionListId}
                  aria-expanded={mentionRequest !== undefined}
                  aria-activedescendant={mentionRequest !== undefined && mentionCandidates.length > 0
                    ? mentionOptionId(mentionActiveIndex)
                    : undefined}
                  placeholder={t('composer.placeholder')}
                  value={text}
                  rows={2}
                  onChange={(event) => {
                    const input = event.currentTarget
                    setText(input.value)
                    updateMention(input.value, input.selectionStart === input.selectionEnd ? input.selectionStart : null)
                  }}
                  onSelect={(event) => {
                    const input = event.currentTarget
                    updateMention(input.value, input.selectionStart === input.selectionEnd ? input.selectionStart : null)
                  }}
                  onKeyDown={composerKeyDown}
                />
                <Button type="submit" className={css.sendButton} disabled={text.trim() === '' || sending} aria-label={t('composer.send')}>
                  <IconSendOutlineMedium />
                  <span>{sending ? t('composer.sending') : t('composer.send')}</span>
                </Button>
              </form>
              <div className={`${css.composerHint} ${addressedMembers.length > 0 ? css.composerHintTarget : ''}`}>
                {addressedMembers.length > 0
                  ? t('composer.target', { names: addressedMembers.map(memberName).join(' / ') })
                  : t('composer.hint')}
              </div>
            </footer>
          </>
        )}
      </main>

      {drawer === undefined || room === undefined ? null : (
        <div className={css.drawerLayer}>
          <button type="button" className={css.drawerBackdrop} aria-label={t('common.close')} onClick={() => { setDrawer(undefined) }} />
          <aside className={css.drawer} role="dialog" aria-label={drawer.kind === 'member' ? t('detail.title') : drawer.kind === 'settings' ? t('settings.title') : t('tickets.title')}>
            <div className={css.drawerHeader}>
              <div>
                <h3>{drawer.kind === 'member' ? t('detail.title') : drawer.kind === 'settings' ? t('settings.title') : t('tickets.title')}</h3>
                <p>{drawer.kind === 'member' && selectedMember !== undefined ? memberName(selectedMember) : drawer.kind === 'settings' ? t('settings.subtitle') : t('tickets.subtitle')}</p>
              </div>
              <button type="button" className={css.iconButton} aria-label={t('common.close')} onClick={() => { setDrawer(undefined) }}><IconCloseOutlineMedium /></button>
            </div>
            {drawer.kind === 'settings' ? (
              <form className={css.settingsBody} onSubmit={(event) => { event.preventDefault(); void saveSettings() }}>
                <label>{t('settings.name')}<input required value={draftName} onChange={(event) => { setDraftName(event.target.value) }} /></label>
                <label>{t('settings.charter')}<textarea required rows={8} value={draftCharter} onChange={(event) => { setDraftCharter(event.target.value) }} /></label>
                {draftGuard === undefined || draftBudget === undefined ? null : (
                  <>
                    <section className={css.settingsGroup} aria-label={t('settings.limits')}>
                      <h4>{t('settings.limits')}</h4>
                      <div className={css.settingsGrid}>
                        <NumberField label={t('settings.maxDepth')} min={1} max={8} value={draftGuard.maxDepth} onChange={(value) => { setDraftGuard({ ...draftGuard, maxDepth: value }) }} />
                        <NumberField label={t('settings.episodeTurns')} min={1} max={200} value={draftGuard.episodeTurns} onChange={(value) => { setDraftGuard({ ...draftGuard, episodeTurns: value }) }} />
                        <NumberField label={t('settings.episodeMessages')} min={1} max={500} value={draftGuard.episodeMessages} onChange={(value) => { setDraftGuard({ ...draftGuard, episodeMessages: value }) }} />
                        <NumberField label={t('settings.episodeTokens')} min={10_000} step={1000} value={draftGuard.episodeTokens} onChange={(value) => { setDraftGuard({ ...draftGuard, episodeTokens: value }) }} />
                        <NumberField label={t('settings.wallClock')} min={1} value={Math.round(draftGuard.wallClockMs / 60_000)} onChange={(value) => { setDraftGuard({ ...draftGuard, wallClockMs: value * 60_000 }) }} />
                        <NumberField label={t('settings.turnTimeout')} min={1} value={Math.round(draftGuard.memberTurnTimeoutMs / 1000)} onChange={(value) => { setDraftGuard({ ...draftGuard, memberTurnTimeoutMs: value * 1000 }) }} />
                        <NumberField label={t('settings.pingPong')} min={1} max={20} value={draftGuard.pingPongLimit} onChange={(value) => { setDraftGuard({ ...draftGuard, pingPongLimit: value }) }} />
                        <NumberField label={t('settings.duplicates')} min={0} max={10} value={draftGuard.maxDuplicates} onChange={(value) => { setDraftGuard({ ...draftGuard, maxDuplicates: value }) }} />
                        <NumberField label={t('settings.noProgress')} min={2} max={10} value={draftGuard.noProgressWindow} onChange={(value) => { setDraftGuard({ ...draftGuard, noProgressWindow: value }) }} />
                      </div>
                    </section>
                    <section className={css.settingsGroup} aria-label={t('settings.budget')}>
                      <h4>{t('settings.budget')}</h4>
                      <div className={css.settingsGrid}>
                        <NumberField label={t('settings.dailyTokens')} min={10_000} step={1000} value={draftBudget.dailyTokens} onChange={(value) => { setDraftBudget({ ...draftBudget, dailyTokens: value }) }} />
                        <NumberField label={t('settings.softLimit')} min={1} max={99} value={Math.round(draftBudget.softLimitRatio * 100)} onChange={(value) => { setDraftBudget({ ...draftBudget, softLimitRatio: value / 100 }) }} />
                      </div>
                    </section>
                  </>
                )}
                <Button className={css.settingsSave} type="submit" variant="primary">{t('settings.save')}</Button>
                <div className={css.settingsChat}>
                  <strong>{t('settings.chat')}</strong>
                  <p>{t('settings.chatHint')}</p>
                  <Button variant="outline" onClick={configureWithConversation}>{t('settings.chat')}</Button>
                </div>
              </form>
            ) : (
              <div className={css.drawerBody}>
                {selectedMember !== undefined ? (
                  <section className={css.agentCard}>
                    <div className={css.agentIdentity}>
                      <span className={css.agentAvatar}>{initial(memberName(selectedMember))}</span>
                      <div><strong>{memberName(selectedMember)}</strong><span>{t(`members.role.${selectedMember.role}`)}</span></div>
                    </div>
                    <dl>
                      <div><dt>{t('detail.agent')}</dt><dd>{selectedMember.id}</dd></div>
                      <div><dt>{t('detail.robot')}</dt><dd>{robotLabels.get(selectedMember.robot.spec) ?? selectedMember.robot.spec}</dd></div>
                      <div><dt>{t('detail.revision', { revision: selectedMember.robot.revision })}</dt><dd>{selectedMember.wake.kind === 'mention' ? t('members.wake') : t('members.allHuman')}</dd></div>
                    </dl>
                    <Button variant="outline" onClick={() => { props.openSession(sessionOf(selectedMember), room.id) }}>{t('detail.session')}</Button>
                  </section>
                ) : null}
                {workLoading && work.length === 0 ? <div className={css.ticketEmpty}>{t('tickets.loading')}</div> : visibleWork.length === 0 ? (
                  <div className={css.ticketEmpty}>{selectedMember === undefined ? t('tickets.empty') : t('detail.empty')}</div>
                ) : visibleWork.map(record => (
                  <article className={css.ticket} key={record.ticket}>
                    <div className={css.ticketTop}>
                      <span className={css.ticketId}>#{record.ticket}</span>
                      <span className={`${css.ticketState} ${css[`ticket_${record.state}`]}`}>{t(`tickets.state.${record.state}`)}</span>
                    </div>
                    <h4>{record.subject}</h4>
                    <p>{t('tickets.member')} <strong>{labels.get(record.member) ?? record.member}</strong></p>
                    <div className={css.ticketMeta}>
                      <span>{t('tickets.rounds', { count: record.rounds })}</span>
                      {record.review === undefined ? null : <span>{t('tickets.review', { count: record.review.rounds })}</span>}
                    </div>
                    {record.review !== undefined && record.review.findings.length > 0 ? (
                      <ul>{record.review.findings.map(finding => <li key={finding}>{finding}</li>)}</ul>
                    ) : null}
                  </article>
                ))}
              </div>
            )}
          </aside>
        </div>
      )}

      {creating ? (
        <div className={css.modalLayer}>
          <button type="button" className={css.modalBackdrop} aria-label={t('create.cancel')} onClick={() => { setCreating(false) }} />
          <form className={css.modal} onSubmit={(event) => { void createRoom(event) }}>
            <div className={css.modalHeader}>
              <div><h3>{t('create.title')}</h3><p>{t('create.subtitle')}</p></div>
              <button type="button" className={css.iconButton} aria-label={t('create.cancel')} onClick={() => { setCreating(false) }}><IconCloseOutlineMedium /></button>
            </div>
            {robots.length < 2 ? (
              <div className={css.emptyRobots}><p>{t('create.emptyRobots')}</p><Button type="button" onClick={props.openRobots}>{t('create.openRobots')}</Button></div>
            ) : (
              <div className={css.modalBody}>
                <label>{t('create.name')}<input autoFocus aria-label={t('create.name')} placeholder={t('create.namePlaceholder')} value={newName} onChange={(event) => { setNewName(event.target.value) }} /></label>
                <label>{t('create.charter')}<textarea aria-label={t('create.charter')} rows={4} placeholder={t('create.charterPlaceholder')} value={newCharter} onChange={(event) => { setNewCharter(event.target.value) }} /></label>
                <label>{t('create.supervisor')}
                  <select aria-label={t('create.supervisor')} value={newSupervisor} onChange={(event) => { setNewSupervisor(event.target.value); setNewMembers(current => current.filter(key => key !== event.target.value)) }}>
                    {robots.map(robot => <option key={robotKey(robot)} value={robotKey(robot)}>{robot.name} · {robot.mission}</option>)}
                  </select>
                </label>
                <fieldset className={css.robotPicker}>
                  <legend>{t('create.members')}</legend>
                  <span>{t('create.selected', { count: newMembers.filter(key => key !== newSupervisor).length })}</span>
                  {robots.map((robot) => {
                    const key = robotKey(robot)
                    const disabled = key === newSupervisor
                    return (
                      <label className={`${css.robotOption} ${disabled ? css.robotDisabled : ''}`} key={key}>
                        <input type="checkbox" aria-label={`${robot.name} · ${robot.mission}`} disabled={disabled} checked={!disabled && newMembers.includes(key)} onChange={() => { toggleNewMember(key) }} />
                        <span className={css.robotOptionAvatar}>{initial(robot.name)}</span>
                        <span><strong>{robot.name}</strong><small>{robot.mission}</small></span>
                      </label>
                    )
                  })}
                </fieldset>
              </div>
            )}
            <div className={css.modalFooter}>
              <Button type="button" variant="outline" onClick={() => { setCreating(false) }}>{t('create.cancel')}</Button>
              <Button type="submit" disabled={robots.length < 2}>{t('create.submit')}</Button>
            </div>
          </form>
        </div>
      ) : null}

      {deleting === undefined ? null : (
        <div className={css.modalLayer}>
          {/* The backdrop dismisses a click outside the dialog; keyboard users
              close it with the header control or the footer's cancel. */}
          <div
            className={css.modalBackdrop}
            aria-hidden="true"
            onClick={() => { if (!deleteBusy) setDeleting(undefined) }}
          />
          <div className={css.modal} role="dialog" aria-modal="true" aria-label={t('delete.title')}>
            <div className={css.modalHeader}>
              <div>
                <h3>{t('delete.title')}</h3>
                <p>{t('delete.body', { name: deleting.spec.name })}</p>
                <p>{t('delete.members', { count: deleting.spec.members.length })}</p>
              </div>
              <button
                type="button"
                className={css.iconButton}
                aria-label={t('common.close')}
                disabled={deleteBusy}
                onClick={() => { setDeleting(undefined) }}
              >
                <IconCloseOutlineMedium />
              </button>
            </div>
            <div className={css.modalFooter}>
              <Button type="button" variant="outline" disabled={deleteBusy} onClick={() => { setDeleting(undefined) }}>
                {t('common.cancel')}
              </Button>
              <Button type="button" className={css.dangerAction} disabled={deleteBusy} onClick={() => { void confirmDelete() }}>
                {deleteBusy ? t('delete.busy') : t('delete.confirm')}
              </Button>
            </div>
          </div>
        </div>
      )}

      {error === undefined ? null : <div className={css.errorToast} role="alert"><span>{error}</span><button type="button" aria-label={t('common.close')} onClick={() => { setError(undefined) }}><IconCloseOutlineMedium /></button></div>}
    </div>
  )
}
