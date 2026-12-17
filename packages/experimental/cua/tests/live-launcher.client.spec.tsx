// @vitest-environment jsdom
/** CUA Live composer control reports toggle failures through the shared notice toast. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { bindSnapshotSelector, makeTranslate } from '@tomato/client-test-runtime'
import { createSnapshotStore } from '@tomato/client-store'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CuaLiveControlStatus } from '../src/access-types.ts'
import {
  CuaLiveComposerButton,
  CuaLiveNoticeToast,
  type CuaLiveComposerButtonProps,
  type CuaLiveNotice,
  type CuaLiveNoticeToastProps,
} from '../src/client/LiveLauncher.tsx'
import { en, zh } from '../src/client/locales.ts'

afterEach(() => { cleanup(); vi.useRealTimers() })

const idle: CuaLiveControlStatus = {
  supported: true, active: false, degraded: false, preempted: false, muted: false, cursorSpeed: 1,
}

function fixture() {
  const status = createSnapshotStore<CuaLiveControlStatus>(idle)
  const toggleLive = vi.fn<(sessionId?: string) => Promise<void>>(async () => {})
  const refreshLive = vi.fn<() => void>()
  const reportLiveError = vi.fn<(error: unknown, active?: boolean) => void>()
  const props = {
    sessionId: 'session-1',
    useCuaLiveStatus: bindSnapshotSelector(status),
    t: makeTranslate(en),
    toggleLive,
    refreshLive,
    reportLiveError,
  } as CuaLiveComposerButtonProps
  return { status, props, toggleLive, refreshLive, reportLiveError }
}

describe('CuaLiveComposerButton', () => {
  it('hides the control when the host does not support CUA Live', () => {
    const f = fixture()
    f.status.set({ ...idle, supported: false })
    render(<CuaLiveComposerButton {...f.props} />)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('reports a rejected start with the active state and unlocks the button', async () => {
    const f = fixture()
    const pending = Promise.withResolvers<undefined>()
    f.toggleLive.mockReturnValueOnce(pending.promise)
    render(<CuaLiveComposerButton {...f.props} />)
    const button = screen.getByRole('button', { name: en.liveStart })
    fireEvent.click(button)
    expect(f.toggleLive).toHaveBeenCalledWith('session-1')
    expect(button.hasAttribute('disabled')).toBe(true)
    await act(async () => {
      pending.reject(new Error('No CUA Live primary or fallback model route is configured'))
      await pending.promise.catch(() => undefined)
    })
    await waitFor(() => { expect(f.reportLiveError).toHaveBeenCalledTimes(1) })
    const [error, active] = f.reportLiveError.mock.calls[0]!
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toBe('No CUA Live primary or fallback model route is configured')
    expect(active).toBe(false)
    expect(button.hasAttribute('disabled')).toBe(false)
  })

  it('reports a rejected stop as a stop operation', async () => {
    const f = fixture()
    f.status.set({ ...idle, active: true })
    f.toggleLive.mockRejectedValueOnce(new Error('native helper offline'))
    render(<CuaLiveComposerButton {...f.props} />)
    fireEvent.click(screen.getByRole('button', { name: en.liveStop }))
    await waitFor(() => {
      expect(f.reportLiveError).toHaveBeenCalledWith(expect.any(Error), true)
    })
  })
})

describe('CuaLiveNoticeToast', () => {
  function toastFixture() {
    const notice = createSnapshotStore<CuaLiveNotice | null>(null)
    const dismissLiveNotice = vi.fn(() => { notice.set(null) })
    const props = {
      useCuaLiveNotice: bindSnapshotSelector(notice),
      t: makeTranslate(zh),
      dismissLiveNotice,
    } as CuaLiveNoticeToastProps
    return { notice, dismiss: dismissLiveNotice, props }
  }

  it('shows a failure with its message and uses the unknown-error fallback', () => {
    const f = toastFixture()
    const { rerender } = render(<CuaLiveNoticeToast {...f.props} />)
    expect(screen.queryByRole('alert')).toBeNull()
    act(() => {
      f.notice.set({ id: 1, operation: 'start', message: 'No CUA Live model route is configured' })
    })
    expect(screen.getByRole('alert').textContent).toBe(zh.liveStartFailed.replace('{message}', 'No CUA Live model route is configured'))
    act(() => {
      f.notice.set({ id: 2, operation: 'stop', message: '' })
    })
    rerender(<CuaLiveNoticeToast {...f.props} />)
    expect(screen.getByRole('alert').textContent).toBe(zh.liveStopFailed.replace('{message}', zh.liveUnknownError))
  })

  it('dismisses the notice after the alert hold completes', () => {
    vi.useFakeTimers()
    const f = toastFixture()
    render(<CuaLiveNoticeToast {...f.props} />)
    act(() => {
      f.notice.set({ id: 1, operation: 'start', message: 'offline' })
    })
    expect(screen.getByRole('alert')).toBeTruthy()
    act(() => { vi.advanceTimersByTime(7000) })
    expect(f.dismiss).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
