/** Compact composer button and global failure toast for toggling CUA Live from any conversation. */
import { useState } from 'react'
import { Button, IconWarningOutlineRegular, Toast } from '@tomato/client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@tomato/client-ui-slots'
import type { SnapshotStore } from '@tomato/client-store'
import type { CuaLiveControlStatus } from '../access-types.ts'
import type { NS } from './locales.ts'

/** One failed CUA Live toggle retained until its notice toast finishes. */
export interface CuaLiveNotice {
  readonly id: number
  readonly operation: 'start' | 'stop'
  readonly message: string
}

/** Error-reporting action shared by the composer button and Desktop shortcut listener. */
export interface CuaLiveErrorFace {
  reportLiveError: (error: unknown, active?: boolean) => void
}

/** Injected face shared by the composer Live trigger and the detail-page toggle. */
export interface CuaLiveLaunchFace extends CuaLiveErrorFace {
  hooks: { cuaLiveStatus: SnapshotStore<CuaLiveControlStatus> }
  toggleLive: (sessionId?: string) => Promise<void>
  refreshLive: () => void
}

/** Injected face for the frame-wide CUA Live failure toast. */
export interface CuaLiveNoticeFace {
  hooks: { cuaLiveNotice: SnapshotStore<CuaLiveNotice | null> }
  dismissLiveNotice: () => void
}

export type CuaLiveComposerButtonProps =
  PropsRuntime<'conversation.input.right'>
  & PropsLocale<typeof NS>
  & InjectFace<CuaLiveLaunchFace>

export type CuaLiveNoticeToastProps =
  PropsRuntime<'shell.overlay'>
  & PropsLocale<typeof NS>
  & InjectFace<CuaLiveNoticeFace>

/** Compact Live toggle rendered inside the composer right-hand toolbar on supported macOS hosts. */
export function CuaLiveComposerButton(props: CuaLiveComposerButtonProps) {
  const status = props.useCuaLiveStatus(value => value)
  const [busy, setBusy] = useState(false)
  if (!status.supported) return null
  const active = status.active
  const handleClick = async (): Promise<void> => {
    setBusy(true)
    try {
      await props.toggleLive(props.sessionId)
    } catch (error) {
      props.reportLiveError(error, active)
    } finally {
      setBusy(false)
    }
  }
  return <Button
    size="sm"
    variant={active ? 'primary' : 'outline'}
    disabled={busy}
    title={props.t('liveButtonTooltip')}
    aria-pressed={active}
    onClick={() => { void handleClick() }}
  >
    {props.t(active ? 'liveStop' : 'liveStart')}
  </Button>
}

/** Surface the latest CUA Live toggle failure as the shared top-center alert. */
export function CuaLiveNoticeToast(props: CuaLiveNoticeToastProps) {
  const notice = props.useCuaLiveNotice(value => value)
  if (notice === null) return null
  const message = notice.message === '' ? props.t('liveUnknownError') : notice.message
  const text = props.t(notice.operation === 'stop' ? 'liveStopFailed' : 'liveStartFailed', { message })
  return <Toast
    key={notice.id}
    text={text}
    icon={<IconWarningOutlineRegular size={18} />}
    holdMs={6000}
    onDone={props.dismissLiveNotice}
  />
}
