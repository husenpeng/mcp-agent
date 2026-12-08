/** The Tomato Rbot configuration page: identity, capability, runtime, and preflight. */
import type { ReactNode } from 'react'
import { useEffect, useId, useState } from 'react'
import type { DirectoryListing } from '@tomato/api-remotes/client'
import { type RobotCapabilityCatalog, type RobotSpec, type RobotSpecIssue } from '@tomato/api-robot-controller/client'
import { emptyRobotSpec, MISSION_STUB, NAME_STUB } from './spec.ts'
import { nameProblem, judgeableCriterion, preflight, tokenLimitProblem, type PreflightCheck } from './preflight.ts'
import { Button, Input } from '@tomato/client-ui-primitives'
import type { PropsLocale } from '@tomato/client-ui-slots'
import { FolderPicker } from './FolderPicker.tsx'
import { ResourcePicker } from './ResourcePicker.tsx'
import { ChoiceRow, TagField, type Choice, type TagOption } from './SpecFields.tsx'
import { ModelField } from './ModelField.tsx'
import { RobotAdvancedSettings } from './RobotAdvancedSettings.tsx'
import type { RobotModelCatalog } from './model-catalog.ts'
import { NS, type RobotKey } from './locales.ts'
import css from './RobotConfigEditor.module.css'

/** One nested value made writable for draft editing. */
type Writable<T> = T extends (infer U)[]
  ? Writable<U>[]
  : T extends object
    ? { -readonly [K in keyof T]: Writable<T[K]> }
    : T

/** Data classes the specification schema accepts. */
const DATA_CLASSES = ['public', 'internal', 'confidential'] as const
/** A2A intents the specification schema accepts. */
const INTENTS = ['request', 'delegate', 'event'] as const

/** Project bare values onto options that carry their own label. */
const asOptions = (values: readonly string[]): TagOption[] => values.map(value => ({ value, label: value }))

const lines = (text: string): string[] => text.split('\n').map(item => item.trim()).filter(item => item !== '')

/** The draft's save intent: a draft stays a revision, installation also verifies it. */
export interface RobotConfigSubmitOptions {
  /** Whether the caller should install the saved revision and enable its runs. */
  readonly install?: boolean
}

/** Props of the specification editor. */
export interface RobotConfigEditorProps extends PropsLocale<typeof NS> {
  /** Specification to edit; omitted starts a new robot. */
  readonly initial?: RobotSpec | undefined
  /** Whether a save is in flight. */
  readonly busy?: boolean | undefined
  /** Provider field issues from the last rejected save. */
  readonly issues?: readonly RobotSpecIssue[] | undefined
  /** Save the edited specification, optionally installing it. */
  readonly onSubmit: (spec: RobotSpec, options?: RobotConfigSubmitOptions) => void
  /** Close the editor without saving. */
  readonly onCancel: () => void
  /** Permission presets this deployment offers. */
  readonly presetOptions?: readonly Choice<string>[]
  /** Existing robot names offered for duplicate detection and peer fields. */
  readonly robotNames?: readonly string[]
  /** Whether the bound revision is already installed. */
  readonly installed?: boolean | undefined
  /** Local values the deployment offers for skill, tool, MCP, and Workspace fields. */
  readonly capabilities?: RobotCapabilityCatalog | undefined
  /** Model routes the deployment advertises, grouped by configured provider. */
  readonly models?: RobotModelCatalog | undefined
  /** Workspace directory that fills an empty root list, so a saved robot always records one. */
  readonly defaultWorkspaceRoot?: string | undefined
  /** List one Host directory level; omitted hides the folder browse action. */
  readonly listDirectory?: ((path?: string, signal?: AbortSignal) => Promise<DirectoryListing>) | undefined
  /** Open the Host's own folder chooser; omitted hides the folder browse action. */
  readonly pickDirectory?: (() => Promise<string | null>) | undefined
}

/** One permission card this editor renders. */
interface PermissionCard {
  readonly value: string
  readonly label: string
  readonly description: string
}

/** Standard preset names; a deployment may advertise different ones. */
const PRESET_LABELS: Record<string, { label: RobotKey; description: RobotKey }> = {
  readonly: { label: 'editor.permReadonly', description: 'editor.permReadonlyHint' },
  'workspace-write': { label: 'editor.permWorkspace', description: 'editor.permWorkspaceHint' },
  unrestricted: { label: 'editor.permUnrestricted', description: 'editor.permUnrestrictedHint' },
}

/** Labels of the six preflight checks when they pass. */
const CHECK_LABELS: Record<PreflightCheck['key'], RobotKey> = {
  name: 'preflight.name',
  mission: 'preflight.mission',
  criteria: 'preflight.criteria',
  skills: 'preflight.skills',
  workspace: 'preflight.workspace',
  permissions: 'preflight.permissions',
}

/** Labels of the six preflight checks when they need a fix. */
const CHECK_FAIL_LABELS: Record<PreflightCheck['key'], RobotKey> = {
  name: 'preflight.nameFail',
  mission: 'preflight.missionFail',
  criteria: 'preflight.criteriaFail',
  skills: 'preflight.skillsFail',
  workspace: 'preflight.workspaceFail',
  permissions: 'preflight.permissionsFail',
}

/** Anchor of the field one pending check points at. */
const CHECK_ANCHORS: Record<PreflightCheck['key'], string> = {
  name: 'robot-config-name',
  mission: 'robot-config-mission',
  criteria: 'robot-config-criteria',
  skills: 'robot-config-skills',
  workspace: 'robot-config-workspace',
  permissions: 'robot-config-permissions',
}

/** Copy of the name problem the field shows. */
const NAME_PROBLEMS: Record<NonNullable<ReturnType<typeof nameProblem>>, RobotKey> = {
  empty: 'editor.nameEmpty',
  short: 'editor.nameShort',
  long: 'editor.nameLong',
  characters: 'editor.nameCharacters',
  duplicate: 'editor.nameDuplicate',
}

/** Render the configuration page. */
export function RobotConfigEditor({
  initial, busy, issues, onSubmit, onCancel, presetOptions = [], robotNames = [], installed, capabilities, models,
  defaultWorkspaceRoot, listDirectory, pickDirectory, t,
}: RobotConfigEditorProps): ReactNode {
  const [spec, setSpec] = useState<Writable<RobotSpec>>(() => {
    const draft = structuredClone(initial ?? emptyRobotSpec()) as Writable<RobotSpec>
    // A robot without a root has no inspectable run directory, so a new or
    // rootless draft starts in the Workspace the page is viewing.
    if (draft.capability.workspaceRoots.length === 0 && defaultWorkspaceRoot !== undefined) {
      draft.capability.workspaceRoots = [defaultWorkspaceRoot]
    }
    return draft
  })
  const [advancedPage, setAdvancedPage] = useState(false)
  const [outputCap, setOutputCap] = useState(initial?.goal.maxOutputTokens === undefined ? '' : String(initial.goal.maxOutputTokens))
  const [showRequired, setShowRequired] = useState(false)
  const [picker, setPicker] = useState<'skills' | 'plugins' | 'mcp' | 'workspace'>()
  const [folderOpen, setFolderOpen] = useState(false)
  const scopeId = useId()
  const check = preflight(spec, {
    capabilities,
    existingNames: robotNames,
    ownName: initial?.name,
    presetValues: presetOptions.length === 0 ? undefined : presetOptions.map(option => option.value),
  })
  const nameIssue = nameProblem(spec.name, robotNames, initial?.name)
  const skillOptions = capabilities?.skills
  const skillNames = skillOptions === undefined ? undefined : new Set(skillOptions.map(option => option.value))
  const unavailableSkills = spec.capability.skills.filter(value => skillNames !== undefined && !skillNames.has(value))
  const skillLabel = (value: string): string => skillOptions?.find(option => option.value === value)?.label ?? value
  const skillReplacement = (value: string): string | undefined =>
    skillOptions?.find(option => option.value === `${value}-v2`)?.value
  // A rejected advanced field must be visible; opening its page keeps the
  // provider's message attached to the control that owns it.
  useEffect(() => {
    if (issues === undefined) return
    setAdvancedPage(true)
  }, [issues])
  const set = (mutate: (draft: Writable<RobotSpec>) => void): void => {
    const next = structuredClone(spec)
    mutate(next)
    setSpec(next)
  }
  const shownIssueFor = (path: string): string | undefined =>
    (issues ?? []).find(issue => issue.path === path)?.message
  // The provider reports nested field paths (`goal.model.provider`), while the
  // model field is one control; show the first problem it names.
  const modelIssue = issues?.find(issue => issue.path === 'goal.model' || issue.path.startsWith('goal.model.'))?.message
  const title = initial === undefined ? t('editor.create') : t('editor.titleNamed', { name: spec.name || t('editor.create') })
  const capProblem = tokenLimitProblem(outputCap)
  const canInstall = check.ready && capProblem === undefined
  const permissionCards: PermissionCard[] = (presetOptions.length === 0
    ? [
      { value: 'readonly', label: t('editor.permReadonly'), description: t('editor.permReadonlyHint') },
      { value: 'workspace-write', label: t('editor.permWorkspace'), description: t('editor.permWorkspaceHint') },
      { value: 'unrestricted', label: t('editor.permUnrestricted'), description: t('editor.permUnrestrictedHint') },
    ]
    : presetOptions.map((option) => {
      const meta = PRESET_LABELS[option.value]
      return {
        value: option.value,
        label: meta === undefined ? option.label : t(meta.label),
        description: meta === undefined ? '' : t(meta.description),
      }
    }))
  const revealPending = (): void => {
    const first = check.checks.find(candidate => !candidate.ok)
    if (first === undefined) return
    const target = document.getElementById(CHECK_ANCHORS[first.key])
    if (target !== null && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }
  }
  const submit = (install: boolean): void => {
    if (nameIssue !== undefined || spec.goal.mission.trim() === ''
      || spec.goal.mission.trim() === MISSION_STUB) {
      setShowRequired(true)
      revealPending()
      return
    }
    if (capProblem !== undefined) {
      setShowRequired(true)
      return
    }
    if (install && !check.ready) {
      setShowRequired(true)
      revealPending()
      return
    }
    const next = structuredClone(spec)
    // Empty peer rows are unfinished entries, not records the provider may reject.
    next.a2a.peers = next.a2a.peers.filter(peer => peer.peer.trim() !== '')
    if (next.description !== undefined && next.description.trim() === '') delete next.description
    onSubmit(next, install ? { install: true } : {})
  }

  const text = (label: RobotKey, value: string, change: (next: string) => void, path?: string): ReactNode => (
    <div className={css.field}>
      <span className={css.label}>{t(label)}</span>
      <Input aria-label={t(label)} value={value} onChange={(event) => { change(event.target.value) }} />
      {path === undefined || shownIssueFor(path) === undefined ? null : <em className={css.issue}>{shownIssueFor(path)}</em>}
    </div>
  )
  const area = (label: RobotKey, value: string, change: (next: string) => void, path?: string, placeholder?: string): ReactNode => (
    <div className={css.field}>
      <span className={css.label}>{t(label)}</span>
      <textarea
        aria-label={t(label)}
        rows={3}
        value={value}
        placeholder={placeholder}
        onChange={(event) => { change(event.target.value) }}
      />
      {path === undefined || shownIssueFor(path) === undefined ? null : <em className={css.issue}>{shownIssueFor(path)}</em>}
    </div>
  )
  const number = (label: RobotKey, value: number, change: (next: number) => void): ReactNode => (
    <label className={css.field}>
      <span className={css.label}>{t(label)}</span>
      <Input
        type="number"
        value={String(value)}
        onChange={(event) => { change(Number(event.target.value)) }}
      />
    </label>
  )
  const tags = (
    label: RobotKey, values: readonly string[], change: (next: string[]) => void,
    options: readonly TagOption[], hint?: RobotKey, path?: string, choose?: () => void,
  ): ReactNode => (
    <TagField
      label={t(label)}
      values={values}
      onChange={change}
      options={options}
      addLabel={t('editor.add')}
      removeLabel={t('editor.remove')}
      optionsLabel={t('editor.pickLocal')}
      {...choose === undefined ? {} : { onChoose: choose }}
      {...hint === undefined ? {} : { hint: t(hint) }}
      {...path === undefined ? {} : { issue: shownIssueFor(path) }}
    />
  )

  return (
    <div className={css.editor}>
      <header className={css.topbar}>
        <button type="button" className={css.breadcrumb} aria-label={t('editor.back')} onClick={onCancel}>
          {t(advancedPage ? 'editor.breadcrumbAdvanced' : 'editor.breadcrumb', { name: spec.name.trim() === '' ? NAME_STUB : spec.name })}
        </button>
        <span className={check.failed === 0 && capProblem === undefined ? css.statusOk : css.statusWarn}>
          <span className={css.statusDot} aria-hidden="true" />
          {capProblem !== undefined
            ? t(capProblem === 'notInteger' ? 'editor.outputLimitInteger' : 'editor.outputLimitPositive')
            : check.failed === 0
              ? t('editor.preflightStatusReady', { total: String(check.checks.length) })
              : t('editor.preflightStatus', { passed: String(check.passed), total: String(check.checks.length), failed: String(check.failed) })}
        </span>
        <div className={css.topActions}>
          <Button variant="outline" className={css.secondaryAction} disabled={busy === true} onClick={() => { submit(false) }}>
            {busy === true ? t('editor.saving') : t('editor.saveDraft')}
          </Button>
          <Button
            variant="primary"
            className={css.primaryAction}
            disabled={busy === true || !canInstall}
            onClick={() => { submit(true) }}
          >
            {installed === true ? t('editor.saveAndUpdate') : t('editor.installEnable')}
          </Button>
        </div>
      </header>

      <div className={css.body}>
        <div className={css.mainView} hidden={advancedPage} role="region" aria-label={t('editor.mainRegion')}>
          <div className={css.titleBlock}>
            <h2 className={css.title}>{title}</h2>
            <p className={css.subtitle}>{t('editor.subtitle')}</p>
          </div>

          <section className={css.preflight} aria-label={t('preflight.title')}>
            <div className={css.preflightHead}>
              <div className={css.preflightText}>
                <span className={css.preflightTitle}>{t('preflight.title')}</span>
                <span className={css.preflightSummary}>
                  {check.failed === 0
                    ? t('preflight.allPassed')
                    : t('preflight.summary', { total: String(check.checks.length), passed: String(check.passed), failed: String(check.failed) })}
                </span>
              </div>
              {check.failed === 0 ? null : (
                <button type="button" className={css.preflightLink} onClick={revealPending}>
                  {t('preflight.view', { n: String(check.failed) })}
                </button>
              )}
            </div>
            <div className={css.checks}>
              {check.checks.map(candidate => (
                <span key={candidate.key} className={candidate.ok ? css.checkOk : css.checkFail}>
                  <span className={css.checkDot} aria-hidden="true" />
                  {t(candidate.ok ? CHECK_LABELS[candidate.key] : CHECK_FAIL_LABELS[candidate.key])}
                </span>
              ))}
            </div>
          </section>

          <section className={css.card}>
            <header className={css.cardHead}>
              <h3 className={css.cardTitle}>{t('config.identity')}</h3>
              <p className={css.cardHint}>{t('config.identityHint')}</p>
            </header>
            <div className={css.rows}>
              <div className={css.row} id={CHECK_ANCHORS.name}>
                <span className={css.rowLabel}>{t('field.name')} *</span>
                <div className={css.control}>
                  <div className={nameIssue === undefined ? css.nameInput : `${css.nameInput} ${css.nameInputInvalid}`}>
                    <input
                      className={css.textInput}
                      aria-label={t('field.name')}
                      value={spec.name}
                      onChange={(event) => { set((draft) => { draft.name = event.target.value }) }}
                    />
                    {nameIssue === undefined ? <span className={css.badgeOk}>{t('editor.nameAvailable')}</span> : null}
                  </div>
                  <p className={nameIssue === undefined ? css.hint : css.hintError}>
                    {nameIssue === undefined ? t('editor.nameHint') : t(NAME_PROBLEMS[nameIssue])}
                  </p>
                </div>
              </div>

              <div className={css.row}>
                <span className={css.rowLabel}>{t('field.description')}</span>
                <div className={css.control}>
                  <input
                    className={css.textInput}
                    aria-label={t('field.description')}
                    value={spec.description ?? ''}
                    onChange={(event) => {
                      const value = event.target.value
                      set((draft) => { if (value === '') delete draft.description; else draft.description = value })
                    }}
                  />
                  <p className={css.hint}>{t('editor.descriptionHint')}</p>
                  {shownIssueFor('description') === undefined ? null : <p className={css.hintError}>{shownIssueFor('description')}</p>}
                </div>
              </div>

              <div className={css.row} id={CHECK_ANCHORS.mission}>
                <span className={css.rowLabel}>{t('editor.missionLabel')}</span>
                <div className={css.control}>
                  <textarea
                    className={css.textarea}
                    aria-label={t('editor.missionLabel')}
                    rows={3}
                    value={spec.goal.mission}
                    placeholder={t('editor.missionPlaceholder')}
                    onChange={(event) => { set((draft) => { draft.goal.mission = event.target.value }) }}
                  />
                  <p className={css.hint}>{t('editor.missionHint')}</p>
                  {showRequired && (spec.goal.mission.trim() === '' || spec.goal.mission.trim() === MISSION_STUB)
                    ? <p className={css.hintError}>{t('editor.required')}</p>
                    : null}
                  {shownIssueFor('goal.mission') === undefined ? null : <p className={css.hintError}>{shownIssueFor('goal.mission')}</p>}
                </div>
              </div>

              <div className={css.row} id={CHECK_ANCHORS.criteria}>
                <span className={css.rowLabel}>{t('editor.criteriaLabel')}</span>
                <div className={css.control}>
                  <div className={css.criteriaList}>
                    {spec.goal.successCriteria.map((criterion, index) => (
                      <div key={index} className={css.criterionRow}>
                        <span className={css.criterionIndex}>{index + 1}</span>
                        <input
                          className={css.criterionInput}
                          aria-label={`${t('editor.criteriaLabel').replace(' *', '')} ${index + 1}`}
                          value={criterion}
                          onChange={(event) => {
                            const value = event.target.value
                            set((draft) => { draft.goal.successCriteria[index] = value })
                          }}
                        />
                        <span className={judgeableCriterion(criterion) ? css.criterionOk : css.criterionWarn}>
                          {t(judgeableCriterion(criterion) ? 'editor.criteriaJudgeable' : 'editor.criteriaVague')}
                        </span>
                        <button
                          type="button"
                          className={css.criterionRemove}
                          aria-label={t('editor.criteriaRemove', { index: String(index + 1) })}
                          onClick={() => { set((draft) => { draft.goal.successCriteria.splice(index, 1) }) }}
                        >
                          ×
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      className={css.addRow}
                      onClick={() => { set((draft) => { draft.goal.successCriteria.push('') }) }}
                    >
                      +  {t('editor.criteriaAdd')}
                    </button>
                  </div>
                  <p className={css.hint}>{t('editor.criteriaHint')}</p>
                </div>
              </div>
            </div>
          </section>

          <section className={css.card}>
            <header className={css.cardHead}>
              <h3 className={css.cardTitle}>{t('config.capability')}</h3>
              <p className={css.cardHint}>{t('config.capabilityHint')}</p>
            </header>
            <div className={css.rows}>
              <div className={css.row} id={CHECK_ANCHORS.skills}>
                <span className={css.rowLabel}>{t('editor.skillsRequired')}</span>
                <div className={css.control}>
                  <div className={css.chips}>
                    {spec.capability.skills.map((value) => {
                      const available = skillNames === undefined || skillNames.has(value)
                      return (
                        <span key={value} className={available ? css.chip : css.chipInvalid}>
                          <span>{skillLabel(value)}{available ? '' : ` · ${t('editor.skillRetired')}`}</span>
                          <button
                            type="button"
                            className={css.chipRemove}
                            aria-label={`${t('editor.remove')} ${value}`}
                            onClick={() => {
                              set((draft) => {
                                draft.capability.skills = draft.capability.skills.filter(candidate => candidate !== value)
                              })
                            }}
                          >
                            ×
                          </button>
                        </span>
                      )
                    })}
                    <button type="button" className={css.chipAdd} onClick={() => { setPicker('skills') }}>
                      +  {t('editor.skillsAdd')}
                    </button>
                  </div>
                  {unavailableSkills.length === 0 ? null : (
                    <p className={css.hintError}>
                      {unavailableSkills.map((value) => {
                        const replacement = skillReplacement(value)
                        return replacement === undefined
                          ? t('editor.skillRemovedOnly', { name: value })
                          : t('editor.skillRemoved', { name: value, replacement })
                      }).join(' ')}
                    </p>
                  )}
                </div>
              </div>

              <div className={css.row}>
                <span className={css.rowLabel}>{t('field.plugins')}</span>
                <div className={css.control}>
                  <div className={css.chips}>
                    {spec.capability.plugins.map(value => (
                      <span key={value} className={css.chip}>
                        <span>{value}</span>
                        <button
                          type="button"
                          className={css.chipRemove}
                          aria-label={`${t('editor.remove')} ${value}`}
                          onClick={() => {
                            set((draft) => {
                              draft.capability.plugins = draft.capability.plugins.filter(candidate => candidate !== value)
                            })
                          }}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                    <button type="button" className={css.chipAdd} onClick={() => { setPicker('plugins') }}>
                      +  {t('editor.pluginsAdd')}
                    </button>
                  </div>
                </div>
              </div>

              <div className={css.row}>
                <span className={css.rowLabel}>{t('field.mcpServers')}</span>
                <div className={css.control}>
                  <div className={css.chips}>
                    {spec.capability.mcpServers.map(value => (
                      <span key={value} className={css.chip}>
                        <span>{value}</span>
                        <button
                          type="button"
                          className={css.chipRemove}
                          aria-label={`${t('editor.remove')} ${value}`}
                          onClick={() => {
                            set((draft) => {
                              draft.capability.mcpServers = draft.capability.mcpServers.filter(candidate => candidate !== value)
                            })
                          }}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                    <button type="button" className={css.chipAdd} onClick={() => { setPicker('mcp') }}>
                      +  {t('editor.mcpAdd')}
                    </button>
                  </div>
                  <p className={css.hint}>{t('editor.mcpHint2')}</p>
                </div>
              </div>
            </div>
          </section>

          <section className={css.card}>
            <header className={css.cardHead}>
              <h3 className={css.cardTitle}>{t('config.environment')}</h3>
              <p className={css.cardHint}>{t('config.environmentHint')}</p>
            </header>
            <div className={css.rows}>
              <div className={css.row} id={CHECK_ANCHORS.workspace}>
                <span className={css.rowLabel}>{t('editor.workspaceLabel')}</span>
                <div className={css.control}>
                  <div className={spec.capability.workspaceRoots.length === 0 ? `${css.workspaceBox} ${css.workspaceInvalid}` : css.workspaceBox}>
                    <span className={css.dirIcon} aria-hidden="true" />
                    <span className={spec.capability.workspaceRoots.length === 0 ? css.workspaceEmpty : css.workspacePath}>
                      {spec.capability.workspaceRoots[0] ?? t('editor.workspaceNone')}
                      {spec.capability.workspaceRoots.length > 1 ? `  +${String(spec.capability.workspaceRoots.length - 1)}` : ''}
                    </span>
                    <button type="button" className={css.chooseSmall} onClick={() => { setPicker('workspace') }}>
                      {t('editor.workspaceChoose')}
                    </button>
                  </div>
                  <p className={spec.capability.workspaceRoots.length === 0 ? css.hintError : css.hint}>
                    {t('editor.workspaceHint')}
                  </p>
                </div>
              </div>

              <div className={css.row} id={CHECK_ANCHORS.permissions}>
                <span className={css.rowLabel}>{t('field.permissionPreset')}</span>
                <div className={css.control}>
                  <div className={css.permissionGrid} role="radiogroup" aria-label={t('field.permissionPreset')}>
                    {permissionCards.map((card) => {
                      const selected = spec.capability.permissionPreset === card.value
                      return (
                        <button
                          key={card.value}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          className={selected ? `${css.permissionCard} ${css.permissionCardSelected}` : css.permissionCard}
                          onClick={() => { set((draft) => { draft.capability.permissionPreset = card.value }) }}
                        >
                          <span className={css.permissionTitle}>{card.label}</span>
                          {card.description === '' ? null : <span className={css.permissionHint}>{card.description}</span>}
                        </button>
                      )
                    })}
                  </div>
                  <p className={css.hint}>{t('editor.permHint')}</p>
                </div>
              </div>

              <div className={css.row}>
                <span className={css.rowLabel}>{t('field.sandbox')}</span>
                <div className={css.control}>
                  <div className={css.sandboxSeg} role="radiogroup" aria-label={t('field.sandbox')}>
                    {[
                      { value: 'none' as const, label: t('editor.sandboxNoneLabel') },
                      { value: 'workspace' as const, label: t('editor.sandboxWorkspaceLabel') },
                      { value: 'full' as const, label: t('editor.sandboxFullLabel') },
                    ].map((option) => {
                      const selected = spec.capability.sandbox === option.value
                      return (
                        <button
                          key={option.value}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          className={selected ? `${css.sandboxOption} ${css.sandboxOptionSelected}` : css.sandboxOption}
                          onClick={() => { set((draft) => { draft.capability.sandbox = option.value }) }}
                        >
                          {option.label}
                        </button>
                      )
                    })}
                  </div>
                  <p className={css.hint}>{t('editor.sandboxHint')}</p>
                </div>
              </div>

              <div className={css.row}>
                <span className={css.rowLabel}>{t('field.model')}</span>
                <div className={css.control}>
                  <div className={css.modelControl}>
                    <ModelField
                      label={t('field.model')}
                      hideLabel
                      chooseLabel={t('editor.modelChoose')}
                      defaultLabel={models === undefined
                        ? t('editor.modelDefault')
                        : t('editor.modelDefaultNamed', { name: models.defaultLabel })}
                      groups={models?.groups ?? []}
                      value={spec.goal.model}
                      onChange={(next) => {
                        set((draft) => {
                          if (next === undefined) delete draft.goal.model
                          else draft.goal.model = next
                        })
                      }}
                      hint={t('editor.modelHint2')}
                      emptyHint={t('editor.modelEmpty')}
                      {...models?.partial === true ? { partialHint: t('editor.modelPartial') } : {}}
                      issue={modelIssue}
                    />
                  </div>
                </div>
              </div>

              <div className={css.row}>
                <span className={css.rowLabel}>{t('editor.outputLimit')}</span>
                <div className={css.control}>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    className={capProblem === undefined ? css.textInput : `${css.textInput} ${css.inputError}`}
                    aria-label={t('editor.outputLimit')}
                    aria-invalid={capProblem !== undefined}
                    placeholder={t('editor.maxOutputTokensDefault')}
                    value={outputCap}
                    onChange={(event) => {
                      const raw = event.target.value
                      setOutputCap(raw)
                      const parsed = raw.trim() === '' ? undefined : Number(raw)
                      set((draft) => {
                        if (parsed === undefined) delete draft.goal.maxOutputTokens
                        else if (Number.isInteger(parsed) && parsed > 0) draft.goal.maxOutputTokens = parsed
                      })
                    }}
                  />
                  <p className={capProblem === undefined ? css.hint : css.hintError}>
                    {capProblem === undefined
                      ? t('editor.outputLimitHint')
                      : t(capProblem === 'notInteger' ? 'editor.outputLimitInteger' : 'editor.outputLimitPositive')}
                  </p>
                </div>
              </div>
            </div>
          </section>

          <section className={css.advancedCard}>
            <button
              type="button"
              className={css.advancedRow}
              aria-controls={`${scopeId}-advanced`}
              onClick={() => { setAdvancedPage(true) }}
            >
              <span className={css.advancedText}>
                <span className={css.advancedTitle}>{t('config.advanced')}</span>
                <span className={css.advancedHint}>{t('config.advancedHint')}</span>
              </span>
              <span className={css.advancedArrow}>{t('config.advancedOpen')}</span>
            </button>
          </section>
        </div>

        <div className={css.advancedView} hidden={!advancedPage} role="region" aria-label={t('editor.advancedPageTitle')}>
          <div className={css.titleBlock}>
            <button type="button" className={css.backLink} onClick={() => { setAdvancedPage(false) }}>
              {t('editor.backToConfig')}
            </button>
            <h2 className={css.title}>{t('adv.title')}</h2>
            <p className={css.subtitle}>{t('adv.subtitle')}</p>
          </div>
          <div id={`${scopeId}-advanced`} className={css.advancedPanel}>
            <RobotAdvancedSettings
              t={t}
              spec={spec}
              update={set}
              capabilities={capabilities}
              robotNames={robotNames}
              issueFor={shownIssueFor}
            />

            <section className={css.card}>
              <h3>{t('adv.otherTitle')}</h3>
              <p className={css.cardHint}>{t('adv.otherHint')}</p>
            </section>

            <section className={css.card}>
              <h3>{t('config.position')}</h3>
              <div className={css.row}>
                {text('field.owner', spec.position.owner, (value) => { set((draft) => { draft.position.owner = value }) }, 'position.owner')}
                {text('field.reportsTo', spec.position.reportsTo ?? '', (value) => {
                  set((draft) => { if (value === '') delete draft.position.reportsTo; else draft.position.reportsTo = value })
                })}
              </div>
              <div className={css.row}>
                {tags('field.callers', spec.position.callers, (value) => { set((draft) => { draft.position.callers = value }) }, asOptions(robotNames))}
                {tags('field.callees', spec.position.callees, (value) => { set((draft) => { draft.position.callees = value }) }, asOptions(robotNames))}
                {tags('field.escalation', spec.position.escalation, (value) => { set((draft) => { draft.position.escalation = value }) }, asOptions(robotNames))}
              </div>
              <div className={css.row}>
                <ChoiceRow
                  label={t('field.visibility')}
                  value={spec.position.visibility}
                  options={[
                    { value: 'private', label: t('field.private') },
                    { value: 'team', label: t('field.team') },
                    { value: 'organization', label: t('field.organization') },
                  ]}
                  onChange={(value) => { set((draft) => { draft.position.visibility = value }) }}
                />
              </div>
            </section>

            <section className={css.card}>
              <h3>{t('config.goal')}</h3>
              <div className={css.row}>
                {area('field.stopConditions', spec.goal.stopConditions.join('\n'), (value) => {
                  set((draft) => { draft.goal.stopConditions = lines(value) })
                })}
              </div>
              <div className={css.row}>
                <ChoiceRow
                  label={t('field.strategy')}
                  value={typeof spec.goal.strategy === 'string' ? spec.goal.strategy : 'plan'}
                  options={[{ value: 'plan', label: t('field.plan') }, { value: 'loop', label: t('field.loop') }]}
                  onChange={(value) => { set((draft) => { draft.goal.strategy = value }) }}
                />
                <ChoiceRow
                  label={t('field.failurePolicy')}
                  value={spec.goal.failurePolicy}
                  options={[
                    { value: 'retry', label: t('field.retry') },
                    { value: 'pause', label: t('field.pause') },
                    { value: 'fail', label: t('field.fail') },
                    { value: 'escalate', label: t('field.escalate') },
                  ]}
                  onChange={(value) => { set((draft) => { draft.goal.failurePolicy = value }) }}
                />
              </div>
              <div className={css.row}>
                {number('field.maxConcurrentRuns', spec.goal.maxConcurrentRuns, (value) => { set((draft) => { draft.goal.maxConcurrentRuns = value }) })}
              </div>
            </section>

            <section className={css.card}>
              <h3>{t('config.capability')}</h3>
              <div className={css.row}>
                {tags('field.toolsAllow', spec.capability.tools.allow, (value) => { set((draft) => { draft.capability.tools.allow = value }) }, capabilities?.tools ?? [], undefined, 'capability.tools')}
                {tags('field.toolsDeny', spec.capability.tools.deny, (value) => { set((draft) => { draft.capability.tools.deny = value }) }, capabilities?.tools ?? [])}
              </div>
              <div className={css.row}>
                {tags('field.credentials', spec.capability.credentials, (value) => { set((draft) => { draft.capability.credentials = value }) }, [])}
                {tags('field.dataClasses', spec.capability.dataClasses, (value) => {
                  set((draft) => { draft.capability.dataClasses = value as Writable<RobotSpec['capability']['dataClasses']> })
                }, asOptions(DATA_CLASSES))}
                <ChoiceRow
                  label={t('field.network')}
                  value={spec.capability.network}
                  options={[
                    { value: 'none', label: t('field.networkNone') },
                    { value: 'allowlist', label: t('field.networkAllowlist') },
                    { value: 'any', label: t('field.networkAny') },
                  ]}
                  onChange={(value) => { set((draft) => { draft.capability.network = value }) }}
                />
              </div>
            </section>

            <section className={css.card}>
              <h3>{t('config.io')}</h3>
              <div className={css.row}>
                {text('field.inputSchema', spec.io.input.schema, (value) => { set((draft) => { draft.io.input.schema = value }) })}
                {number('field.inputVersion', spec.io.input.version, (value) => { set((draft) => { draft.io.input.version = value }) })}
                {text('field.outputSchema', spec.io.output.schema, (value) => { set((draft) => { draft.io.output.schema = value }) })}
              </div>
              <div className={css.row}>
                <ChoiceRow
                  label={t('field.outputFormat')}
                  value={spec.io.output.format}
                  options={[
                    { value: 'text', label: t('field.formatText') },
                    { value: 'markdown', label: t('field.formatMarkdown') },
                    { value: 'json', label: t('field.formatJson') },
                    { value: 'file', label: t('field.formatFile') },
                  ]}
                  onChange={(value) => { set((draft) => { draft.io.output.format = value }) }}
                />
                <ChoiceRow
                  label={t('field.delivery')}
                  value={spec.io.output.delivery}
                  options={[
                    { value: 'chat', label: t('field.deliveryChat') },
                    { value: 'task', label: t('field.deliveryTask') },
                    { value: 'artifact', label: t('field.deliveryArtifact') },
                    { value: 'webhook', label: t('field.deliveryWebhook') },
                  ]}
                  onChange={(value) => { set((draft) => { draft.io.output.delivery = value }) }}
                />
              </div>
              {area('field.acceptance', spec.io.acceptance.join('\n'), (value) => { set((draft) => { draft.io.acceptance = lines(value) }) })}
            </section>

            <section className={css.card}>
              <h3>{t('config.a2a')}</h3>
              <div className={css.row}>
                {tags('field.intents', spec.a2a.intents, (value) => {
                  set((draft) => { draft.a2a.intents = value as Writable<RobotSpec['a2a']['intents']> })
                }, asOptions(INTENTS), 'editor.intentsHint')}
              </div>
            </section>
          </div>
        </div>

        <p className={css.footerNote}>{t('config.footerNote')}</p>
      </div>

      <ResourcePicker
        t={t}
        open={picker === 'skills'}
        title={t('picker.skillsTitle')}
        description={t('picker.skillsHint')}
        kind="skill"
        options={capabilities?.skills ?? []}
        selected={spec.capability.skills}
        onChange={(next) => { set((draft) => { draft.capability.skills = next }) }}
        onClose={() => { setPicker(undefined) }}
      />
      <ResourcePicker
        t={t}
        open={picker === 'plugins'}
        title={t('picker.pluginsTitle')}
        description={t('picker.pluginsHint')}
        kind="plugin"
        options={capabilities?.plugins ?? []}
        selected={spec.capability.plugins}
        onChange={(next) => { set((draft) => { draft.capability.plugins = next }) }}
        onClose={() => { setPicker(undefined) }}
      />
      <ResourcePicker
        t={t}
        open={picker === 'mcp'}
        title={t('picker.mcpTitle')}
        description={t('picker.mcpHint')}
        kind="server"
        options={capabilities?.mcpServers ?? []}
        selected={spec.capability.mcpServers}
        onChange={(next) => { set((draft) => { draft.capability.mcpServers = next }) }}
        onClose={() => { setPicker(undefined) }}
      />
      <ResourcePicker
        t={t}
        open={picker === 'workspace'}
        title={t('picker.workspaceTitle')}
        description={t('picker.workspaceHint')}
        kind="folder"
        options={capabilities?.workspaceRoots ?? []}
        selected={spec.capability.workspaceRoots}
        onChange={(next) => { set((draft) => { draft.capability.workspaceRoots = next }) }}
        onBrowse={listDirectory === undefined || pickDirectory === undefined ? undefined : () => { setFolderOpen(true) }}
        browseLabel={t('picker.browse')}
        onClose={() => { setPicker(undefined) }}
      />
      {listDirectory === undefined || pickDirectory === undefined
        ? null
        : (
          <FolderPicker
            t={t}
            open={folderOpen}
            title={t('picker.browseTitle')}
            description={t('picker.workspaceHint')}
            initialPath={spec.capability.workspaceRoots[0] ?? defaultWorkspaceRoot}
            listDirectory={listDirectory}
            pickDirectory={pickDirectory}
            onPicked={(path) => {
              set((draft) => {
                // The robot works in the first root; a folder the person just
                // browsed to must become that root, not an invisible tail entry.
                draft.capability.workspaceRoots = [
                  path,
                  ...draft.capability.workspaceRoots.filter(root => root !== path),
                ]
              })
              setFolderOpen(false)
            }}
            onCancel={() => { setFolderOpen(false) }}
          />
        )}

    </div>
  )
}
