// @vitest-environment jsdom
/** Deleting a group chat from the Tomato Team list: confirm, refusal, and what the page selects next. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { RemoteError } from '@tomato/typert-protocol'
import type { Room, RoomId, RoomMemberId } from '@tomato/api-robot-room-controller/types'
import { WorkTeamPage } from '../src/client/WorkTeamPage.tsx'
import type { WorkTeamPageProps } from '../src/client/WorkTeamPage.tsx'
import type { WorkTeamInjected } from '../src/client/types.ts'
import { workTeamZh } from '../src/client/work-team-locales.ts'

afterEach(cleanup)

const memberId = (id: string): RoomMemberId => id as RoomMemberId

/** One room fixture; the second room proves the page selects a neighbour. */
function roomOf(id: string, name: string, updatedAt: number): Room {
  return {
    id: id as RoomId, revision: 1, state: 'active', createdAt: 1, updatedAt,
    spec: {
      name, charter: `${name} 的群聊`, members: [
        {
          id: memberId('coord'), robot: { spec: 'coord-bot', revision: 1 }, displayName: '协调员', role: 'coordinator',
          wake: { kind: 'all-human' }, a2a: { canAddress: '*', accepts: ['request', 'reply'], requiresApproval: [] },
          budget: { turnInputTokens: 48_000, turnOutputTokens: 6_000, dailyTokens: 600_000 }, enabled: true,
        },
        {
          id: memberId('research'), robot: { spec: 'research-bot', revision: 1 }, displayName: '研究员', role: 'worker',
          wake: { kind: 'mention' }, a2a: { canAddress: [memberId('coord')], accepts: ['request', 'reply'], requiresApproval: [] },
          budget: { turnInputTokens: 48_000, turnOutputTokens: 6_000, dailyTokens: 600_000 }, enabled: true,
        },
      ],
      routing: { humanDefault: 'coordinator', coordinator: memberId('coord'), maxFanout: 1, floor: 1 },
      guard: {
        maxDepth: 4, episodeTurns: 12, episodeMessages: 40, episodeTokens: 250_000, wallClockMs: 1_200_000,
        memberTurnsPerMinute: 6, memberBurst: 3, maxPendingPerMember: 3, maxDuplicates: 2, pingPongLimit: 4,
        noProgressWindow: 3, noProgressSimilarity: 0.85, memberTurnTimeoutMs: 120_000,
      },
      budget: { dailyTokens: 3_000_000, softLimitRatio: 0.8 },
      context: { window: 20, messageChars: 1500, summaryChars: 1200, triggerChars: 6000 },
    },
  }
}

const first = roomOf('room-1', '竞品周报', 1)
const second = roomOf('room-2', '出海调研', 2)
const rooms = { rooms: [first, second] }
const robots = { options: [{ spec: 'coord-bot', revision: 1, name: '协调员', mission: '协调' }] }

/** The shipped dictionary, with `{name}`/`{count}` interpolated as the page does. */
function translate(key: string, params?: Record<string, string | number>): string {
  const dictionary: Record<string, string> = workTeamZh
  return Object.entries(params ?? {}).reduce(
    (text, [name, value]) => text.replaceAll(`{${name}}`, String(value)),
    dictionary[key] ?? key,
  )
}

function pageWith(remove: WorkTeamInjected['actions']['remove'], onRemove = vi.fn()) {
  return render(
    <WorkTeamPage
      {...({} as WorkTeamPageProps)}
      useRooms={selector => selector(rooms)}
      useRobots={selector => selector(robots)}
      actions={{
        publish: async () => ({ ok: true, value: first }),
        post: async () => { throw new Error('not used') },
        messages: async () => ({ ok: true, value: [] }),
        work: async () => ({ ok: true, value: [] }),
        pause: async () => ({ ok: true, value: first }),
        resume: async () => ({ ok: true, value: first }),
        relaxOnce: async () => ({ ok: true, value: first }),
        endEpisode: async () => ({ ok: true, value: first }),
        approve: async () => ({ ok: true, value: first }),
        remove: (request) => {
          onRemove(request)
          return remove(request)
        },
      }}
      openRobots={() => {}}
      openSession={() => {}}
      pickDirectory={async () => null}
      capabilities={async () => ({
        ok: true,
        value: { skills: [], plugins: [], tools: [], mcpServers: [], workspaceRoots: [], memoryAvailable: false },
      })}
      createWithConversation={() => {}}
      initialRoomId={() => 'room-1'}
      t={translate as never}
    />,
  )
}

describe('deleting a group chat', () => {
  it('asks for confirmation on the row control and names what goes away', () => {
    const remove = vi.fn(async () => ({ ok: true as const, value: undefined }))
    pageWith(remove)
    // Each row carries its own control, named for the group chat it deletes.
    const controls = screen.getAllByRole('button', { name: /删除群聊/ })
    expect(controls).toHaveLength(2)
    expect(screen.getByRole('button', { name: '删除群聊「竞品周报」' })).toBeTruthy()
    fireEvent.click(controls[0] as HTMLElement)
    const dialog = screen.getByRole('dialog', { name: '删除群聊？' })
    expect(dialog.textContent).toContain('竞品周报')
    expect(dialog.textContent).toContain('2 个智能体成员')
    expect(remove).not.toHaveBeenCalled()
  })

  it('deletes the confirmed chat and selects its neighbour', async () => {
    const remove = vi.fn(async () => ({ ok: true as const, value: undefined }))
    pageWith(remove)
    fireEvent.click(screen.getAllByRole('button', { name: /删除群聊/ })[0] as HTMLElement)
    fireEvent.click(screen.getByRole('button', { name: '删除' }))
    await waitFor(() => { expect(remove).toHaveBeenCalledWith({ room: 'room-1' }) })
    await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
    // The page opens the chat after the deleted one instead of an empty pane.
    await waitFor(() => { expect(screen.getByRole('heading', { name: '出海调研' })).toBeTruthy() })
  })

  it('keeps the chat and explains why the provider refused', async () => {
    const remove = vi.fn(async () => ({
      ok: false as const,
      error: new RemoteError('room/busy', 'room "room-1" is running', { room: 'room-1', reason: 'running' }),
    }))
    pageWith(remove)
    fireEvent.click(screen.getAllByRole('button', { name: /删除群聊/ })[0] as HTMLElement)
    fireEvent.click(screen.getByRole('button', { name: '删除' }))
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toContain('群聊里有成员正在执行任务') })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('heading', { name: '竞品周报' })).toBeTruthy()
  })

  it('cancels without deleting anything', () => {
    const remove = vi.fn(async () => ({ ok: true as const, value: undefined }))
    pageWith(remove)
    fireEvent.click(screen.getAllByRole('button', { name: /删除群聊/ })[0] as HTMLElement)
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(remove).not.toHaveBeenCalled()
  })
})
