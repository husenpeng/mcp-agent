/** Advanced robot settings: visual schedules, guarded budgets, memory, and subagents. */
import type { ReactNode } from 'react'
import { Button, Checkbox, Input } from '@tomato/client-ui-primitives'
import type { PropsLocale } from '@tomato/client-ui-slots'
import { type RobotCapabilityCatalog, type RobotSpec } from '@tomato/api-robot-controller/client'
import { NS, type RobotKey } from './locales.ts'

import { ChoiceRow, TagField } from './SpecFields.tsx'
import editorCss from './RobotConfigEditor.module.css'
import css from './RobotAdvancedSettings.module.css'

/** One nested value made writable for draft editing. */
type Writable<T> = T extends (infer U)[]
  ? Writable<U>[]
  : T extends object
    ? { -readonly [K in keyof T]: Writable<T[K]> }
    : T

type Trigger = RobotSpec['goal']['triggers'][number]
type Peer = RobotSpec['a2a']['peers'][number]

/** Weekday pills in cron order; Sunday is 0 and Monday is 1. */
const WEEKDAYS: readonly { readonly value: number; readonly label: RobotKey }[] = [
  { value: 1, label: 'adv.mon' },
  { value: 2, label: 'adv.tue' },
  { value: 3, label: 'adv.wed' },
  { value: 4, label: 'adv.thu' },
  { value: 5, label: 'adv.fri' },
  { value: 6, label: 'adv.sat' },
  { value: 0, label: 'adv.sun' },
]

/** Timeout choices shown as one segmented row. */
const TIMEOUTS = [5, 15, 30, 60] as const

/** Parsed weekly cron expression. An empty `days` means every day. */
interface CronPlan {
  readonly minute: number
  readonly hour: number
  readonly days: readonly number[]
}

/**
 * Read the subset of cron the visual picker can represent: `m h * * <days>`.
 * @param expression - stored cron expression.
 * @returns parsed fields, or undefined when the expression is outside that subset.
 */
function parseCron(expression: string): CronPlan | undefined {
  const fields = expression.trim().split(/\s+/u)
  if (fields.length !== 5) return undefined
  const [minute, hour, dayOfMonth, month, dayOfWeek] = fields
  if (minute === undefined || hour === undefined || dayOfMonth !== '*' || month !== '*') return undefined
  if (!/^\d{1,2}$/u.test(minute) || !/^\d{1,2}$/u.test(hour)) return undefined
  const minuteValue = Number(minute)
  const hourValue = Number(hour)
  if (minuteValue > 59 || hourValue > 23) return undefined
  if (dayOfWeek === '*') return { minute: minuteValue, hour: hourValue, days: [] }
  if (dayOfWeek === undefined || !/^\d(?:,\d)*$/u.test(dayOfWeek)) return undefined
  const days = [...new Set(dayOfWeek.split(',').map(Number))].filter(day => day >= 0 && day <= 7)
  if (days.length === 0) return undefined
  return { minute: minuteValue, hour: hourValue, days }
}

/**
 * Render `m h * * days`, where an empty day list means every day.
 * @param plan - visual plan.
 * @returns cron expression.
 */
function cronOf(plan: CronPlan): string {
  const days = plan.days.length === 0 ? '*' : [...plan.days].sort((left, right) => left - right).join(',')
  return `${String(plan.minute)} ${String(plan.hour)} * * ${days}`
}

/** Render an hour and minute as the time input's value. */
function timeValue(plan: CronPlan): string {
  return `${String(plan.hour).padStart(2, '0')}:${String(plan.minute).padStart(2, '0')}`
}

/** Props of the advanced settings cards. */
export interface RobotAdvancedSettingsProps extends PropsLocale<typeof NS> {
  readonly spec: Writable<RobotSpec>
  readonly update: (mutate: (draft: Writable<RobotSpec>) => void) => void
  readonly capabilities?: RobotCapabilityCatalog | undefined
  readonly robotNames?: readonly string[] | undefined
  /** Provider issue for one specification path. */
  readonly issueFor?: ((path: string) => string | undefined) | undefined
}

/**
 * Render the advanced design's four cards plus its guardrail matrix.
 * Unsupported deployment policy controls render as locked facts, never as
 * editable values that the specification cannot store.
 * @param props - draft, updater, deployment facts, and copy.
 * @returns advanced settings cards.
 */
export function RobotAdvancedSettings({
  spec, update, capabilities, robotNames = [], issueFor, t,
}: RobotAdvancedSettingsProps): ReactNode {
  const triggers = spec.goal.triggers
  const readonly = spec.capability.permissionPreset === 'readonly'
  const webEnabled = spec.capability.network !== 'none'
  const toolChips: { label: RobotKey; state: 'ok' | 'controlled' | 'off' }[] = [
    { label: 'adv.toolsRead', state: 'ok' },
    { label: readonly ? 'adv.toolsReadonly' : 'adv.toolsWrite', state: readonly ? 'off' : 'ok' },
    { label: 'adv.toolsWeb', state: webEnabled ? 'ok' : 'off' },
    { label: 'adv.toolsShell', state: spec.capability.sandbox === 'none' ? 'controlled' : 'ok' },
  ]
  const updateTrigger = (index: number, next: Trigger): void => {
    update((draft) => { draft.goal.triggers[index] = next })
  }
  const updatePeer = (index: number, next: Partial<Peer>): void => {
    update((draft) => {
      const current = draft.a2a.peers[index]
      if (current !== undefined) Object.assign(current, next)
    })
  }
  const timeoutMinutes = Math.round(spec.goal.budget.millis / 60_000)
  const issue = (path: string): ReactNode => issueFor === undefined || issueFor(path) === undefined
    ? null
    : <em className={editorCss.issue}>{issueFor(path)}</em>

  return (
    <>
      <section className={editorCss.card}>
        <header className={editorCss.cardHead}>
          <h3 className={editorCss.cardTitle}>{t('adv.triggerTitle')}</h3>
          <p className={editorCss.cardHint}>{t('adv.triggerHint')}</p>
        </header>
        <div className={css.triggerList}>
          {triggers.map((trigger, index) => {
            const plan = trigger.kind === 'cron' ? parseCron(trigger.expression) : undefined
            const setCronExpression = (expression: string): void => {
              update((draft) => {
                const current = draft.goal.triggers[index]
                if (current?.kind === 'cron') current.expression = expression
              })
            }
            const commitCron = (next: CronPlan): void => {
              setCronExpression(cronOf(next))
            }
            const toggleDay = (day: number): void => {
              if (plan === undefined) return
              const days = plan.days.length === 0
                ? [day]
                : plan.days.includes(day) ? plan.days.filter(value => value !== day) : [...plan.days, day]
              commitCron({ ...plan, days })
            }
            return (
              <div key={index} className={css.triggerBlock}>
                <div className={editorCss.row}>
                  <span className={editorCss.rowLabel}>{t('adv.kind')}</span>
                  <div className={editorCss.control}>
                    <div className={css.seg} role="radiogroup" aria-label={t('adv.kind')}>
                      {([
                        { kind: 'manual' as const, label: 'adv.manual' as const },
                        { kind: 'cron' as const, label: 'adv.cron' as const },
                        { kind: 'event' as const, label: 'adv.event' as const },
                      ]).map(option => (
                        <button
                          key={option.kind}
                          type="button"
                          role="radio"
                          aria-checked={trigger.kind === option.kind}
                          className={trigger.kind === option.kind ? `${css.segOption} ${css.segSelected}` : css.segOption}
                          onClick={() => {
                            updateTrigger(index, option.kind === 'manual'
                              ? { kind: 'manual' }
                              : option.kind === 'event' ? { kind: 'event', topic: '' } : { kind: 'cron', expression: '0 9 * * 1', timeZone: 'Asia/Shanghai' })
                          }}
                        >
                          {t(option.label)}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {trigger.kind === 'cron' ? (
                  <>
                    <div className={editorCss.row}>
                      <span className={editorCss.rowLabel}>{t('adv.timeZone')}</span>
                      <div className={editorCss.control}>
                        <Input
                          aria-label={t('adv.timeZone')}
                          value={trigger.timeZone}
                          onChange={(event) => {
                            const timeZone = event.target.value
                            update((draft) => {
                              const current = draft.goal.triggers[index]
                              if (current?.kind === 'cron') current.timeZone = timeZone
                            })
                          }}
                        />
                        <p className={editorCss.hint}>{t('adv.timeZoneHint')}</p>
                      </div>
                    </div>
                    <div className={editorCss.row}>
                      <span className={editorCss.rowLabel}>{t('adv.cycle')}</span>
                      <div className={editorCss.control}>
                        {plan === undefined ? (
                          <div className={css.rawPlan}>
                            <code>{trigger.expression}</code>
                            <Button size="sm" variant="outline" onClick={() => { setCronExpression('0 9 * * 1') }}>
                              {t('adv.useVisual')}
                            </Button>
                            <p className={editorCss.hintError}>{t('adv.rawCron')}</p>
                          </div>
                        ) : (
                          <>
                            <div className={css.planRow}>
                              <div className={css.freq}>
                                <Button
                                  size="sm"
                                  variant={plan.days.length === 0 ? 'primary' : 'outline'}
                                  onClick={() => { commitCron({ ...plan, days: [] }) }}
                                >{t('adv.daily')}</Button>
                                <Button
                                  size="sm"
                                  variant={plan.days.length === 0 ? 'outline' : 'primary'}
                                  onClick={() => { commitCron({ ...plan, days: plan.days.length === 0 ? [1] : plan.days }) }}
                                >{t('adv.weekly')}</Button>
                              </div>
                              <div className={css.days} role="group" aria-label={t('adv.cycle')}>
                                {WEEKDAYS.map((day) => {
                                  const active = plan.days.includes(day.value)
                                  return (
                                    <button
                                      key={day.value}
                                      type="button"
                                      aria-pressed={active}
                                      className={active ? `${css.day} ${css.daySelected}` : css.day}
                                      onClick={() => { toggleDay(day.value) }}
                                    >
                                      {t(day.label)}
                                    </button>
                                  )
                                })}
                              </div>
                              <Input
                                type="time"
                                aria-label={t('adv.time')}
                                value={timeValue(plan)}
                                onChange={(event) => {
                                  const [hour, minute] = event.target.value.split(':').map(Number)
                                  if (hour === undefined || minute === undefined) return
                                  commitCron({ ...plan, hour, minute })
                                }}
                              />
                            </div>
                            <div className={css.preview}>
                              <span className={css.previewTitle}>{t('adv.preview')}</span>
                              <code>{trigger.expression}</code>
                              <span className={css.previewHint}>{t('adv.previewNote')}</span>
                            </div>
                          </>
                        )}
                        {issue('goal.triggers')}
                      </div>
                    </div>
                  </>
                ) : null}

                {trigger.kind === 'event' ? (
                  <div className={editorCss.row}>
                    <span className={editorCss.rowLabel}>{t('adv.eventTopic')}</span>
                    <div className={editorCss.control}>
                      <Input
                        aria-label={t('adv.eventTopic')}
                        value={trigger.topic}
                        onChange={(event) => { updateTrigger(index, { ...trigger, topic: event.target.value }) }}
                      />
                    </div>
                  </div>
                ) : null}

                {triggers.length > 1 ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className={css.removeTrigger}
                    onClick={() => { update((draft) => { draft.goal.triggers.splice(index, 1) }) }}
                  >
                    {t('adv.removeTrigger')}
                  </Button>
                ) : null}
              </div>
            )
          })}
        </div>
        <Button
          size="sm"
          variant="outline"
          className={css.addTrigger}
          onClick={() => { update((draft) => { draft.goal.triggers.push({ kind: 'manual' }) }) }}
        >
          + {t('adv.addTrigger')}
        </Button>
      </section>

      <section className={editorCss.card}>
        <header className={editorCss.cardHead}>
          <h3 className={editorCss.cardTitle}>{t('adv.budgetTitle')}</h3>
          <p className={editorCss.cardHint}>{t('adv.budgetHint')}</p>
        </header>
        <div className={css.budgetGrid}>
          <div className={css.budgetItem}>
            <span className={css.itemTitle}>{t('adv.maxTools')}</span>
            <div className={css.stepper}>
              <Button
                size="sm"
                variant="outline"
                aria-label="-"
                onClick={() => { update((draft) => { draft.goal.budget.toolCalls = Math.max(1, draft.goal.budget.toolCalls - 5) }) }}
              >−</Button>
              <span className={css.stepperValue}>{spec.goal.budget.toolCalls}</span>
              <Button
                size="sm"
                variant="outline"
                aria-label="+"
                onClick={() => { update((draft) => { draft.goal.budget.toolCalls = Math.min(1000, draft.goal.budget.toolCalls + 5) }) }}
              >+</Button>
            </div>
            <span className={css.itemHint}>{t('adv.toolsRange')}</span>
          </div>
          <div className={css.budgetItem}>
            <span className={css.itemTitle}>{t('adv.timeout')}</span>
            <div className={css.timeoutRow} role="radiogroup" aria-label={t('adv.timeout')}>
              {TIMEOUTS.map(minutes => (
                <button
                  key={minutes}
                  type="button"
                  role="radio"
                  aria-checked={timeoutMinutes === minutes}
                  className={timeoutMinutes === minutes ? `${css.timeout} ${css.timeoutSelected}` : css.timeout}
                  onClick={() => { update((draft) => { draft.goal.budget.millis = minutes * 60_000 }) }}
                >{t('adv.minutes', { n: String(minutes) })}</button>
              ))}
            </div>
            <span className={css.itemHint}>{t('adv.timeoutRange')}</span>
          </div>
          <div className={css.budgetItem}>
            <span className={css.itemTitle}>{t('adv.cost')}</span>
            <div className={css.costRow}>
              <label className={css.costField}>
                <span>{t('adv.perRun')}</span>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  aria-label={t('adv.perRun')}
                  value={String(spec.goal.budget.cost)}
                  onChange={(event) => {
                    const value = Number(event.target.value)
                    if (Number.isFinite(value) && value >= 0) update((draft) => { draft.goal.budget.cost = value })
                  }}
                />
              </label>
              <label className={`${css.costField} ${css.lockedField}`}>
                <span>{t('adv.dailyBudget')}</span>
                <Input disabled readOnly value="" placeholder={t('adv.dailyLocked')} aria-label={t('adv.dailyBudget')} />
              </label>
            </div>
            <span className={css.itemHint}>{t('adv.costHint')}</span>
          </div>
        </div>

        <div className={css.toolPolicy}>
          <span className={css.itemTitle}>{t('adv.toolPolicy')}</span>
          <div className={css.policyChips}>
            {toolChips.map(chip => (
              <span key={chip.label} className={chip.state === 'ok' ? css.policyOk : chip.state === 'controlled' ? css.policyControlled : css.policyOff}>
                {t(chip.label)}
              </span>
            ))}
          </div>
          <span className={css.itemHint}>{t('adv.toolPolicyNote')}</span>
        </div>

        <div className={css.approval}>
          <span className={css.itemTitle}>{t('adv.approval')}</span>
          <div className={css.approvalRows}>
            {(['adv.approvalMail', 'adv.approvalDelete', 'adv.approvalBid'] as const).map(key => (
              <span key={key} className={css.approvalGate}>{t(key)}</span>
            ))}
          </div>
          <span className={css.itemHint}>{t('adv.approvalNote')}</span>
        </div>
      </section>

      <div className={css.twoColumns}>
        <section className={editorCss.card}>
          <header className={editorCss.cardHead}>
            <h3 className={editorCss.cardTitle}>{t('adv.memoryTitle')}</h3>
            <p className={editorCss.cardHint}>{t('adv.memoryHint')}</p>
          </header>
          <ChoiceRow
            label={t('adv.memoryEnabled')}
            value={spec.memory.enabled === false ? 'off' : 'on'}
            options={[
              { value: 'on', label: t('field.memoryOn') },
              { value: 'off', label: t('field.memoryOff') },
            ]}
            onChange={(value) => { update((draft) => { draft.memory.enabled = value === 'on' }) }}
          />
          <div className={css.scopeRow}>
            <span className={css.itemTitle}>{t('adv.scope')}</span>
            <div className={css.scopeSeg} aria-label={t('adv.scope')} aria-disabled="true">
              {(['adv.scopeSession', 'adv.scopeWorkspace', 'adv.scopePrivate'] as const).map((key, index) => (
                <span key={key} className={index === 2 ? `${css.scopeOption} ${css.scopeSelected}` : css.scopeOption}>{t(key)}</span>
              ))}
            </div>
            <span className={css.itemHint}>{t('adv.scopeLocked')}</span>
          </div>
          <div className={css.lockedPanel}>
            <span className={css.itemTitle}>{t('adv.quota')}</span>
            <span className={css.itemHint}>{t('adv.quotaLocked')}</span>
          </div>
          {capabilities?.memoryAvailable === false
            ? <span className={editorCss.hintError}>{t('editor.memoryUnavailable')}</span>
            : null}
          <TagField
            label={t('field.memoryRead')}
            values={spec.memory.read}
            onChange={(next) => { update((draft) => { draft.memory.read = next }) }}
            options={[]}
            addLabel={t('editor.add')}
            removeLabel={t('editor.remove')}
            optionsLabel={t('editor.pickLocal')}
          />
          <TagField
            label={t('field.memoryWrite')}
            values={spec.memory.write}
            onChange={(next) => { update((draft) => { draft.memory.write = next }) }}
            options={[]}
            addLabel={t('editor.add')}
            removeLabel={t('editor.remove')}
            optionsLabel={t('editor.pickLocal')}
          />
          <ChoiceRow
            label={t('adv.recall')}
            value={spec.memory.recall}
            options={[
              { value: 'none', label: t('field.recallNone') },
              { value: 'keyword', label: t('field.recallKeyword') },
              { value: 'hybrid', label: t('field.recallHybrid') },
            ]}
            onChange={(value) => { update((draft) => { draft.memory.recall = value }) }}
          />
          <div className={css.depthRow}>
            <span className={css.itemTitle}>{t('field.retentionDays')}</span>
            <Input
              type="number"
              min="0"
              aria-label={t('field.retentionDays')}
              value={String(spec.memory.retentionDays ?? 0)}
              onChange={(event) => {
                const value = Number(event.target.value)
                update((draft) => { if (value > 0) draft.memory.retentionDays = value; else delete draft.memory.retentionDays })
              }}
            />
          </div>
        </section>

        <section className={editorCss.card}>
          <header className={editorCss.cardHead}>
            <h3 className={editorCss.cardTitle}>{t('adv.subagentTitle')}</h3>
            <p className={editorCss.cardHint}>{t('adv.subagentHint')}</p>
          </header>
          <div className={css.depthRow}>
            <span className={css.itemTitle}>{t('adv.depth')}</span>
            <span className={css.lockedValue}>{t('adv.depthLocked')}</span>
            <span className={css.safeBadge}>{t('adv.antiLoop')}</span>
          </div>
          <div className={css.peerList}>
            <span className={css.itemTitle}>{t('adv.peers')}</span>
            {spec.a2a.peers.length === 0 ? <span className={css.itemHint}>{t('adv.noPeers')}</span> : null}
            {spec.a2a.peers.map((peer, index) => (
              <div key={index} className={css.peerRow}>
                <Input
                  aria-label={t('adv.addPeer')}
                  list="robot-peer-names"
                  placeholder={t('editor.peerName')}
                  value={peer.peer}
                  onChange={(event) => { updatePeer(index, { peer: event.target.value }) }}
                />
                <Checkbox
                  checked={peer.requiresApproval}
                  onChange={(next) => { updatePeer(index, { requiresApproval: next }) }}
                  label={t('editor.peerApproval')}
                />
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`${t('adv.removePeer')} ${peer.peer}`}
                  onClick={() => { update((draft) => { draft.a2a.peers.splice(index, 1) }) }}
                >×</Button>
              </div>
            ))}
            <datalist id="robot-peer-names">
              {robotNames.map(name => <option key={name} value={name} />)}
            </datalist>
            <Button
              size="sm"
              variant="outline"
              className={css.addTrigger}
              onClick={() => {
                update((draft) => {
                  draft.a2a.peers.push({
                    peer: '',
                    budget: { tokens: 10_000, millis: 60_000, cost: 0, toolCalls: 10 },
                    requiresApproval: false,
                  })
                })
              }}
            >+ {t('adv.addPeer')}</Button>
          </div>
        </section>
      </div>

      <section className={editorCss.card}>
        <header className={editorCss.cardHead}>
          <h3 className={editorCss.cardTitle}>{t('adv.guardTitle')}</h3>
          <p className={editorCss.cardHint}>{t('adv.guardHint')}</p>
        </header>
        <div className={css.guards}>
          {([
            { tone: 'warn', title: 'adv.guardBudget', body: 'adv.guardBudgetBody' },
            { tone: 'warn', title: 'adv.guardPermission', body: 'adv.guardPermissionBody' },
            { tone: 'safe', title: 'adv.guardSafe', body: 'adv.guardSafeBody' },
          ] as const).map(row => (
            <div key={row.title} className={row.tone === 'warn' ? css.guardWarn : css.guardSafe}>
              <span className={css.guardTitle}>{t(row.title)}</span>
              <span className={css.guardBody}>{t(row.body)}</span>
            </div>
          ))}
        </div>
      </section>
      <span className={editorCss.notice}>{t('editor.advancedDefaults')}</span>
    </>
  )
}
