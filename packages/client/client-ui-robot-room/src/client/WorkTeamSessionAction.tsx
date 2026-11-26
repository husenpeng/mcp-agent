/** Session-header navigation back to the work team that owns a member Session. */
import { Button, IconChevronLeftOutlineRegular } from '@tomato/client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@tomato/client-ui-slots'
import type {} from '@tomato/client-ui-conversation/client'
import type { SnapshotStore } from '@tomato/client-store'
import { WORK_TEAM_NS } from './work-team-locales.ts'

/** Session origin and navigation owned by the work-team registration. */
export interface WorkTeamSessionActionInjected {
  readonly hooks: {
    readonly sessionOrigin: SnapshotStore<string | undefined>
  }
  /** Show the existing work-team main panel. */
  readonly returnToTeam: () => void
}

/** Strict Session-header props plus work-team origin and navigation. */
export type WorkTeamSessionActionProps =
  PropsRuntime<'conversation.session.header.actions'>
  & InjectFace<WorkTeamSessionActionInjected>
  & PropsLocale<typeof WORK_TEAM_NS>

/**
 * Show a return action only for the Session most recently opened from a work team.
 * @param props - Session identity, team-origin snapshot, navigation, and translator.
 * @returns the return action, or null for unrelated Sessions.
 */
export function WorkTeamSessionAction({
  sessionId, useSessionOrigin, returnToTeam, t,
}: WorkTeamSessionActionProps) {
  const openedFromTeam = useSessionOrigin(origin => origin === sessionId)
  if (!openedFromTeam) return null
  return (
    <Button variant="ghost" size="sm" onClick={returnToTeam}>
      <IconChevronLeftOutlineRegular size={14} aria-hidden="true" />
      {t('session.back')}
    </Button>
  )
}
