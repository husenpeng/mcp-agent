/** The Tomato Rbot specification editor: basic fields first, advanced blocks behind one tab. */
import type { ReactNode } from 'react'
import { useEffect, useId, useState } from 'react'
import type { DirectoryListing } from '@tomato/api-remotes/client'
import { type RobotCapabilityCatalog, type RobotSpec, type RobotSpecIssue } from '@tomato/api-robot-controller/client'
import { emptyRobotSpec, MISSION_STUB, NAME_STUB } from './spec.ts'
import { Button, Checkbox, Input, SegmentedTabs } from '@tomato/client-ui-primitives'
import type { PropsLocale } from '@tomato/client-ui-slots'
import { FolderPicker } from './FolderPicker.tsx'
import { ResourcePicker } from './ResourcePicker.tsx'
import { ChoiceRow, TagField, type Choice, type TagOption } from './SpecFields.tsx'
import { ModelField } from './ModelField.tsx'
import type { RobotModelCatalog } from './model-catalog.ts'
import { NS, type RobotKey } from './locales.ts'
import css from './RobotConfigEditor.module.css'

/** One nested value made writable for draft editing. */
type Writable<T> = T extends (infer U)[]
  ? Writable<U>[]
  : T extends object
    ? { -readonly [K in keyof T]: Writable<T[K]> }
    : T

type Trigger = RobotSpec['goal']['triggers'][number]
type Peer = RobotSpec['a2a']['peers'][number]

/** Data classes the specification schema accepts. */
const DATA_CLASSES = ['public', 'internal', 'confidential'] as const
/** A2A intents the specification schema accepts. */
const INTENTS = ['request', 'delegate', 'event'] as const

/** Specification scopes the editor presents: the simple form first, every block behind one tab. */
type ConfigScope = 'basic' | 'advanced'

/** Project bare values onto options that carry their own label. */
const asOptions = (values: readonly string[]): TagOption[] => values.map(value => ({ value, label: value }))

/** Issue paths the basic panel renders; any other path needs the advanced panel. */
const BASIC_ISSUE_PATHS: ReadonlySet<string> = new Set(['name', 'description', 'goal.mission', 'goal.successCriteria'])

const lines = (text: string): string[] => text.split('\n').map(item => item.trim()).filter(item => item !== '')

/** Props of the specification editor. */
export interface RobotConfigEditorProps extends PropsLocale<typeof NS> {
  /** Specification to edit; omitted starts a new robot. */
  readonly initial?: RobotSpec | undefined
  /** Whether a save is in flight. */
  readonly busy?: boolean | undefined
  /** Provider field issues from the last rejected save. */
  readonly issues?: readonly RobotSpecIssue[] | undefined
  /** Save the edited specification. */
  readonly onSubmit: (spec: RobotSpec) => void
  /** Close the editor without saving. */
  readonly onCancel: () => void
  /** Permission presets this deployment offers. */
  readonly presetOptions?: readonly Choice<string>[]
  /** Existing robot names offered for caller, callee, escalation, and peer fields. */
  readonly robotNames?: readonly string[]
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

/** Render the six-block specification form. */
export function RobotConfigEditor({
  initial, busy, issues, onSubmit, onCancel, presetOptions = [], robotNames = [], capabilities, models, defaultWorkspaceRoot,
  listDirectory, pickDirectory, t,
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
  const [scope, setScope] = useState<ConfigScope>('basic')
  const [showRequired, setShowRequired] = useState(false)
  const [picker, setPicker] = useState<'skills' | 'plugins' | 'mcp' | 'workspace'>()
  const [folderOpen, setFolderOpen] = useState(false)
  const scopeId = useId()
  // A rejected advanced field must be visible; keep the basic form selected while every issue fits it.
  useEffect(() => {
    if (issues !== undefined && issues.some(issue => !BASIC_ISSUE_PATHS.has(issue.path))) setScope('advanced')
  }, [issues])
  const set = (mutate: (draft: Writable<RobotSpec>) => void): void => {
    const next = structuredClone(spec)
    mutate(next)
    setSpec(next)
  }
  const missing: readonly RobotSpecIssue[] = [
    ...spec.name.trim() === '' || spec.name.trim() === NAME_STUB
      ? [{ path: 'name', message: t('editor.required') }]
      : [],
    ...spec.goal.mission.trim() === '' || spec.goal.mission.trim() === MISSION_STUB
      ? [{ path: 'goal.mission', message: t('editor.required') }]
      : [],
  ]
  const shownIssues: readonly RobotSpecIssue[] = showRequired ? [...missing, ...issues ?? []] : issues ?? []
  const shownIssueFor = (path: string): string | undefined =>
    shownIssues.find(issue => issue.path === path)?.message
  // The provider reports nested field paths (`goal.model.provider`), while the
  // model field is one control; show the first problem it names.
  const modelIssue = shownIssues.find(issue => issue.path === 'goal.model' || issue.path.startsWith('goal.model.'))?.message
  const heading = initial === undefined ? t('editor.create') : t('editor.edit')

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
  const presetChoices: Choice<string>[] = [...new Map(
    [...presetOptions, { value: spec.capability.permissionPreset, label: spec.capability.permissionPreset }]
      .filter(option => option.value !== '')
      .map(option => [option.value, option] as const),
  ).values()]

  const updateTrigger = (index: number, next: Trigger): void => {
    set((draft) => { draft.goal.triggers[index] = next })
  }
  const updatePeer = (index: number, next: Partial<Peer>): void => {
    set((draft) => {
      const current = draft.a2a.peers[index]
      if (current === undefined) return
      Object.assign(current, next)
    })
  }

  const submit = (): void => {
    if (missing.length > 0) {
      setShowRequired(true)
      return
    }
    const next = structuredClone(spec)
    // Empty peer rows are unfinished entries, not records the provider may reject.
    next.a2a.peers = next.a2a.peers.filter(peer => peer.peer.trim() !== '')
    if (next.description !== undefined && next.description.trim() === '') delete next.description
    onSubmit(next)
  }

  return (
    <div className={css.editor}>
      <header className={css.header}>
        <h2>{heading}</h2>
        <p>{t('editor.subtitle')}</p>
        <span className={css.notice}>{t('editor.storedOnly')}</span>
      </header>

      <SegmentedTabs<ConfigScope>
        className={css.scopeTabs}
        size="sm"
        label={t('editor.scopeTabs')}
        value={scope}
        onChange={setScope}
        items={[
          { value: 'basic', label: t('editor.basicTab'), id: `${scopeId}-basic-tab`, panelId: `${scopeId}-basic-panel` },
          { value: 'advanced', label: t('editor.advancedTab'), id: `${scopeId}-advanced-tab`, panelId: `${scopeId}-advanced-panel` },
        ]}
      />

      <div
        id={`${scopeId}-basic-panel`}
        role="tabpanel"
        aria-labelledby={`${scopeId}-basic-tab`}
        className={css.panel}
        hidden={scope !== 'basic'}
        tabIndex={0}
      >
        <section className={css.card}>
          <h3>{t('config.basicInfo')}</h3>
          <div className={css.row}>
            {text('field.name', spec.name, (value) => { set((draft) => { draft.name = value }) }, 'name')}
            {text('field.description', spec.description ?? '', (value) => {
              set((draft) => { if (value === '') delete draft.description; else draft.description = value })
            }, 'description')}
          </div>
          {area('field.mission', spec.goal.mission, (value) => { set((draft) => { draft.goal.mission = value }) }, 'goal.mission', t('editor.missionPlaceholder'))}
          {area('field.successCriteria', spec.goal.successCriteria.join('\n'), (value) => {
            set((draft) => { draft.goal.successCriteria = lines(value) })
          })}
          <span className={css.notice}>{t('editor.basicDefaults')}</span>
        </section>
      </div>

      <div
        id={`${scopeId}-advanced-panel`}
        role="tabpanel"
        aria-labelledby={`${scopeId}-advanced-tab`}
        className={css.panel}
        hidden={scope !== 'advanced'}
        tabIndex={0}
      >
        <span className={css.notice}>{t('editor.advancedDefaults')}</span>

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
            <ModelField
              label={t('field.model')}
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
              hint={t('editor.modelHint')}
              emptyHint={t('editor.modelEmpty')}
              {...models?.partial === true ? { partialHint: t('editor.modelPartial') } : {}}
              issue={modelIssue}
            />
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
            {number('field.tokens', spec.goal.budget.tokens, (value) => { set((draft) => { draft.goal.budget.tokens = value }) })}
            {number('field.millis', spec.goal.budget.millis, (value) => { set((draft) => { draft.goal.budget.millis = value }) })}
            {number('field.cost', spec.goal.budget.cost, (value) => { set((draft) => { draft.goal.budget.cost = value }) })}
            {number('field.toolCalls', spec.goal.budget.toolCalls, (value) => { set((draft) => { draft.goal.budget.toolCalls = value }) })}
            {number('field.maxConcurrentRuns', spec.goal.maxConcurrentRuns, (value) => { set((draft) => { draft.goal.maxConcurrentRuns = value }) })}
          </div>
          <div className={css.triggerList}>
            {spec.goal.triggers.map((trigger, index) => (
              <div key={index} className={css.triggerRow}>
                <ChoiceRow
                  label={t('editor.triggerKind')}
                  value={trigger.kind}
                  options={[
                    { value: 'manual', label: t('editor.manual') },
                    { value: 'cron', label: t('editor.cron') },
                    { value: 'event', label: t('editor.event') },
                  ]}
                  onChange={(kind) => {
                    updateTrigger(index, kind === 'manual'
                      ? { kind: 'manual' }
                      : kind === 'cron' ? { kind: 'cron', expression: '0 9 * * *', timeZone: 'UTC' } : { kind: 'event', topic: '' })
                  }}
                />
                {trigger.kind === 'cron' ? (
                  <>
                    {text('editor.expression', trigger.expression, (value) => { updateTrigger(index, { ...trigger, expression: value }) })}
                    {text('editor.timeZone', trigger.timeZone, (value) => { updateTrigger(index, { ...trigger, timeZone: value }) })}
                  </>
                ) : null}
                {trigger.kind === 'event'
                  ? text('editor.topic', trigger.topic, (value) => { updateTrigger(index, { ...trigger, topic: value }) })
                  : null}
                <Button
                  size="sm"
                  variant="outline"
                  className={css.iconButton}
                  aria-label={`${t('editor.remove')} ${String(index + 1)}`}
                  onClick={() => { set((draft) => { draft.goal.triggers.splice(index, 1) }) }}
                >×</Button>
              </div>
            ))}
            <Button
              size="sm"
              variant="outline"
              className={css.addButton}
              onClick={() => { set((draft) => { draft.goal.triggers.push({ kind: 'manual' }) }) }}
            >{t('editor.addTrigger')}</Button>
            {shownIssueFor('goal.triggers') === undefined ? null : <em className={css.issue}>{shownIssueFor('goal.triggers')}</em>}
          </div>
        </section>

        <section className={css.card}>
          <h3>{t('config.capability')}</h3>
          <div className={css.row}>
            {tags('field.toolsAllow', spec.capability.tools.allow, (value) => { set((draft) => { draft.capability.tools.allow = value }) }, capabilities?.tools ?? [], undefined, 'capability.tools')}
            {tags('field.toolsDeny', spec.capability.tools.deny, (value) => { set((draft) => { draft.capability.tools.deny = value }) }, capabilities?.tools ?? [])}
          </div>
          <div className={css.row}>
            {tags(
              'field.plugins',
              spec.capability.plugins,
              (value) => { set((draft) => { draft.capability.plugins = value }) },
              capabilities?.plugins ?? [],
              'editor.pluginsHint',
              undefined,
              () => { setPicker('plugins') },
            )}
            {tags(
              'field.skills',
              spec.capability.skills,
              (value) => { set((draft) => { draft.capability.skills = value }) },
              capabilities?.skills ?? [],
              'editor.skillsHint',
              undefined,
              () => { setPicker('skills') },
            )}
            {tags(
              'field.mcpServers',
              spec.capability.mcpServers,
              (value) => { set((draft) => { draft.capability.mcpServers = value }) },
              capabilities?.mcpServers ?? [],
              'editor.mcpHint',
              undefined,
              () => { setPicker('mcp') },
            )}
          </div>
          <div className={css.row}>
            {tags(
              'field.workspaceRoots',
              spec.capability.workspaceRoots,
              (value) => { set((draft) => { draft.capability.workspaceRoots = value }) },
              capabilities?.workspaceRoots ?? [],
              undefined,
              undefined,
              () => { setPicker('workspace') },
            )}
            {tags('field.credentials', spec.capability.credentials, (value) => { set((draft) => { draft.capability.credentials = value }) }, [])}
          </div>
          <div className={css.row}>
            {tags('field.dataClasses', spec.capability.dataClasses, (value) => {
              set((draft) => { draft.capability.dataClasses = value as Writable<RobotSpec['capability']['dataClasses']> })
            }, asOptions(DATA_CLASSES))}
            {presetChoices.length === 0
              ? text('field.permissionPreset', spec.capability.permissionPreset, (value) => { set((draft) => { draft.capability.permissionPreset = value }) })
              : (
                <ChoiceRow
                  label={t('field.permissionPreset')}
                  value={spec.capability.permissionPreset}
                  options={presetChoices}
                  onChange={(value) => { set((draft) => { draft.capability.permissionPreset = value }) }}
                  hint={t('editor.permissionsHint')}
                />
              )}
          </div>
          <div className={css.row}>
            <ChoiceRow
              label={t('field.sandbox')}
              value={spec.capability.sandbox}
              options={[
                { value: 'none', label: t('field.sandboxNone') },
                { value: 'workspace', label: t('field.sandboxWorkspace') },
                { value: 'full', label: t('field.sandboxFull') },
              ]}
              onChange={(value) => { set((draft) => { draft.capability.sandbox = value }) }}
            />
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
          <h3>{t('config.memory')}</h3>
          <div className={css.row}>
            {tags(
              'field.memoryRead',
              spec.memory.read,
              (value) => { set((draft) => { draft.memory.read = value }) },
              [],
              capabilities?.memoryAvailable === false ? 'editor.memoryUnavailable' : 'editor.memoryHint',
            )}
            {tags('field.memoryWrite', spec.memory.write, (value) => { set((draft) => { draft.memory.write = value }) }, [])}
          </div>
          <div className={css.row}>
            {number('field.retentionDays', spec.memory.retentionDays ?? 0, (value) => {
              set((draft) => { if (value > 0) draft.memory.retentionDays = value; else delete draft.memory.retentionDays })
            })}
            <ChoiceRow
              label={t('field.recall')}
              value={spec.memory.recall}
              options={[
                { value: 'none', label: t('field.recallNone') },
                { value: 'keyword', label: t('field.recallKeyword') },
                { value: 'hybrid', label: t('field.recallHybrid') },
              ]}
              onChange={(value) => { set((draft) => { draft.memory.recall = value }) }}
            />
          </div>
        </section>

        <section className={css.card}>
          <h3>{t('config.a2a')}</h3>
          <div className={css.row}>
            {tags('field.intents', spec.a2a.intents, (value) => {
              set((draft) => { draft.a2a.intents = value as Writable<RobotSpec['a2a']['intents']> })
            }, asOptions(INTENTS), 'editor.intentsHint')}
          </div>
          <div className={css.peerList}>
            {spec.a2a.peers.map((peer, index) => (
              <div key={index} className={css.peerRow}>
                <Input
                  className={css.peerInput}
                  aria-label={t('editor.peerName')}
                  placeholder={t('editor.peerName')}
                  list="robot-peer-names"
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
                  className={css.iconButton}
                  aria-label={`${t('editor.remove')} ${peer.peer === '' ? t('editor.peerName') : peer.peer}`}
                  onClick={() => { set((draft) => { draft.a2a.peers.splice(index, 1) }) }}
                >×</Button>
              </div>
            ))}
            <datalist id="robot-peer-names">
              {robotNames.map(name => <option key={name} value={name} />)}
            </datalist>
            <Button size="sm" variant="outline" className={css.addButton} onClick={() => {
              set((draft) => {
                draft.a2a.peers.push({
                  peer: '',
                  budget: { tokens: 10_000, millis: 60_000, cost: 0, toolCalls: 10 },
                  requiresApproval: false,
                })
              })
            }}>{t('editor.addPeer')}</Button>
          </div>
        </section>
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
                if (!draft.capability.workspaceRoots.includes(path)) draft.capability.workspaceRoots.push(path)
              })
              setFolderOpen(false)
            }}
            onCancel={() => { setFolderOpen(false) }}
          />
        )}

      <footer className={css.actions}>
        <Button variant="outline" onClick={onCancel}>{t('roster.cancel')}</Button>
        <Button variant="primary" disabled={busy === true} onClick={submit}>{t('roster.publish')}</Button>
      </footer>
    </div>
  )
}
