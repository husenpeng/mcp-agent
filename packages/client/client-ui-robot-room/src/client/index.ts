/** Browser entry for the supervisor-led work-team group chat. */
import type { Context as ClientContext } from '@tomato/cordis'
import { createSnapshotStore } from '@tomato/client-store'
import type { MainPanelId } from '@tomato/client-ui-layout/client'
import type { RobotRunsSnapshot, RobotRunsSource } from '@tomato/api-robot-controller/client'
import type {} from '@tomato/api-robot-controller/client'
import type {} from '@tomato/api-robot-room-controller/client'
import type {} from '@tomato/client-locale/client'
import type {} from '@tomato/client-ui-layout/client'
import type {} from '@tomato/client-ui-renderer/client'
import type {} from '@tomato/client-ui-conversation/client'
import type {} from '@tomato/client-ui-workspace/client'
import type { SessionId } from '@tomato/session'
import { WorkTeamPage } from './WorkTeamPage.tsx'
import { WorkTeamSessionAction } from './WorkTeamSessionAction.tsx'
import { RoomPanelIcon } from './RoomPanelIcon.tsx'
import { WORK_TEAM_NS, workTeamEn, workTeamZh } from './work-team-locales.ts'
import type { RoomRobotCatalogSnapshot, RoomRobotOption, WorkTeamInjected } from './types.ts'

/** Existing sidebar destination replaced by the production work-team page. */
export const PANEL_ID = 'collab' as MainPanelId

/** Required client services. */
export const inject = ['roomRuns', 'robotRuns', 'locale', 'layout', 'slots', 'uiWorkspace']

/** Project published robot revisions onto member choices. */
function robotOptions(snapshot: RobotRunsSnapshot): readonly RoomRobotOption[] {
  return snapshot.specs.map(revision => ({
    spec: revision.ref.spec,
    revision: revision.ref.revision,
    name: revision.spec.name,
    mission: revision.spec.goal.mission,
  }))
}

/** Identity-stable robot catalog for the group creator. */
class RobotCatalog {
  private last: RobotRunsSnapshot | undefined
  private snapshot: RoomRobotCatalogSnapshot = { options: [] }

  /** @param source - published robot registry. */
  constructor(private readonly source: RobotRunsSource) {}

  getSnapshot(): RoomRobotCatalogSnapshot {
    const current = this.source.getSnapshot()
    if (current !== this.last) {
      this.last = current
      this.snapshot = { options: robotOptions(current) }
    }
    return this.snapshot
  }

  subscribe(listener: () => void): () => void { return this.source.subscribe(listener) }
}

/**
 * Register the work-team main page and its existing sidebar destination.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  const t = ctx.locale.bind(WORK_TEAM_NS)
  ctx.effect(() => ctx.locale.register(WORK_TEAM_NS, { zh: workTeamZh, en: workTeamEn }), 'ui-work-team: dictionaries')
  const robots = new RobotCatalog(ctx.robotRuns.state)
  const sessionOrigin = createSnapshotStore<string | undefined>(undefined)
  const teamRoom = createSnapshotStore<string | undefined>(undefined)
  const createWithConversation = (prompt: string): void => {
    ctx.uiWorkspace.startSession(undefined, {
      prompt,
      whenDraftExists: 'replace',
    })
  }
  const face: WorkTeamInjected = {
    hooks: { rooms: ctx.roomRuns.state, robots },
    actions: {
      publish: request => ctx.roomRuns.publish(request),
      post: request => ctx.roomRuns.post(request),
      messages: request => ctx.roomRuns.messages(request),
      work: request => ctx.roomRuns.work(request),
      pause: request => ctx.roomRuns.pause(request),
      resume: request => ctx.roomRuns.resume(request),
      relaxOnce: request => ctx.roomRuns.relaxOnce(request),
      endEpisode: request => ctx.roomRuns.endEpisode(request),
      approve: request => ctx.roomRuns.approve(request),
      remove: request => ctx.roomRuns.remove(request),
    },
    openRobots: () => { createWithConversation(t('create.chatPrompt')) },
    openSession: (sessionId, roomId) => {
      sessionOrigin.set(sessionId)
      if (roomId !== undefined) teamRoom.set(roomId)
      ctx.uiWorkspace.openSession(sessionId as SessionId)
    },
    initialRoomId: () => teamRoom.getSnapshot(),
    pickDirectory: () => ctx.uiWorkspace.pickDirectory(),
    capabilities: request => ctx.robotRuns.capabilities(request),
    createWithConversation,
  }

  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: PANEL_ID,
    locale: WORK_TEAM_NS,
    inject: () => face,
  }, WorkTeamPage))

  ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
    name: 'conversation.session.header.actions',
    id: 'work-team-return',
    order: -30,
    locale: WORK_TEAM_NS,
    inject: () => ({
      hooks: { sessionOrigin },
      returnToTeam: () => {
        sessionOrigin.set(undefined)
        ctx.layout.selectPanel(PANEL_ID)
      },
    }),
  }, WorkTeamSessionAction))

  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 44,
    locale: WORK_TEAM_NS,
    label: () => t('nav'),
  }, RoomPanelIcon))
}

/** Client plugin registration for the supervisor-led work-team page. */
export default { inject, apply }
