/** Robot page selection shared by the sidebar roster and the main page. */
import { defineStore, type EngineStoreHandle } from '@tomato/client-store'
import type { RobotId } from '@tomato/api-robot-controller/client'
import type { SessionId } from '@tomato/session/types'

/** Which robot page view is showing. */
export type RobotPageView = 'roster' | 'config' | 'create'

/** Which robots the gallery shows by state. */
export type RobotStatusFilter = 'all' | 'running' | 'idle'

/** Robot page selection state. */
export interface RobotPageState {
  /** Gallery search text. */
  query: string
  /** Gallery state filter. */
  filter: RobotStatusFilter
  /** The roster, the guided creation flow, or the specification editor. */
  view: RobotPageView
  /** Robot the page shows or edits, when one is selected. */
  robotId?: RobotId | undefined
  /** Conversation Session currently open, when one is selected. */
  conversationId?: SessionId | undefined
}

type RobotPageActions = {
  openRoster: (draft: RobotPageState) => void
  selectRobot: (draft: RobotPageState, robotId: RobotId) => void
  startCreate: (draft: RobotPageState) => void
  configure: (draft: RobotPageState, robotId?: RobotId) => void
  openConversation: (draft: RobotPageState, conversationId: SessionId) => void
  back: (draft: RobotPageState) => void
  search: (draft: RobotPageState, query: string) => void
  filterBy: (draft: RobotPageState, filter: RobotStatusFilter) => void
}

/** Handle of the page selection store the slot renderer projects as `useRobotPage`. */
export type RobotPageStore = EngineStoreHandle<RobotPageState, RobotPageActions>

/** Live page selection instance: snapshot readers plus the bound actions. */
export type RobotPageInstance = ReturnType<RobotPageStore['create']>

/**
 * Create robot page selection before the first page render.
 * @returns the registration-owned selection store handle.
 */
export function createRobotPageStore(): RobotPageStore {
  return defineStore({
    init: (): RobotPageState => ({ view: 'roster', query: '', filter: 'all' }),
    actions: {
      openRoster: (draft) => {
        draft.view = 'roster'
        draft.conversationId = undefined
      },
      selectRobot: (draft, robotId) => {
        draft.view = 'roster'
        draft.robotId = robotId
        draft.conversationId = undefined
      },
      startCreate: (draft) => {
        draft.view = 'create'
        draft.robotId = undefined
        draft.conversationId = undefined
      },
      configure: (draft, robotId) => {
        draft.view = 'config'
        draft.robotId = robotId
        draft.conversationId = undefined
      },
      openConversation: (draft, conversationId) => {
        draft.conversationId = conversationId
      },
      back: (draft) => {
        draft.view = 'roster'
        draft.robotId = undefined
        draft.conversationId = undefined
      },
      search: (draft, query) => {
        draft.query = query
      },
      filterBy: (draft, filter) => {
        draft.filter = filter
      },
    },
  })
}
