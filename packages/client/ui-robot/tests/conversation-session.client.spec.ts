// Conversation Session resolution: a conversation row can leave the Client
// catalog when its Agent ends, so the page must pull the Host catalog once
// instead of retaining a Session the Client refuses (which crashed the main slot entry).
import { describe, expect, it, onTestFinished } from 'vitest'
import { Context } from '@tomato/cordis'
import { brandString } from '@tomato/branded'
import { TestSessions } from '@tomato/client-test-runtime'
import type { SessionId } from '@tomato/session/types'
import { retainConversationSession } from '../src/client/conversation-session.ts'

const CONVERSATION = brandString<SessionId>('robot-conversation-42')

/**
 * Mount a real Session Controller double that records catalog pulls.
 * @param make - Session double factory receiving the owning Context.
 * @returns the double, with teardown registered on the current test.
 */
function bench(make: (ctx: Context) => TestSessions): TestSessions {
  const ctx = new Context()
  const sessions = make(ctx)
  onTestFinished(async () => {
    await sessions.disposeScopes()
    await ctx.fiber.dispose()
  })
  return sessions
}

describe('robot conversation Session resolution', () => {
  it('retains a listed Session without pulling the catalog', async () => {
    const sessions = bench(ctx => new TestSessions(async (action) => { await action() }, ctx))
    await sessions.add({ id: CONVERSATION, summary: { title: '竞品报告' } })

    const reference = await retainConversationSession(sessions, CONVERSATION)

    expect(reference).toBeDefined()
    expect(sessions.calls.filter(call => call.method === 'refresh')).toHaveLength(0)
    expect(sessions.retainInfo(CONVERSATION).getSnapshot().retainedBy.robotConversation).toBe(1)
    reference?.release()
    expect(sessions.retainInfo(CONVERSATION).getSnapshot().referenceCount).toBe(0)
  })

  it('pulls the catalog once and reports an unknown Session as unresolvable', async () => {
    const sessions = bench(ctx => new TestSessions(async (action) => { await action() }, ctx))

    await expect(retainConversationSession(sessions, CONVERSATION)).resolves.toBeUndefined()

    expect(sessions.calls.filter(call => call.method === 'refresh')).toHaveLength(1)
    expect(sessions.retainInfo(CONVERSATION).getSnapshot().referenceCount).toBe(0)
  })

  it('retains the persisted row the catalog pull restores', async () => {
    class RestoringSessions extends TestSessions {
      override async refresh(): Promise<void> {
        await super.refresh()
        await this.add({ id: CONVERSATION, summary: { title: '竞品报告' } })
      }
    }
    const sessions = bench(ctx => new RestoringSessions(async (action) => { await action() }, ctx))

    const reference = await retainConversationSession(sessions, CONVERSATION)

    expect(reference).toBeDefined()
    expect(sessions.calls.filter(call => call.method === 'refresh')).toHaveLength(1)
    expect(sessions.retainInfo(CONVERSATION).getSnapshot().retainedBy.robotConversation).toBe(1)
    reference?.release()
  })
})
