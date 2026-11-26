// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@tomato/client-store'
import type { GlobalStandardProps } from '@tomato/client-ui-slots'
import { AccountController } from '../src/client/account-controller.ts'
import { AccountSection } from '../src/client/AccountSection.tsx'
import { AccountLauncher } from '../src/client/AccountLauncher.tsx'
import type { AccountSnapshot } from '../src/client/account-controller.ts'
import { en } from '../src/client/locales.ts'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

/** Build one injected face with a fixed snapshot. */
function injectedOf(snapshot: AccountSnapshot) {
  const store = createSnapshotStore<AccountSnapshot>(snapshot)
  const hooks = { account: store }
  return {
    hooks,
    startSignIn: vi.fn(() => Promise.resolve()),
    signOut: vi.fn(() => Promise.resolve()),
    refresh: vi.fn(() => Promise.resolve()),
    dismissNotice: vi.fn(),
  }
}

function renderSection(snapshot: AccountSnapshot) {
  const face = injectedOf(snapshot)
  const view = render(<AccountSection
    startSignIn={face.startSignIn}
    signOut={face.signOut}
    refresh={face.refresh}
    dismissNotice={face.dismissNotice}
    useAccount={selector => selector(snapshot)}
    t={key => (en as Readonly<Record<string, string>>)[key] ?? key}
  />)
  return { ...face, container: view.container }
}

/** Render the launcher with its owner props and injected face. */
function renderLauncher(snapshot: AccountSnapshot, wide = true) {
  const face = injectedOf(snapshot)
  const openSettings = vi.fn()
  const view = render(<AccountLauncher {...({} as GlobalStandardProps)} {...face}
    wide={wide} settingsOpen={false} openSettings={openSettings} openOnboarding={() => {}}
    useAccount={selector => selector(snapshot)}
    t={key => (en as Readonly<Record<string, string>>)[key] ?? key}
  />)
  return { ...face, openSettings, container: view.container }
}

it('places direct actions beside a display-only signed-in identity', () => {
  const face = renderLauncher({
    status: 'signed-in', user: { id: 'u1', email: 'u@example.com', name: 'User One', avatarUrl: null },
    busy: false, notice: null,
  })
  expect(screen.queryByRole('button', { name: 'Account menu' })).toBeNull()
  fireEvent.click(screen.getByText('User One'))
  expect(screen.queryByRole('menu')).toBeNull()
  expect(screen.queryByRole('tooltip')).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
  expect(face.openSettings).toHaveBeenCalledOnce()
  const signOutButton = screen.getByRole('button', { name: 'Sign out' })
  expect(signOutButton.querySelector('svg')?.getAttribute('data-icon')).toBe('sign-out')
  fireEvent.click(signOutButton)
  expect(face.signOut).toHaveBeenCalledOnce()
})

it('keeps Sign in in the signed-out menu and offers no Sign out action', () => {
  const face = renderLauncher({ status: 'signed-out', user: null, busy: false, notice: null })
  expect(screen.getByRole('button', { name: 'Settings' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Account menu' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Sign in' }))
  expect(face.startSignIn).toHaveBeenCalledOnce()
})

it('exposes the settings shortcut on the direct action and hides both actions on the rail', () => {
  const snapshot: AccountSnapshot = {
    status: 'signed-in', user: { id: 'u1', email: 'u@example.com', name: 'User One', avatarUrl: null },
    busy: false, notice: null,
  }
  const face = injectedOf(snapshot)
  const props = { ...({} as GlobalStandardProps), ...face, wide: true, settingsOpen: false, openSettings: vi.fn(), openOnboarding: () => {},
    useAccount: <S,>(selector: (value: AccountSnapshot) => S): S => selector(snapshot),
    settingsShortcut: { keys: ['⌘', ','], aria: 'Meta+,' },
    t: (key: string) => (en as Readonly<Record<string, string>>)[key] ?? key }
  const view = render(<AccountLauncher {...props} />)
  expect(screen.getByRole('button', { name: 'Settings' }).getAttribute('aria-keyshortcuts')).toBe('Meta+,')
  view.rerender(<AccountLauncher {...props} wide={false} />)
  expect(screen.queryByRole('button', { name: 'Settings' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull()
  expect(screen.queryAllByRole('button')).toHaveLength(0)
})

it('renders the signed-in identity and signs out', async () => {
  const face = renderSection({
    status: 'signed-in', user: { id: 'u1', email: 'u@example.com', name: 'User One', avatarUrl: null },
    busy: false, notice: null,
  })
  expect(screen.getByText('User One')).toBeTruthy()
  expect(screen.getByText('Email: u@example.com')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
  expect(face.signOut).toHaveBeenCalledOnce()
})

it('bounds the settings avatar in its own sized frame and falls back to initials', () => {
  const { container } = renderSection({
    status: 'signed-in',
    user: { id: 'u1', email: 'u@example.com', name: 'User One', avatarUrl: 'https://example.com/a.png' },
    busy: false, notice: null,
  })
  const image = container.querySelector('img')
  expect(image?.getAttribute('width')).toBe('48')
  expect((image?.parentElement as HTMLElement).style.width).toBe('48px')
  fireEvent.error(image as HTMLImageElement)
  expect(container.querySelector('img')).toBeNull()
  expect(screen.getByText('U')).toBeTruthy()
})

it('names an identity without a display name by its email, without repeating it', () => {
  renderSection({
    status: 'signed-in',
    user: { id: 'u1', email: 'u@example.com', name: null, avatarUrl: null },
    busy: false, notice: null,
  })
  expect(screen.getByText('u@example.com')).toBeTruthy()
  expect(screen.queryByText('Email: u@example.com')).toBeNull()
})

it('shows the checking state with sign-in disabled', () => {
  renderSection({ status: 'loading', user: null, busy: false, notice: null })
  expect(screen.getByText('Checking account…')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Sign in' }).hasAttribute('disabled')).toBe(true)
})

it('renders the signed-out call to action', () => {
  const face = renderSection({ status: 'signed-out', user: null, busy: false, notice: null })
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
  expect(face.startSignIn).toHaveBeenCalledOnce()
})

it('renders the unavailable state with retry', () => {
  const face = renderSection({ status: 'unavailable', user: null, busy: false, notice: null })
  expect(screen.getByText('Sign-in service unavailable')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(face.refresh).toHaveBeenCalledWith(false)
})

it('renders a transient notice with dismiss', () => {
  const face = renderSection({ status: 'signed-in', user: null, busy: false, notice: 'remoteUnconfirmed' })
  expect(screen.getByText('Signed out on this device; the server did not confirm revocation.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
  expect(face.dismissNotice).toHaveBeenCalledOnce()
})

it('maps a gateway unavailability response to the unavailable state', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ status: 'unavailable' }), {
    status: 503, headers: { 'content-type': 'application/json' },
  })))
  const controller = new AccountController()
  await controller.refresh(false)
  expect(controller.store.getSnapshot()).toMatchObject({ status: 'unavailable', user: null })
  controller.dispose()
})

it('recovers from unavailable when the retry reaches a working gateway', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'unavailable' }), {
      status: 503, headers: { 'content-type': 'application/json' },
    }))
    .mockResolvedValueOnce(new Response(JSON.stringify({
      status: 'signed-in', user: { id: 'u1', email: 'u@example.com', name: 'User One', avatarUrl: null },
    }), { status: 200, headers: { 'content-type': 'application/json' } }))
  vi.stubGlobal('fetch', fetch)
  const controller = new AccountController()
  await controller.refresh(false)
  expect(controller.store.getSnapshot()).toMatchObject({ status: 'unavailable' })
  // The Retry button and launcher menu send the same non-quiet refresh.
  await controller.refresh(false)
  expect(controller.store.getSnapshot()).toMatchObject({ status: 'signed-in', user: { id: 'u1' } })
  expect(fetch).toHaveBeenCalledTimes(2)
  controller.dispose()
})
