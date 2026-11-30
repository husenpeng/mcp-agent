// @vitest-environment jsdom
/** The turn-tail card asks about a Turn's candidates and runs the memory command. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryConfirmCard } from '../src/client/MemoryConfirmCard.tsx'
import { en } from '../src/client/memory-locales.ts'
import type { MemoryFlowItem } from '../src/client/memory-flow.ts'

afterEach(cleanup)

/** One turn-end candidates row for the given turn. */
function candidatesRow(turn: number): MemoryFlowItem {
  return {
    seq: 20,
    time: 20_000,
    kind: 'capture',
    record: 'candidates',
    title: 'candidates',
    detail: '{"candidates":[]}',
    turn,
    lines: ['user / email-tone: Reply briefly (score 42) → memory-2'],
    candidates: [{ id: 'memory-2', entity: 'user', key: 'email-tone', value: 'Reply briefly', score: 42 }],
    actions: [{ id: 'memory-2', confirm: '/memory confirm memory-2', dismiss: '/memory dismiss memory-2' }],
  }
}

/** Injected flow serving one fixed snapshot. */
function flowOf(rows: readonly MemoryFlowItem[]) {
  return { getSnapshot: () => rows, subscribe: () => () => {} }
}

/** Locale translator backed by the English dictionary, with variable interpolation. */
function translator(key: keyof typeof en, variables?: Record<string, string | number>): string {
  const template = en[key]
  if (variables === undefined) return template
  return template.replace(/\{(\w+)\}/g, (_match, name: string) => String(variables[name] ?? ''))
}

/** Complete props for one Turn, cast the way the Turn tail supplies them. */
function props(
  rows: readonly MemoryFlowItem[],
  run?: (text: string) => Promise<void>,
  turnNumber = 3,
): Parameters<typeof MemoryConfirmCard>[0] {
  return {
    turn: { turn: turnNumber },
    seq: 20,
    openFile: () => {},
    flow: flowOf(rows),
    ...run === undefined ? {} : { run },
    t: translator,
  } as Parameters<typeof MemoryConfirmCard>[0]
}

describe('memory confirm card', () => {
  it('asks about the statement with the localized question', () => {
    render(<MemoryConfirmCard {...props([candidatesRow(3)])} />)
    expect(screen.getByRole('heading').textContent).toBe(en['confirm.title'])
    expect(screen.getByText(/Reply briefly/)).toBeTruthy()
    expect(screen.getByText(/email-tone/)).toBeTruthy()
  })

  it('confirms a candidate without a model turn', async () => {
    const run = vi.fn(async () => {})
    render(<MemoryConfirmCard {...props([candidatesRow(3)], run)} />)
    fireEvent.click(screen.getByRole('button', { name: en['confirm.save'] }))
    expect(run).toHaveBeenCalledWith('/memory confirm memory-2')
    await waitFor(() => { expect(screen.queryByText(/Reply briefly/)).toBeNull() })
  })

  it('dismisses a candidate', async () => {
    const run = vi.fn(async () => {})
    render(<MemoryConfirmCard {...props([candidatesRow(3)], run)} />)
    fireEvent.click(screen.getByRole('button', { name: en['confirm.skip'] }))
    expect(run).toHaveBeenCalledWith('/memory dismiss memory-2')
  })

  it('stays out of a Turn that announced no candidates', () => {
    const { container } = render(<MemoryConfirmCard {...props([])} />)
    expect(container.querySelector('[data-memory-confirm]')).toBeNull()
  })

  it('ignores an announcement from another Turn', () => {
    const { container } = render(<MemoryConfirmCard {...props([candidatesRow(2)])} />)
    expect(container.querySelector('[data-memory-confirm]')).toBeNull()
  })

  it('reports a failed command and keeps the question', async () => {
    const run = vi.fn(async () => { throw new Error('command rejected') })
    render(<MemoryConfirmCard {...props([candidatesRow(3)], run)} />)
    fireEvent.click(screen.getByRole('button', { name: en['confirm.save'] }))
    await waitFor(() => {
      expect(screen.getByText(en['confirm.failed'].replace('{reason}', 'command rejected'))).toBeTruthy()
    })
    expect(screen.getByText(/Reply briefly/)).toBeTruthy()
  })

  it('reports a non-Error rejection through its text', async () => {
    // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- the card must report a rejection that carries no Error
    const run = vi.fn(() => Promise.reject('plain failure'))
    render(<MemoryConfirmCard {...props([candidatesRow(3)], run)} />)
    fireEvent.click(screen.getByRole('button', { name: en['confirm.save'] }))
    await waitFor(() => {
      expect(screen.getByText(en['confirm.failed'].replace('{reason}', 'plain failure'))).toBeTruthy()
    })
  })

  it('renders the controls disabled when no command runner is injected', () => {
    render(<MemoryConfirmCard {...props([candidatesRow(3)])} />)
    expect(screen.getByRole('button', { name: en['confirm.save'] }).matches(':disabled')).toBe(true)
  })
})
