/** Running Turn waiting indicator isolated from the transcript's render cycle. */
import { memo } from 'react'
import { TextShimmer } from '@tomato/client-ui-primitives'
import type { ChatViewSlotProps } from '../contract/slots.ts'
import { RunningMark } from './RunningMark.tsx'
import a11yCss from './accessibility.module.css'
import css from './ChatView.module.css'

interface RunningStatusProps {
  /** Keep the slot without showing or announcing the status: the Session stopped before its Turn closed. */
  readonly holding?: boolean
  readonly t: ChatViewSlotProps['t']
}

/**
 * Show a lightweight model-waiting indicator without duplicating the whole-Turn clock.
 * @param props - holding state and localized copy.
 * @returns the waiting indicator; mount while waiting for the next model output, or holding its slot hidden until
 * the Turn's actions row replaces it.
 */
export const RunningStatus = memo(function RunningStatus({ holding = false, t }: RunningStatusProps) {
  return (
    <div className={css.running} data-chat-running data-holding={holding ? '' : undefined} aria-hidden={holding || undefined}>
      {holding ? null : (
        <span className={a11yCss.visuallyHidden} role="status" aria-live="polite" aria-atomic="true">{t('chat.thinking')}</span>
      )}
      <span className={css.runningDivider} aria-hidden="true" />
      <span className={css.runningContent}>
        <RunningMark />
        <TextShimmer active={!holding} className={css.runningText}>{t('chat.thinking')}</TextShimmer>
      </span>
    </div>
  )
})
