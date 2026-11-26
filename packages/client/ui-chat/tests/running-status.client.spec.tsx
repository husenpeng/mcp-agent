// @vitest-environment jsdom

import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTranslate } from '@tomato/client-test-runtime'
import { zh as commonZh } from '@tomato/client-locale/src/locales/zh.ts'
import { RunningStatus } from '../src/client/chat/RunningStatus.tsx'
import { zh } from '../src/client/locale.ts'

const t = makeTranslate(zh, commonZh)

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(5_000) })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

function statusHarness() {
  const view = render(<RunningStatus t={t} />)
  return {
    ...view,
    content: () => view.container.querySelector('[data-chat-running] > :last-child'),
    set: () => {
      view.rerender(<RunningStatus t={t} />)
    },
  }
}

describe('RunningStatus', () => {
  it('shows waiting copy without allocating a clock', () => {
    const view = statusHarness()
    expect(view.content()?.textContent).toBe('正在思考')
    expect(vi.getTimerCount()).toBe(0)
    view.set()
    expect(view.content()?.textContent).toBe('正在思考')
    expect(view.content()?.querySelectorAll('[data-shimmer="true"]')).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(0)
    view.set()
    expect(view.content()?.textContent).toBe('正在思考')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps the indicator and live region mounted while a run moves to the next Turn', () => {
    const view = statusHarness()
    const content = view.content()
    const status = view.getByRole('status')
    act(() => { vi.advanceTimersByTime(2_000) })
    expect(content?.textContent).toBe('正在思考')
    view.set()
    expect(view.content()).toBe(content)
    expect(content?.textContent).toBe('正在思考')
    expect(vi.getTimerCount()).toBe(0)
    act(() => { vi.advanceTimersByTime(2_000) })
    expect(content?.textContent).toBe('正在思考')
    expect(view.getByRole('status')).toBe(status)
    expect(status.textContent).toBe('正在思考')
    view.unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('holds a hidden, silent slot while the Turn actions row is arriving', () => {
    const view = render(<RunningStatus holding t={t} />)
    const root = view.container.querySelector('[data-chat-running]')!
    expect(root.getAttribute('aria-hidden')).toBe('true')
    expect(root.getAttribute('data-holding')).toBe('')
    expect(view.queryByRole('status')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })
})
