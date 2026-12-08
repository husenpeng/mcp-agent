/**
 * Deleting a room: every record it produced goes, work that still owns records
 * refuses the deletion, and member Sessions stay out of it.
 */
import { Context } from '@tomato/cordis'
import { emptyRoomSpec, RoomDeletionRefusedError } from '@tomato/experimental-robot-room'
import type { RoomMemberId, RoomSpec } from '@tomato/experimental-robot-room'
import SessionStore from '@tomato/session'
import Storage from '@tomato/storage'
import { DomainFacility } from '@tomato/storage-domain'
import { describe, expect, it, vi } from 'vitest'
import { MemoryMediaPool, MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'
import LocalRooms from '../src/index.ts'
import { missingStoredSession } from './session-fakes.ts'

function spec(name = 'room'): RoomSpec {
  return {
    ...emptyRoomSpec({
      name, charter: 'charter',
      members: [
        { id: 'coord', robot: 'coord-bot', revision: 1, name: '协调员', role: 'coordinator' },
        { id: 'research', robot: 'research-bot', revision: 1, name: '研究员', role: 'worker' },
      ],
    }),
    routing: { humanDefault: 'coordinator', coordinator: 'coord' as RoomMemberId, maxFanout: 1, floor: 1 },
  }
}

/** One room deployment whose member turns either settle immediately or hang. */
async function contextOf(pool: MemoryMediaPool, hang = false): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(Storage)
  const backend = new MemoryStorageBackend(pool)
  ctx.effect(() => ctx.storage.backend.register('fixture', backend))
  const facility = new DomainFacility(ctx, { backend: 'fixture' })
  ctx.effect(() => {
    const unmount = ctx.storage.mount('domain', facility)
    ctx.provide('storageDomain', facility)
    return async () => {
      await facility.closeAll()
      unmount()
    }
  })
  const appends: { seq: number }[] = []
  const session = {
    id: 'agent-1',
    append: (type: string, _data: unknown, opts?: unknown) => {
      const event = { seq: appends.length + 1, type, opts }
      appends.push(event)
      ctx.emit('session/event', session as never, event as never)
      return event
    },
  }
  const agent = {
    id: 'agent-1',
    session,
    followup: (message: { content: readonly { type: string; text?: string }[] }) => {
      const text = message.content.map(block => block.text ?? '').join('')
      const answer = text.includes('## Self-review') || text.includes('## Acceptance') ? 'REVIEW: pass' : 'the answer'
      ctx.emit('session/event', session as never, {
        type: 'assistant/message',
        data: { message: { content: [{ type: 'text', text: answer }] } },
      } as never)
    },
    whenIdle: hang ? () => new Promise<void>(() => {}) : async () => {},
    cancel: () => {},
  }
  ctx.provide('agents', {
    get: () => hang ? agent : undefined,
    resume: async () => { throw missingStoredSession() },
    create: async () => ({ agent, dispose: async () => {} }),
    list: () => [],
    turnBoundaryOf: () => ({ openTurnStartSeq: null, lastStepStartSeq: null, lastStepBoundary: null, lastTurn: 0 }),
  } as never)
  ctx.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'test', model: 'test' }) } as never)
  await ctx.plugin(LocalRooms)
  return ctx
}

/** Wait for one posted message to run through work, self-review, and acceptance. */
async function settled(ctx: Context, room: string): Promise<void> {
  await vi.waitFor(async () => {
    const lines = (await ctx.rooms.messages(room as never))
      .filter(message => message.author.kind === 'system')
      .map(message => message.text)
    expect(lines).toContain('acceptance passed for request #1')
  })
}

describe('room deletion', () => {
  it('deletes the room with every record it produced and leaves its neighbour alone', async () => {
    const ctx = await contextOf(new MemoryMediaPool())
    try {
      const doomed = await ctx.rooms.publish(undefined, spec('doomed'))
      const kept = await ctx.rooms.publish(undefined, spec('kept'))
      await ctx.rooms.post({ room: doomed.id, text: '请出周报', author: { id: 'alice', name: 'Alice' } })
      await ctx.rooms.post({ room: kept.id, text: '另一件', author: { id: 'alice', name: 'Alice' } })
      await settled(ctx, doomed.id)
      await settled(ctx, kept.id)
      await expect(ctx.rooms.messages(doomed.id)).resolves.not.toHaveLength(0)
      await expect(ctx.rooms.work(doomed.id)).resolves.not.toHaveLength(0)

      await ctx.rooms.remove(doomed.id)

      expect(await ctx.rooms.room(doomed.id)).toBeUndefined()
      expect((await ctx.rooms.list()).map(room => room.id)).toEqual([kept.id])
      expect(await ctx.rooms.messages(doomed.id)).toEqual([])
      expect(await ctx.rooms.work(doomed.id)).toEqual([])
      // The neighbour keeps its own log and work.
      await expect(ctx.rooms.messages(kept.id)).resolves.not.toHaveLength(0)
      await expect(ctx.rooms.work(kept.id)).resolves.not.toHaveLength(0)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('leaves the storage tables empty for the deleted room', async () => {
    const pool = new MemoryMediaPool()
    const ctx = await contextOf(pool)
    try {
      const room = await ctx.rooms.publish(undefined, spec())
      await ctx.rooms.post({ room: room.id, text: '请出周报', author: { id: 'alice', name: 'Alice' } })
      await settled(ctx, room.id)
      await ctx.rooms.remove(room.id)
    } finally {
      await ctx.fiber.dispose()
    }
    // Reading the durable medium back proves the rows are gone, not just hidden.
    const reopened = await contextOf(pool)
    try {
      expect(await reopened.rooms.list()).toEqual([])
    } finally {
      await reopened.fiber.dispose()
    }
  })

  it('leaves an unknown room alone', async () => {
    const ctx = await contextOf(new MemoryMediaPool())
    try {
      await expect(ctx.rooms.remove('room-missing' as never)).resolves.toBeUndefined()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('refuses a paused room', async () => {
    const ctx = await contextOf(new MemoryMediaPool())
    try {
      const room = await ctx.rooms.publish(undefined, spec())
      await ctx.rooms.pause(room.id, true)
      await expect(ctx.rooms.remove(room.id)).rejects.toMatchObject({ name: 'RoomDeletionRefusedError', reason: 'paused' })
      expect(await ctx.rooms.room(room.id)).toBeDefined()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('refuses a room with a member turn still running', async () => {
    const ctx = await contextOf(new MemoryMediaPool(), true)
    try {
      const base = spec()
      const room = await ctx.rooms.publish(undefined, {
        ...base,
        guard: { ...base.guard, memberTurnTimeoutMs: 5_000 },
      })
      await ctx.rooms.post({ room: room.id, text: '请出周报', author: { id: 'alice', name: 'Alice' } })
      // The wake is admitted synchronously; the hung turn keeps the room busy.
      const refused: unknown = await ctx.rooms.remove(room.id).then(() => undefined, (error: unknown) => error)
      expect(refused).toBeInstanceOf(RoomDeletionRefusedError)
      if (!(refused instanceof RoomDeletionRefusedError)) throw new Error('expected a deletion refusal')
      expect(['running', 'queued']).toContain(refused.reason)
      expect(await ctx.rooms.room(room.id)).toBeDefined()
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
