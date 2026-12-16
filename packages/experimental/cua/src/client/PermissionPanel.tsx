/** Native permission status and revocable application consent on the existing plugin page. */
import { useEffect, useState } from 'react'
import { Button, IconSettingsOutlineRegular, Modal, Toast } from '@tomato/client-ui-primitives'
import { assertNever } from '@tomato/util-values'
import type { InjectFace, PropsLocale, PropsRuntime } from '@tomato/client-ui-slots'
import type {} from '@tomato/client-ui-plugin-manager/client'
import type { ConfigForm, ConfigFormSnapshot } from '@tomato/client-ui-settings/client'
import type { CuaApplicationGrant, CuaLiveControlStatus, CuaSystemPermissionState } from '../access-types.ts'
import type { PermissionFace } from './controller.ts'
import type { NS } from './locales.ts'
import css from './PermissionPanel.module.css'

/** Renderer-bound permission observation and localized controls. */
export type PermissionProps = InjectFace<PermissionFace> & PropsLocale<typeof NS>

/** Permission guidance only navigates to the existing bundle details. */
export type PermissionSetupProps = PermissionProps
  & Pick<PropsRuntime<'plugins.bundle.activation'>, 'onDismiss' | 'onOpenDetails'>

/** Persisted CUA Live configuration fields edited from the Computer Use detail page. */
export interface CuaLiveSettingsValues {
  primaryProvider?: string
  primaryModel?: string
  fallbackRoutes?: Array<{ provider: string; model: string }>
  reviewerProvider?: string
  reviewerModel?: string
  privacyBlocklist?: string[]
}

type DefaultPresetProps = PermissionProps & InjectFace<{
  hooks: {
    cuaDefaultPreset: ConfigForm<{ default: string; selectedDefault?: string }>
  }
  setPtcDefault: () => Promise<boolean>
}> & {
  useCuaLiveSettings?: (<R>(selector: (snapshot: ConfigFormSnapshot<CuaLiveSettingsValues>) => R) => R) | undefined
  saveLiveSettings?: ((patch: CuaLiveSettingsValues) => Promise<boolean>) | undefined
  useCuaLiveStatus?: (<R>(selector: (snapshot: CuaLiveControlStatus) => R) => R) | undefined
  toggleLive?: ((sessionId?: string) => Promise<void>) | undefined
}

type PersistentPtcProps = PermissionProps & { setPersistentPtc: () => Promise<boolean> }

/** The detail page owns explicit preset, execution-mode, and CUA Live model settings. */
export type PermissionPanelProps = PermissionProps & DefaultPresetProps & PersistentPtcProps

function DefaultPresetSetting(props: DefaultPresetProps) {
  const preset = props.useCuaDefaultPreset(value => value)
  const changing = props.useCuaPermissions(value => value.changing)
  return <ConfigurationSetting kind="default" status={preset.value !== undefined && preset.status === 'loading' ? 'ready' : preset.status} loading={preset.value === undefined && preset.status === 'loading'} writable={preset.writable} t={props.t} busy={changing} save={props.setPtcDefault}
    configured={(preset.value?.selectedDefault ?? preset.value?.default) === 'ptc'} />
}

function PersistentPtcSetting(props: PersistentPtcProps) {
  const runtime = props.useCuaPermissions(value => value.runtime)
  const changing = props.useCuaPermissions(value => value.changing)
  return <ConfigurationSetting kind="persistent" loading={runtime.value === null && runtime.error === null}
    status={runtime.error !== null ? 'unavailable' : runtime.value !== null ? 'ready' : 'loading'} writable={runtime.value?.writable === true} t={props.t} busy={changing || runtime.busy} save={props.setPersistentPtc}
    configured={runtime.value?.persistent === true} />
}

function ConfigurationSetting({ kind, status, loading, writable, configured, save, t, busy }: PropsLocale<typeof NS> & {
  kind: 'default' | 'persistent'
  busy: boolean
  status: 'loading' | 'ready' | 'unavailable'
  loading: boolean
  writable: boolean
  configured: boolean
  save: () => Promise<boolean>
}) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async (): Promise<void> => {
    setSaving(true)
    setError(null)
    try {
      if (!await save()) setError(t(`${kind}NotSaved`))
    } catch (error) {
      setError(t(`${kind}Failed`, { message: error instanceof Error ? error.message : String(error) }))
    } finally { setSaving(false) }
  }
  return <div className={css.defaultSetting} role="group" aria-label={t(`${kind}Title`)}>
    <div className={css.permission}>
      <div><strong>{t(`${kind}Title`)}</strong><p>{t(`${kind}Body`)}</p></div>
      {loading ? <span className={css.buttonPlaceholder} aria-hidden />
        : <Button size="sm" className={css.permissionAction} data-configured={configured || undefined} variant={configured ? 'outline' : 'primary'} disabled={busy || saving || configured || !writable || status !== 'ready'}
          onClick={() => { void submit() }}>{t(configured ? `${kind}Set` : `${kind}Confirm`)}</Button>}
    </div>
    {!configured && (status === 'unavailable' ? <p className={css.error} role="alert">{t(`${kind}Unavailable`)}</p>
      : status === 'ready' && !writable && <p className={css.error} role="alert">{t(`${kind}ReadOnly`)}</p>)}
    {error !== null && <p className={css.error} role="alert">{error}</p>}
  </div>
}

function Applications({ title, apps, icons, onAction, label, disabled }: {
  title: string
  apps: readonly CuaApplicationGrant[]
  icons: Record<string, string> | null
  disabled: boolean
  label: string
  onAction: PermissionProps['revoke']
}) {
  return <section className={css.group}>
    <h4>{title}</h4>
    <ul className={css.apps}>{apps.map(app => <li key={app.id}>
      <div className={css.application} title={app.executablePath}>
        {app.executablePath !== undefined && icons?.[app.executablePath] !== undefined ? <img src={icons[app.executablePath]} alt="" width={32} height={32} draggable={false} />
          : <span className={css.iconPlaceholder} aria-hidden />}
        <strong>{app.name}</strong>
      </div>
      <Button size="sm" variant="outline" disabled={disabled} onClick={() => { onAction(app.id) }}>{label}</Button>
    </li>)}</ul>
  </section>
}

function PermissionDescription({ application, permission, loading = false, t }: Pick<PermissionProps, 't'> & {
  application: Extract<CuaSystemPermissionState, { platform: 'darwin' }>['launchApplication']
  permission: 'accessibility' | 'screenRecording' | 'microphone'
  loading?: boolean
}) {
  const useKey = permission === 'accessibility' ? 'accessibilityUse' : permission === 'screenRecording' ? 'screenRecordingUse' : 'microphoneUse'
  const permKey = permission === 'accessibility' ? 'accessibilityPermission' : permission === 'screenRecording' ? 'screenRecordingPermission' : 'microphonePermission'
  if (application === undefined && !loading) return <p>{t(useKey)}</p>
  const [before, after] = t(permKey).split('{application}')
  return <p>
    {before}
    <span className={css.applicationBadge}>
      {application === undefined ? <span className={css.appPlaceholder} /> : <>
        {application.icon !== undefined && <img src={application.icon} alt="" width={20} height={20} draggable={false} />}
        <span>{application.name}</span>
      </>}
    </span>
    {after}
  </p>
}

function PermissionAction({ permission, granted, busy, request, openSettings, t }: Pick<PermissionProps, 'request' | 'openSettings' | 't'> & {
  permission: 'accessibility' | 'screenRecording' | 'microphone'
  granted: boolean | null
  busy: boolean
}) {
  if (granted === false) return <Button size="sm" variant="primary" className={css.permissionAction} disabled={busy}
    onClick={() => { request(permission) }}>{t('request')}</Button>
  return <Button size="sm" variant="outline" className={css.permissionAction} disabled={busy}
    title={t('settings')} onClick={() => { openSettings(permission) }}>
    {t(granted === true ? 'granted' : 'unknown')}<IconSettingsOutlineRegular size={14} aria-hidden="true" />
  </Button>
}

function UnknownStatus({ loading, t }: Pick<PermissionProps, 't'> & { loading: boolean }) {
  return (['accessibility', 'screenRecording'] as const).map((permission) => {
    const use = t(permission === 'accessibility' ? 'accessibilityUse' : 'screenRecordingUse')
    return <div className={css.permission} key={permission} role="group" aria-label={use}>
      {loading ? <div className={css.skeletonCopy} aria-hidden="true">
        <strong>{t(permission)}</strong>
        <PermissionDescription application={undefined} permission={permission} loading t={t} />
      </div> : <div><strong>{use}</strong></div>}
      {loading ? <span className={css.buttonPlaceholder} aria-hidden /> : <span>{t('unknown')}</span>}
    </div>
  })
}

function WindowsStatus({ system, uncertain, t }: Pick<PermissionProps, 't'> & {
  system: Extract<CuaSystemPermissionState, { platform: 'windows' }>
  uncertain: boolean
}) {
  const unlocked = system.sessionLocked === false
  return <>
    <div className={css.permission} role="group" aria-label={t('windowsDesktop')}>
      <div><strong>{t('windowsDesktop')}</strong><p>{t('windowsDesktopUse')}</p></div>
      <span>{uncertain || system.sessionLocked === null ? t('unknown') : t(unlocked ? 'available' : 'locked')}</span>
    </div>
    <div className={css.permission} role="group" aria-label={t('windowsCapture')}>
      <div><strong>{t('windowsCapture')}</strong><p>{t('screenRecordingUse')}</p></div>
      <span>{uncertain || system.sessionLocked === null ? t('unknown') : t(unlocked && system.captureAvailable ? 'available' : 'unavailable')}</span>
    </div>
  </>
}

function systemReady(system: CuaSystemPermissionState): boolean {
  switch (system.platform) {
    case 'darwin': return system.accessibility && system.screenRecording
    case 'windows': return system.sessionLocked === false && system.captureAvailable
    /* v8 ignore next -- Native permission responses validate the closed platform union. */
    default: return assertNever(system)
  }
}

function parseFallbackLines(raw: string): Array<{ provider: string; model: string }> {
  const routes: Array<{ provider: string; model: string }> = []
  for (const line of raw.split('\n')) {
    const trimmed = line.trim()
    const slash = trimmed.indexOf('/')
    if (slash <= 0 || slash === trimmed.length - 1) continue
    routes.push({ provider: trimmed.slice(0, slash).trim(), model: trimmed.slice(slash + 1).trim() })
  }
  return routes
}

function formatFallbackLines(routes: readonly { provider: string; model: string }[] | undefined): string {
  return (routes ?? []).map(r => `${r.provider}/${r.model}`).join('\n')
}

function LiveModelsSection({
  t, useCuaLiveSettings, saveLiveSettings, useCuaLiveStatus, toggleLive, busy,
}: Pick<PermissionPanelProps, 't' | 'useCuaLiveSettings' | 'saveLiveSettings' | 'useCuaLiveStatus' | 'toggleLive'> & { busy: boolean }) {
  const form = useCuaLiveSettings ? useCuaLiveSettings(value => value) : undefined
  const liveStatus = useCuaLiveStatus ? useCuaLiveStatus(value => value) : undefined
  const initial = form?.value
  const [primaryProvider, setPrimaryProvider] = useState(initial?.primaryProvider ?? '')
  const [primaryModel, setPrimaryModel] = useState(initial?.primaryModel ?? '')
  const [fallbackText, setFallbackText] = useState(formatFallbackLines(initial?.fallbackRoutes))
  const [reviewerProvider, setReviewerProvider] = useState(initial?.reviewerProvider ?? '')
  const [reviewerModel, setReviewerModel] = useState(initial?.reviewerModel ?? '')
  const [blocklistText, setBlocklistText] = useState((initial?.privacyBlocklist ?? []).join('\n'))
  const [saving, setSaving] = useState(false)
  const [toggling, setToggling] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (initial === undefined) return
    setPrimaryProvider(initial.primaryProvider ?? '')
    setPrimaryModel(initial.primaryModel ?? '')
    setFallbackText(formatFallbackLines(initial.fallbackRoutes))
    setReviewerProvider(initial.reviewerProvider ?? '')
    setReviewerModel(initial.reviewerModel ?? '')
    setBlocklistText((initial.privacyBlocklist ?? []).join('\n'))
  }, [initial])

  if (form === undefined || saveLiveSettings === undefined) return null

  const handleToggleLive = async (): Promise<void> => {
    if (toggleLive === undefined) return
    setToggling(true)
    setError(null)
    try {
      await toggleLive()
    } catch (err) {
      setError(t(liveStatus?.active ? 'liveStopFailed' : 'liveStartFailed', { message: err instanceof Error ? err.message : String(err) }))
    } finally {
      setToggling(false)
    }
  }

  const submit = async (): Promise<void> => {
    setSaving(true)
    setSaved(false)
    setError(null)
    try {
      const ok = await saveLiveSettings({
        primaryProvider: primaryProvider.trim(),
        primaryModel: primaryModel.trim(),
        fallbackRoutes: parseFallbackLines(fallbackText),
        reviewerProvider: reviewerProvider.trim(),
        reviewerModel: reviewerModel.trim(),
        privacyBlocklist: blocklistText.split('\n').map((s: string) => s.trim()).filter(Boolean),
      })
      if (ok) setSaved(true)
      else setError(t('liveSaveFailed', { message: t('liveUnavailable') }))
    } catch (err) {
      setError(t('liveSaveFailed', { message: err instanceof Error ? err.message : String(err) }))
    } finally {
      setSaving(false)
    }
  }

  return <section className={css.panel} aria-label={t('liveTitle')}>
    <h3>{t('liveTitle')}</h3>
    <div className={css.card}>
      <div className={css.liveForm}>
        <div className={css.liveField}>
          <strong>{t('livePrimary')}</strong>
          <p>{t('livePrimaryHint')}</p>
          <div className={css.livePair}>
            <input className={css.liveInput} aria-label={`${t('livePrimary')} ${t('liveProviderPlaceholder')}`}
              placeholder={t('liveProviderPlaceholder')}
              value={primaryProvider} onChange={(e) => { setPrimaryProvider(e.target.value) }}
              disabled={busy || saving || !form.writable} />
            <input className={css.liveInput} aria-label={`${t('livePrimary')} ${t('liveModelPlaceholder')}`}
              placeholder={t('liveModelPlaceholder')}
              value={primaryModel} onChange={(e) => { setPrimaryModel(e.target.value) }}
              disabled={busy || saving || !form.writable} />
          </div>
        </div>
        <div className={css.liveField}>
          <strong>{t('liveFallback')}</strong>
          <p>{t('liveFallbackHint')}</p>
          <textarea className={css.liveTextarea} aria-label={t('liveFallback')} value={fallbackText}
            onChange={(e) => { setFallbackText(e.target.value) }} disabled={busy || saving || !form.writable} />
        </div>
        <div className={css.liveField}>
          <strong>{t('liveReviewer')}</strong>
          <p>{t('liveReviewerHint')}</p>
          <div className={css.livePair}>
            <input className={css.liveInput} aria-label={`${t('liveReviewer')} ${t('liveProviderPlaceholder')}`}
              placeholder={t('liveProviderPlaceholder')}
              value={reviewerProvider} onChange={(e) => { setReviewerProvider(e.target.value) }}
              disabled={busy || saving || !form.writable} />
            <input className={css.liveInput} aria-label={`${t('liveReviewer')} ${t('liveModelPlaceholder')}`}
              placeholder={t('liveModelPlaceholder')}
              value={reviewerModel} onChange={(e) => { setReviewerModel(e.target.value) }}
              disabled={busy || saving || !form.writable} />
          </div>
        </div>
        <div className={css.liveField}>
          <strong>{t('liveBlocklist')}</strong>
          <p>{t('liveBlocklistHint')}</p>
          <textarea className={css.liveTextarea} aria-label={t('liveBlocklist')} value={blocklistText}
            onChange={(e) => { setBlocklistText(e.target.value) }} disabled={busy || saving || !form.writable} />
        </div>
        <div className={css.liveActions}>
          <Button size="sm" variant="primary" disabled={busy || saving || !form.writable || form.status !== 'ready'}
            onClick={() => { void submit() }}>{t('liveSave')}</Button>
          {toggleLive !== undefined && liveStatus?.supported === true && <Button size="sm"
            variant={liveStatus.active ? 'primary' : 'outline'} disabled={busy || toggling}
            onClick={() => { void handleToggleLive() }}>{t(liveStatus.active ? 'liveStop' : 'liveStart')}</Button>}
          {saved && <span className={css.liveSaved}>{t('liveSaved')}</span>}
          {error !== null && <span className={css.error} role="alert">{error}</span>}
        </div>
      </div>
    </div>
  </section>
}

/** @param props Host observation and explicit user actions. @returns Permission controls without automatic system prompts. */
export function PermissionPanel(props: PermissionPanelProps) {
  const { t, refresh } = props
  const state = props.useCuaPermissions(value => value)
  const observed = state.system.value
  const apps = state.applications.value
  const transitioning = state.changing
  const busy = transitioning || state.system.busy
  const appsBusy = transitioning || state.applications.busy
  const loading = observed === null && state.system.error === null
  const mac = observed?.platform === 'darwin' ? observed : null
  const application = state.system.error !== null ? undefined : mac?.launchApplication
  useEffect(() => {
    refresh()
    window.addEventListener('focus', refresh)
    return () => { window.removeEventListener('focus', refresh) }
  }, [refresh])
  return <div className={css.panels} data-cua-settings aria-busy={transitioning || state.busy || loading}>
    <section className={css.panel} aria-label={t('title')}>
      <h3>{t('title')}</h3>
      <div className={css.card}>
        <DefaultPresetSetting {...props} />
        <PersistentPtcSetting {...props} />
        {state.system.error !== null && <div className={css.notice} role="alert">
          <span className={css.error}>{t('queryFailed', { message: state.system.error })}</span>
          <Button size="sm" variant="outline" disabled={busy} onClick={refresh}>{t('retry')}</Button>
        </div>}
        {observed === null ? <UnknownStatus loading={loading} t={t} />
          : observed.platform === 'windows' ? <WindowsStatus system={observed} uncertain={state.system.error !== null} t={t} />
            : (mac?.microphone !== undefined
              ? (['accessibility', 'screenRecording', 'microphone'] as const)
              : (['accessibility', 'screenRecording'] as const)).map(permission => <div className={css.permission} key={permission}
              role="group" aria-label={t(permission)}>
              <div>
                <strong>{t(permission)}</strong>
                <PermissionDescription application={application} permission={permission} t={t} />
              </div>
              <PermissionAction permission={permission}
                granted={mac === null || state.system.error !== null ? null : (mac[permission] ?? null)}
                busy={busy} request={props.request} openSettings={props.openSettings} t={t} />
            </div>)}
      </div>
      <p className={observed === null ? css.pendingHint : undefined} aria-hidden={observed === null || undefined}>{observed?.platform === 'windows'
        ? <>{t('windowsInstructions')} {t(observed.elevated ? 'elevated' : 'standardPrivileges')}</>
        : t('permissionHint')}</p>
    </section>
    {observed?.platform !== 'windows' && <LiveModelsSection t={t} useCuaLiveSettings={props.useCuaLiveSettings}
      saveLiveSettings={props.saveLiveSettings} useCuaLiveStatus={props.useCuaLiveStatus}
      toggleLive={props.toggleLive} busy={busy} />}
    <section className={css.panel} aria-label={t('applicationsTitle')}>
      <h3>{t('applicationsTitle')}</h3>
      <div className={css.card}>
        {(['applications', 'icons'] as const).map(key => state[key].error !== null && <div className={css.notice} role="alert" key={key}>
          <span className={css.error}>{t(key === 'applications' ? 'applicationsFailed' : 'iconsFailed', { message: state[key].error })}</span>
          <Button size="sm" variant="outline" disabled={transitioning || state[key].busy} onClick={refresh}>{t('retry')}</Button>
        </div>)}
        {apps === null ? <p className={css.emptyState}><span className={css.appsPlaceholder} aria-hidden>{t('noApps')}</span></p> : <>
          {apps.allowedApps.length === 0 && apps.blockedApps.length === 0 && <p className={css.emptyState}>{t('noApps')}</p>}
          {apps.allowedApps.length > 0 && <Applications title={t('allowedApps')} apps={apps.allowedApps} icons={state.icons.value}
            onAction={props.revoke} label={t('revoke')} disabled={appsBusy || !apps.persistentAvailable} />}
          {apps.blockedApps.length > 0 && <Applications title={t('blockedApps')} apps={apps.blockedApps} icons={state.icons.value}
            onAction={props.retryApproval} label={t('retryApproval')} disabled={appsBusy} />}
        </>}
      </div>
    </section>
  </div>
}

/**
 * @param props Permission observation and activation navigation callbacks.
 * @returns Setup guidance when system permissions need attention.
 */
export function PermissionSetup({ t, refresh, useCuaPermissions, onDismiss, onOpenDetails }: PermissionSetupProps) {
  const state = useCuaPermissions(value => value.system)
  useEffect(() => { refresh() }, [refresh])
  const ready = state.value !== null && state.error === null
    && systemReady(state.value)
  useEffect(() => { if (ready && !state.busy) onDismiss() }, [ready, state.busy, onDismiss])
  return <Modal open={!ready && (state.value !== null || (!state.busy && state.error !== null))}
    title={t(state.value?.platform === 'windows' ? 'windowsSetupTitle' : 'setupTitle')} closeLabel={t('close')} onClose={onDismiss}
    footer={<>
      <Button variant="ghost" onClick={onDismiss}>{t('later')}</Button>
      <Button variant="primary" data-modal-autofocus onClick={onOpenDetails}>{t('openSetup')}</Button>
    </>}>
    <p>{t(state.error !== null ? 'setupQueryFailed' : state.value?.platform !== 'windows' ? 'setupBody'
      : state.value.sessionLocked === null ? 'windowsSessionUnknown'
        : state.value.sessionLocked ? 'windowsSetupBody' : 'windowsCaptureUnavailable')}</p>
  </Modal>
}

/** @param props Shared operation outcome, independent of page lifetime. @returns The existing global toast presentation. */
export function PermissionToast(props: PermissionProps) {
  const toast = props.useCuaPermissions(value => value.toast)
  if (!toast) return null
  return <Toast key={toast.id} text={toast.kind === 'failed' ? props.t('failed', { message: toast.message }) : props.t(toast.kind)}
    {...toast.kind === 'revoked' ? { tone: 'success' as const } : {}} onDone={props.dismissToast} />
}
