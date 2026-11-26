/** Sidebar account launcher: status, sign-in, sign-out, and settings entry. */

import { useState } from 'react'
import type { SnapshotStore } from '@tomato/client-store'
import {
  IconRefreshOutlineMedium, IconSettingsOutlineMedium, IconUserOutlineMedium, Menu, Toast,
} from '@tomato/client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@tomato/client-ui-slots'
import { AccountAvatar } from './AccountAvatar.tsx'
import type { AccountSnapshot } from './account-controller.ts'
import css from './Account.module.css'

/** Commands and state injected into the launcher and settings page. */
export interface AccountInjected {
  hooks: {
    /** Account snapshot bound by the renderer as `useAccount`. */
    account: SnapshotStore<AccountSnapshot>
  }
  /** Open the Web popup or the Desktop welcome entry. */
  startSignIn(): Promise<void>
  /** Revoke and clear the current session. */
  signOut(): Promise<void>
  /** @param quiet - keep the current status while reading. */
  refresh(quiet: boolean): Promise<void>
  /** Clear a transient notice. */
  dismissNotice(): void
}

/** Props the settings shell binds for the launcher. */
export type AccountLauncherProps =
  PropsRuntime<'settings.launcher'>
  & PropsLocale<'settings.account'>
  & InjectFace<AccountInjected>

/** @returns a sign-out glyph with an open door and a rightward arrow. */
function SignOutIcon() {
  return (
    <svg data-icon="sign-out" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M6.5 2.5h-3a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h3M10 5l3 3-3 3M13 8H6"
        stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/**
 * Render the sidebar account entry: a display-only signed-in identity plus
 * direct Settings and Sign out icon actions on its right in the wide sidebar.
 * @param props - sidebar geometry, settings navigation, locale copy, and account operations.
 * @returns the launcher.
 */
export function AccountLauncher(props: AccountLauncherProps) {
  const { t, wide, settingsShortcut, openSettings, startSignIn, signOut, refresh, dismissNotice } = props
  const state = props.useAccount(snapshot => snapshot)
  const [open, setOpen] = useState(false)
  const signedIn = state.status === 'signed-in' && state.user !== null
  const label = state.user !== null
    ? state.user.name ?? state.user.email
    : state.status === 'unavailable' ? t('unavailable') : t('signedOut')
  const notice = state.notice === null ? undefined : t(state.notice)
  return (
    <div className={css.launcher}>
      {notice !== undefined && <Toast key={notice} text={notice} holdMs={6000} onDone={dismissNotice} />}
      <div className={css.launcherRow} data-collapsed={!wide}>
        {signedIn ? (
          <div className={css.trigger} data-collapsed={!wide} data-static="true">
            <span className={css.triggerIcon} aria-hidden>
              <AccountAvatar user={state.user} />
            </span>
            {wide && <span className={css.label}>{label}</span>}
          </div>
        ) : (
          <Menu
            open={open}
            side="top"
            portal
            autoFocus
            className={css.anchor}
            anchor={(
              <button type="button" className={css.trigger} data-collapsed={!wide}
                data-status={state.status} aria-label={t('menu')} aria-haspopup="menu"
                aria-expanded={open} aria-busy={state.busy}
                onClick={() => { setOpen(value => !value) }}>
                {/* The labels fill the trigger's label box, so assistive technology keeps the button's own name. */}
                <span className={css.triggerIcon} aria-hidden>
                  {state.status === 'unavailable'
                    ? <IconRefreshOutlineMedium size={16} />
                    : <IconUserOutlineMedium size={16} />}
                </span>
                {wide && <span className={css.label}>{label}</span>}
              </button>
            )}
            items={[
              state.status === 'unavailable'
                ? { id: 'retry', label: t('retry'), icon: <IconRefreshOutlineMedium size={16} />, disabled: state.busy }
                : { id: 'signin', label: t('signIn'), icon: <IconUserOutlineMedium size={16} />, disabled: state.busy },
            ]}
            onClose={() => { setOpen(false) }}
            onSelect={(id) => {
              setOpen(false)
              if (id === 'signin') {
                void startSignIn()
              } else if (id === 'retry') {
                void refresh(false)
              }
            }}
          />
        )}
        {wide && (
          <button type="button" className={css.action} aria-label={t('settings')}
            aria-keyshortcuts={settingsShortcut?.aria}
            onClick={() => { setOpen(false); openSettings() }}>
            <IconSettingsOutlineMedium size={16} />
          </button>
        )}
        {wide && signedIn && (
          <button type="button" className={css.action} aria-label={t('signOut')}
            disabled={state.busy} onClick={() => { setOpen(false); void signOut() }}>
            <SignOutIcon />
          </button>
        )}
      </div>
    </div>
  )
}
