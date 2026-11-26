/**
 * Turn-tail memory card: after a Turn that produced high-value memory candidates,
 * ask the person whether each statement should be remembered. The card reads the
 * Host's turn-end announcement from the Session event window and runs the
 * `/memory` command without starting a model turn.
 */
import { useState, useSyncExternalStore } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@tomato/client-ui-slots'
import type { MemoryFlowCandidate, MemoryFlowItem } from './memory-flow.ts'
import css from './MemoryConfirmCard.module.css'

/** Everything the card needs injected for one Session. */
export interface MemoryConfirmInjected {
  /** Live memory rows over the Session's event window. */
  readonly flow: {
    readonly getSnapshot: () => readonly MemoryFlowItem[]
    readonly subscribe: (listener: () => void) => () => void
  }
  /**
   * Run one `/memory` command against the Session. The Host executes it without
   * a model turn, so a button confirms the record itself.
   */
  readonly run?: (text: string) => Promise<void>
}

/** IDs this card already settled in the browser. */
type Handled = readonly string[]

/**
 * Render the Turn's unconfirmed memory candidates as questions.
 * @param props - Turn location, live rows, command runner, and localized copy.
 * @returns one question per candidate, or null when the Turn announced none.
 */
export function MemoryConfirmCard({
  turn, flow, run, t,
}: PropsRuntime<'conversation.chat.turnTail'> & InjectFace<MemoryConfirmInjected> & PropsLocale<'museMemory'>) {
  const rows = useSyncExternalStore(flow.subscribe, flow.getSnapshot)
  const [handled, setHandled] = useState<Handled>([])
  const [pending, setPending] = useState<string | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)

  const row = rows.findLast(item => item.record === 'candidates' && item.turn === turn.turn)
  const candidates = row?.candidates?.filter(candidate => !handled.includes(candidate.id)) ?? []
  if (candidates.length === 0) return null

  const settle = async (candidate: MemoryFlowCandidate, confirm: boolean): Promise<void> => {
    /* v8 ignore next -- both controls are disabled when no runner is injected */
    if (run === undefined) return
    setPending(candidate.id)
    setError(undefined)
    try {
      await run(`/memory ${confirm ? 'confirm' : 'dismiss'} ${candidate.id}`)
      setHandled([...handled, candidate.id])
    } catch (cause: unknown) {
      setError(t('confirm.failed', { reason: cause instanceof Error ? cause.message : String(cause) }))
    } finally {
      setPending(undefined)
    }
  }

  return (
    <section className={css.card} data-memory-confirm={turn.turn} aria-label={t('confirm.title')}>
      <h3 className={css.title}>{t('confirm.title')}</h3>
      <ul className={css.rows}>
        {candidates.map((candidate) => {
          const statement = `${candidate.entity} / ${candidate.key}: ${candidate.value}`
          return (
            <li key={candidate.id} className={css.row}>
              <span className={css.question}>{t('confirm.question', { statement })}</span>
              <span className={css.controls}>
                <button
                  type="button"
                  className={css.action}
                  disabled={run === undefined || pending !== undefined}
                  onClick={() => { void settle(candidate, true) }}
                >
                  {t('confirm.save')}
                </button>
                <button
                  type="button"
                  className={css.action}
                  disabled={run === undefined || pending !== undefined}
                  onClick={() => { void settle(candidate, false) }}
                >
                  {t('confirm.skip')}
                </button>
              </span>
            </li>
          )
        })}
      </ul>
      {error === undefined ? null : <p className={css.error}>{error}</p>}
    </section>
  )
}
