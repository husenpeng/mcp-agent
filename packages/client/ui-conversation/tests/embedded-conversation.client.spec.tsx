// @vitest-environment jsdom
import { render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionListState, SessionSnapshot } from '@tomato/api-session-controller/client'
import { sessionSnapshot } from '@tomato/client-test-runtime'
import type { SessionId } from '@tomato/session/types'
import { EmbeddedConversation } from '../src/client/skeleton/EmbeddedConversation.tsx'

const SESSION = 'conversation/embedded' as SessionId

afterEach(() => { document.body.innerHTML = '' })

interface Case {
  readonly name: string
  readonly session: Partial<SessionSnapshot>
  readonly blank?: boolean
  readonly expected: { readonly phase: 'active' | 'hero' | 'settling'; readonly hero: boolean }
}

const CASES: readonly Case[] = [
  { name: 'active', session: { blank: false, awaitingFirstTurn: false, running: false }, blank: false, expected: { phase: 'active', hero: false } },
  { name: 'hero', session: { blank: true, awaitingFirstTurn: true, running: false, openState: 'open' }, blank: true, expected: { phase: 'hero', hero: true } },
  { name: 'prompt attempted', session: { blank: true, awaitingFirstTurn: true, running: false, openState: 'open', promptAttempted: true }, expected: { phase: 'active', hero: false } },
  { name: 'loading', session: { blank: true, awaitingFirstTurn: true, running: false, openState: 'loading' }, expected: { phase: 'settling', hero: false } },
]

function mount(options: {
  session: Partial<SessionSnapshot>
  blank: boolean
  hero?: boolean
}): ReturnType<typeof vi.fn> {
  const snapshot = { ...sessionSnapshot(SESSION), ...options.session } as SessionSnapshot
  const renderFactorySlot = vi.fn(() => null)
  render(<EmbeddedConversation {...({
    sessionId: SESSION,
    ...(options.hero === undefined ? {} : { hero: options.hero }),
    useSession: (select: (value: SessionSnapshot) => unknown) => select(snapshot),
    useConversation: (select: (value: { activeTargets: ReadonlySet<string> }) => unknown) => select({ activeTargets: new Set() }),
    useSessions: (select: (value: SessionListState) => unknown) => select({
      ids: [SESSION], byId: { [SESSION]: { blank: options.blank } }, phase: 'ready', projectionsBySession: {},
    } as unknown as SessionListState),
    renderFactorySlot,
  } as unknown as Parameters<typeof EmbeddedConversation>[0])} />)
  return renderFactorySlot
}

describe('embedded Conversation', () => {
  it.each(CASES)('derives the $name shell phase', ({ session, blank, expected }) => {
    const renderFactorySlot = mount({ session, blank: blank === true })
    expect(renderFactorySlot).toHaveBeenCalledWith(
      'conversation.content',
      { variant: 'embedded', ...expected },
      { slots: { views: expect.any(Function) as unknown } },
    )
  })

  it('honors an explicit hero override', () => {
    const renderFactorySlot = mount({ session: { blank: true, awaitingFirstTurn: true, openState: 'open' }, blank: true, hero: false })
    expect(renderFactorySlot).toHaveBeenCalledWith(
      'conversation.content',
      { variant: 'embedded', phase: 'active', hero: false },
      { slots: { views: expect.any(Function) as unknown } },
    )
  })
})
