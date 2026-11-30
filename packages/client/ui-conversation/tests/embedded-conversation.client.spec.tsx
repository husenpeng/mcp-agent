// @vitest-environment jsdom
import { render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { SessionListState, SessionSnapshot } from '@tomato/api-session-controller/client'
import type { GlobalStandardProps } from '@tomato/client-ui-slots'
import type { SessionStatusSnapshot } from '@tomato/client-ui-session/client'
import {
  allowAllAccess, bindSnapshotSelector, contextMenuHook, conversationSnapshot, makeTranslate, sessionSnapshot,
  workspaceSnapshot,
} from '@tomato/client-test-runtime'
import { createSnapshotStore } from '@tomato/client-store'
import { zh as commonZh } from '@tomato/client-locale/src/locales/zh.ts'
import type { SessionId } from '@tomato/session/types'
import { EmbeddedConversation } from '../src/client/skeleton/EmbeddedConversation.tsx'
import type { InputActions, InputState } from '../src/client/contract/input.ts'
import { zh } from '../src/client/locales.ts'

const SESSION = 'conversation/embedded' as SessionId

afterEach(() => { document.body.innerHTML = '' })

type EmbeddedProps = Parameters<typeof EmbeddedConversation>[0]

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

const INPUT_STATE: InputState = { draft: '', attachmentIds: [], draftRev: 0, phase: 'plain', occurrences: [], queue: [] }

/** The input actions a session-scope component receives; the embedded host calls none of them. */
const INPUT_ACTIONS: InputActions = {
  insertQuote: vi.fn(), captureInsertion: vi.fn(), insertText: vi.fn(), setDraft: vi.fn(), persistDraft: vi.fn(),
  addAttachments: vi.fn(), removeAttachment: vi.fn(), pruneAttachments: vi.fn(), submit: vi.fn(),
}

/** The resource hook every session-scope fixture carries; the embedded host reads no resource. */
const useResource: GlobalStandardProps['useResource'] = () => ({ status: 'none', value: undefined, failure: undefined })

/** The Chat and Trajectory view hooks a session-scope component receives; the embedded host opens neither. */
const useChat: EmbeddedProps['useChat'] = () => { throw new Error('unused') }
const useTrajectory: EmbeddedProps['useTrajectory'] = () => { throw new Error('unused') }

const t: EmbeddedProps['t'] = makeTranslate(zh, commonZh)

/**
 * Render the embedded host over one Session snapshot, with a session list that carries the same Session's summary row.
 * @param options - the Session fields under test, the summary row's blank flag, and an optional hero override.
 * @returns the Factory render recorder.
 */
function mount(options: {
  session: Partial<SessionSnapshot>
  blank: boolean
  hero?: boolean
}): Mock<EmbeddedProps['renderFactorySlot']> {
  const snapshot = { ...sessionSnapshot(SESSION), ...options.session } as SessionSnapshot
  const sessions = createSnapshotStore<SessionListState>({
    ids: [SESSION],
    byId: { [SESSION]: { id: SESSION, displayTitle: 'Embedded', running: false, retainedBy: {}, blank: options.blank, updatedAt: 0 } },
    phase: 'ready',
    projectionsBySession: {},
  })
  const renderFactorySlot = vi.fn<EmbeddedProps['renderFactorySlot']>(() => null)
  const props: EmbeddedProps = {
    sessionId: SESSION,
    ...(options.hero === undefined ? {} : { hero: options.hero }),
    t,
    useSession: bindSnapshotSelector(createSnapshotStore(snapshot)),
    useConversation: bindSnapshotSelector(createSnapshotStore(conversationSnapshot())),
    useSessions: bindSnapshotSelector(sessions),
    useSessionStatus: bindSnapshotSelector(createSnapshotStore<SessionStatusSnapshot>(new Map())),
    useSessionRetainInfo: () => undefined,
    useInput: bindSnapshotSelector(createSnapshotStore(INPUT_STATE)),
    inputActions: INPUT_ACTIONS,
    useProjection: vi.fn(),
    useChat,
    useTrajectory,
    usePanelInfo: selector => selector({ activePanelId: null }),
    useContextMenu: contextMenuHook(),
    useWorkspaces: bindSnapshotSelector(createSnapshotStore(workspaceSnapshot())),
    useResource,
    ...allowAllAccess,
    useFactorySlot: vi.fn(),
    renderFactorySlot,
  }
  render(<EmbeddedConversation {...props} />)
  return renderFactorySlot
}

/**
 * Assert the host rendered the Conversation content at the given shell phase, selecting the Chat view and nothing else.
 * The generic Factory signature types the options loosely, so each member is checked before it is read.
 * @param renderFactorySlot - the recorder.
 * @param expected - the shell phase and hero flag the occurrence receives.
 */
function expectEmbeddedContent(
  renderFactorySlot: Mock<EmbeddedProps['renderFactorySlot']>,
  expected: Case['expected'],
): void {
  const call = renderFactorySlot.mock.calls.at(-1)
  if (call === undefined) throw new Error('the embedded host rendered no Conversation content')
  const [name, owner, options] = call
  expect(name).toBe('conversation.content')
  expect(owner).toEqual({ variant: 'embedded', ...expected })
  if (options === undefined) throw new TypeError('the occurrence carries no local Component selections')
  expect(Object.keys(options)).toEqual(['slots'])
  const slots = options.slots
  if (typeof slots !== 'object' || slots === null || !('views' in slots)) {
    throw new TypeError('the occurrence selects no Chat view')
  }
  expect(Object.keys(slots)).toEqual(['views'])
  expect(slots.views).toBeTypeOf('function')
}

describe('embedded Conversation', () => {
  it.each(CASES)('derives the $name shell phase', ({ session, blank, expected }) => {
    expectEmbeddedContent(mount({ session, blank: blank === true }), expected)
  })

  it('honors an explicit hero override', () => {
    expectEmbeddedContent(
      mount({ session: { blank: true, awaitingFirstTurn: true, openState: 'open' }, blank: true, hero: false }),
      { phase: 'active', hero: false },
    )
  })
})
