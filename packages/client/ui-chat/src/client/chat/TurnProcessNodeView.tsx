import { memo, useEffect, useState } from 'react'
import { IconChevronDownOutlineRegular } from '@tomato/client-ui-primitives'
import type { ChatNodeViewProps } from '../contract/slots.ts'
import { turnProcessAlwaysOpen } from '../contract/turn-process.ts'
import { formatRunDuration, LIVE_RUN_CLOCK_INTERVAL_MS } from './message-chrome.ts'
import a11yCss from './accessibility.module.css'
import css from './TurnProcessNodeView.module.css'

/** Live or settled whole-Turn duration and process disclosure above its content. */
export const TurnProcessNodeView = memo(function TurnProcessNodeView({
  node, turnProcess, t,
}: ChatNodeViewProps<'turn-process'>) {
  if (turnProcess === undefined) throw new Error('turn-process node requires Turn process owner state')
  const open = !turnProcess.foldable || turnProcess.open
  const turn = node.location.kind === 'turn' || node.location.kind === 'step'
    ? node.location.turn
    : undefined
  const live = turn !== undefined && turn.status !== 'closed'
  const startTime = turn?.start?.time
  const paused = turnProcess.paused === true
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!live || startTime === undefined || paused) return
    setNow(Date.now())
    const timer = setInterval(() => { setNow(Date.now()) }, LIVE_RUN_CLOCK_INTERVAL_MS)
    return () => { clearInterval(timer) }
  }, [live, startTime, paused])
  // A direct answer has no process summary. Loaded history also renders this
  // same static branch, so reopening a Session never starts a live clock.
  const reason = turn?.end?.data.reason.kind
  const stopped = reason === 'aborted' || reason === 'interrupted'
  const terminalStatus = stopped || reason === 'error'
  const liveActivity = node.data.hasProcessActivity
    || node.data.toolCallCount > 0 || node.data.subagentCount > 0
  if (turn === undefined || !turnProcess.hasContent && !terminalStatus || live && !liveActivity) return null
  const canCollapse = !live && turnProcess.foldable && turnProcess.hasContent && !turnProcessAlwaysOpen(node)
  const endTime = live ? now : turn.end?.time
  const elapsedMs = startTime === undefined || endTime === undefined ? undefined
    : Math.max(1000, endTime - startTime)
  const duration = elapsedMs === undefined || stopped || reason === 'error' ? undefined
    : formatRunDuration(elapsedMs, t)
  const label = live ? t('message.turnProcess.processing')
    : stopped ? t('message.stopped')
      : reason === 'error' ? t('message.turnProcess.failed')
        : duration === undefined ? t('message.turnProcess.worked')
          : t('message.turnProcess.took')
  const announcement = live ? undefined
    : stopped ? t('message.stopped')
      : reason === 'error' ? t('message.turnProcess.failed')
        : t('message.turnProcess.worked')
  return (
    <>
      {announcement === undefined ? null : (
        <span className={a11yCss.visuallyHidden} role="status" aria-live="polite" aria-atomic="true">{announcement}</span>
      )}
      <button
        type="button"
        className={css.root}
        data-open={open || undefined}
        data-state={live ? 'running' : 'complete'}
        data-turn-process={node.data.turn}
        data-turn-process-messages={node.data.messageCount}
        data-turn-process-tool-calls={node.data.toolCallCount}
        data-turn-process-subagents={node.data.subagentCount}
        disabled={!canCollapse}
        aria-expanded={turnProcess.hasContent ? open : undefined}
        onClick={(event) => {
          event.currentTarget.focus()
          turnProcess.setOpen(!open)
        }}
      >
        <span className={css.label}>
          {label}
          {duration?.map((part, index) => (
            <span key={index} className={part.numeric ? css.durationNumber : undefined}>{part.text}</span>
          ))}
        </span>
        {canCollapse && <IconChevronDownOutlineRegular className={css.chevron} />}
      </button>
    </>
  )
})
