import { Context } from '@tomato/cordis'
import { emptyRoomSpec } from '@tomato/experimental-robot-room'
import type { RoomMemberId, RoomSpec } from '@tomato/experimental-robot-room'
import SessionStore from '@tomato/session'
import Storage from '@tomato/storage'
import { DomainFacility } from '@tomato/storage-domain'
import { describe, expect, it, vi } from 'vitest'
import { MemoryMediaPool, MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'
import LocalRooms from '../src/index.ts'
import { missingStoredSession, resumeFailure } from './session-fakes.ts'

function spec(capability?: RoomSpec['capability']): RoomSpec {
  return {
    ...emptyRoomSpec({
      name: 'room', charter: 'charter',
      members: [
        { id: 'coord', robot: 'coord-bot', revision: 1, name: '协调员', role: 'coordinator' },
        { id: 'research', robot: 'research-bot', revision: 1, name: '研究员', role: 'worker' },
      ],
    }),
    routing: { humanDefault: 'coordinator', coordinator: 'coord' as RoomMemberId, maxFanout: 1, floor: 1 },
    ...capability === undefined ? {} : { capability },
  }
}

async function contextOf(pool: MemoryMediaPool, options: {
  readonly preset?: string
  readonly restrictTools?: (value: { readonly allow?: readonly string[]; readonly deny?: readonly string[] }) => void
  readonly restrictSkills?: (value: { readonly allow: readonly string[] }) => void
  readonly setPreset?: (session: unknown, preset: string) => void
  readonly resumeFailure?: () => Error
  readonly robotTools?: { readonly allow: readonly string[]; readonly deny: readonly string[] }
  readonly presetTools?: readonly string[]
  readonly onMountPreset?: (id: string) => void
  readonly presetRegistry?: boolean
  readonly mountError?: () => Error
  readonly omitTools?: boolean
} = {}) {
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
  ctx.provide('robots', {
    revision: async () => ({
      ref: { spec: 'coord-bot', revision: 1 },
      spec: {
        capability: {
          tools: options.robotTools ?? { allow: ['read', 'write'], deny: ['shell'] },
          skills: ['research', 'writing'],
          mcpServers: [],
          permissionPreset: options.preset ?? 'workspace-write',
        },
      },
    }),
  } as never)
  const definitions = [
    { name: 'read' }, { name: 'write' }, { name: 'shell' }, { name: 'mcp__github__issues' }, { name: 'mcp__slack__post' },
  ]
  const tools = {
    definitions: () => definitions,
    restrict: (value: { readonly allow?: readonly string[]; readonly deny?: readonly string[] }) => { options.restrictTools?.(value) },
    get: () => undefined,
    register: () => {},
  }
  const skills = { restrict: (value: { readonly allow: readonly string[] }) => { options.restrictSkills?.(value) } }
  ctx.provide('tools', { definitions: tools.definitions } as never)
  if (options.presetRegistry !== false) {
    ctx.provide('agentPresets', {
      mount: async (_agentCtx: unknown, id: string) => {
        if (options.mountError !== undefined) throw options.mountError()
        options.onMountPreset?.(id)
        for (const name of options.presetTools ?? []) definitions.push({ name })
      },
    } as never)
  }
  ctx.provide('permissionPresets', {
    set: (session: unknown, preset: string) => { options.setPreset?.(session, preset) },
  } as never)
  const agent = { id: 'agent-1', session: { id: 'agent-1', append: (...args: unknown[]) => ({ seq: 1, type: args[0] }) }, followup: () => {}, whenIdle: async () => {}, cancel: () => {} }
  const resume = vi.fn(async () => { throw options.resumeFailure?.() ?? missingStoredSession() })
  interface CreateInput { sessionId?: string; setup?: (context: unknown, agent: unknown) => void | Promise<void> }
  const create = vi.fn<(input: CreateInput) => Promise<{ agent: typeof agent; dispose: () => Promise<void> }>>(async (input) => {
    await input.setup?.({
      get: (name: string) => {
        if (name === 'tools') return options.omitTools === true ? undefined : tools
        return name === 'skills' ? skills : undefined
      },
      systemPrompt: { section: () => {} },
      logger: ctx.logger,
    }, agent)
    return { agent, dispose: async () => {} }
  })
  ctx.provide('agents', {
    get: () => undefined,
    resume,
    create,
    list: () => [],
    turnBoundaryOf: () => ({ openTurnStartSeq: null, lastStepStartSeq: null, lastStepBoundary: null, lastTurn: 0 }),
  } as never)
  ctx.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'test', model: 'test' }) } as never)
  await ctx.plugin(LocalRooms)
  return { ctx, resume, create }
}

describe('room capability narrowing', () => {
  it('intersects tool and skill lists with the robot and denies MCP servers the room did not name', async () => {
    const restrictTools = vi.fn()
    const restrictSkills = vi.fn()
    const setPreset = vi.fn()
    const { ctx } = await contextOf(new MemoryMediaPool(), { restrictTools, restrictSkills, setPreset })
    try {
      const room = await ctx.rooms.publish(undefined, spec({
        tools: { allow: ['write', 'other'] },
        skills: ['writing'],
        mcpServers: ['github'],
        permissionPreset: 'workspace-write',
      }))
      await ctx.rooms.post({ room: room.id, text: '请出周报', author: { id: 'alice', name: 'Alice' } })
      await vi.waitFor(() => { expect(restrictTools).toHaveBeenCalled() })
      expect(restrictTools).toHaveBeenCalledWith({ allow: ['write'], deny: expect.arrayContaining(['shell', 'mcp__slack__post']) as string[] })
      expect(restrictSkills).toHaveBeenCalledWith({ allow: ['writing'] })
      expect(setPreset).toHaveBeenCalledWith(expect.anything(), 'workspace-write')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('mounts the member preset before restricting, so baseline tools can be allowed', async () => {
    const restrictTools = vi.fn()
    const mounted = vi.fn()
    const { ctx } = await contextOf(new MemoryMediaPool(), {
      restrictTools,
      robotTools: { allow: ['read', 'bash'], deny: [] },
      presetTools: ['bash'],
      onMountPreset: mounted,
    })
    try {
      const room = await ctx.rooms.publish(undefined, spec({ tools: { allow: ['read', 'bash'] } }))
      await ctx.rooms.post({ room: room.id, text: '请出周报', author: { id: 'alice', name: 'Alice' } })
      await vi.waitFor(() => { expect(restrictTools).toHaveBeenCalled() })
      expect(mounted).toHaveBeenCalledWith('standard')
      expect(restrictTools).toHaveBeenCalledWith({ allow: ['read', 'bash'], deny: [] })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('keeps room tools when no preset registry is mounted', async () => {
    const { ctx } = await contextOf(new MemoryMediaPool(), { presetRegistry: false })
    const warn = vi.spyOn(ctx.logger, 'warn')
    try {
      const room = await ctx.rooms.publish(undefined, spec())
      await ctx.rooms.post({ room: room.id, text: '请出周报', author: { id: 'alice', name: 'Alice' } })
      await vi.waitFor(() => { expect(warn).toHaveBeenCalled() })
      expect(warn.mock.calls.map(call => String(call[0])).join('\n')).toContain('no agent-preset registry is mounted')
    } finally {
      warn.mockRestore()
      await ctx.fiber.dispose()
    }
  })

  it('reports a preset that cannot mount and still answers with room tools', async () => {
    const { ctx, create } = await contextOf(new MemoryMediaPool(), {
      mountError: () => new Error('preset "standard" is not published'),
    })
    const warn = vi.spyOn(ctx.logger, 'warn')
    try {
      const room = await ctx.rooms.publish(undefined, spec())
      await ctx.rooms.post({ room: room.id, text: '请出周报', author: { id: 'alice', name: 'Alice' } })
      await vi.waitFor(() => { expect(create).toHaveBeenCalled() })
      expect(warn.mock.calls.map(call => String(call[0])).join('\n')).toContain('could not be mounted')
    } finally {
      warn.mockRestore()
      await ctx.fiber.dispose()
    }
  })

  it('leaves narrowing to the preset when the member context exposes no tool registry', async () => {
    const restrictTools = vi.fn()
    const { ctx, create } = await contextOf(new MemoryMediaPool(), {
      restrictTools,
      omitTools: true,
      robotTools: { allow: ['read'], deny: [] },
    })
    try {
      const room = await ctx.rooms.publish(undefined, spec({ tools: { allow: ['read'] } }))
      await ctx.rooms.post({ room: room.id, text: '请出周报', author: { id: 'alice', name: 'Alice' } })
      await vi.waitFor(() => { expect(create).toHaveBeenCalled() })
      expect(restrictTools).not.toHaveBeenCalled()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('drops tools this deployment does not mount and keeps the mounted ones listed', async () => {
    // A specification written against another deployment names scope-local room
    // tools and a baseline this host never registered; `tools.restrict` refuses
    // any name it cannot see, which used to fail every member turn.
    const restrictTools = vi.fn()
    const { ctx } = await contextOf(new MemoryMediaPool(), {
      restrictTools,
      robotTools: { allow: ['room_post', 'bash', 'read'], deny: ['room_ask'] },
    })
    const warn = vi.spyOn(ctx.logger, 'warn')
    try {
      const room = await ctx.rooms.publish(undefined, spec({ tools: { allow: [] } }))
      await ctx.rooms.post({ room: room.id, text: '请出周报', author: { id: 'alice', name: 'Alice' } })
      await vi.waitFor(() => { expect(restrictTools).toHaveBeenCalled() })
      expect(restrictTools).toHaveBeenCalledWith({ allow: ['read'], deny: [] })
      const reported = warn.mock.calls.map(call => String(call[0])).join('\n')
      expect(reported).toContain('room_post')
      expect(reported).toContain('bash')
      expect(reported).toContain('room_ask')
    } finally {
      warn.mockRestore()
      await ctx.fiber.dispose()
    }
  })

  it('still whitens the global tools when every named tool is unmounted', async () => {
    // Naming tools asked for a whitelist, so a list whose every name was dropped
    // must not turn into an unrestricted agent.
    const restrictTools = vi.fn()
    const { ctx } = await contextOf(new MemoryMediaPool(), {
      restrictTools,
      robotTools: { allow: ['room_post', 'bash'], deny: [] },
    })
    try {
      const room = await ctx.rooms.publish(undefined, spec({ tools: { allow: [] } }))
      await ctx.rooms.post({ room: room.id, text: '请出周报', author: { id: 'alice', name: 'Alice' } })
      await vi.waitFor(() => { expect(restrictTools).toHaveBeenCalled() })
      expect(restrictTools).toHaveBeenCalledWith({ allow: [], deny: [] })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('reports a resume failure instead of creating over the stored Session', async () => {
    // The member Session id is durable: creating it after a setup failure could
    // only collide with the row that failure left behind and hide its reason.
    const { ctx, resume, create } = await contextOf(new MemoryMediaPool(), {
      resumeFailure: () => resumeFailure('tools.restrict() names unknown global tool "read"'),
    })
    try {
      const room = await ctx.rooms.publish(undefined, spec())
      await ctx.rooms.post({ room: room.id, text: '请出周报', author: { id: 'alice', name: 'Alice' } })
      await vi.waitFor(async () => {
        const messages = await ctx.rooms.messages(room.id)
        expect(messages.some(message => message.kind === 'guard'
          && message.text.includes('tools.restrict() names unknown global tool'))).toBe(true)
      })
      expect(create).not.toHaveBeenCalled()
      expect(resume).toHaveBeenCalled()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('creates a member Session only while nothing is stored under its id', async () => {
    const { ctx, resume, create } = await contextOf(new MemoryMediaPool())
    try {
      const room = await ctx.rooms.publish(undefined, spec())
      await ctx.rooms.post({ room: room.id, text: '请出周报', author: { id: 'alice', name: 'Alice' } })
      await vi.waitFor(() => { expect(create).toHaveBeenCalled() })
      expect(resume).toHaveBeenCalled()
      // The created Session carries the durable member identity the room derives.
      const created = create.mock.calls[0]?.[0]
      expect(created?.sessionId).toContain('room-')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('refuses a permission preset the robot does not run under', async () => {
    const { ctx } = await contextOf(new MemoryMediaPool(), { preset: 'workspace-write' })
    try {
      const room = await ctx.rooms.publish(undefined, spec({ permissionPreset: 'read-only' }))
      await ctx.rooms.post({ room: room.id, text: '请出周报', author: { id: 'alice', name: 'Alice' } })
      await vi.waitFor(async () => {
        const messages = await ctx.rooms.messages(room.id)
        expect(messages.some(message => message.kind === 'guard' && message.text.includes('permission preset'))).toBe(true)
      })
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
