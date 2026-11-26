import type { RoomMemberSpec, RoomSpec } from '@tomato/api-robot-room-controller/types'

interface RoomDefaultsInput {
  readonly name: string
  readonly charter: string
  readonly members: readonly RoomMemberSpec[]
  readonly coordinator: RoomMemberSpec['id']
}

/**
 * Build a browser-submitted room specification without importing the Host provider.
 * @param input - group basics, complete member roster, and routing coordinator.
 * @returns a complete specification using the balanced room defaults.
 */
export function roomSpecWithDefaults(input: RoomDefaultsInput): RoomSpec {
  return {
    name: input.name,
    charter: input.charter,
    members: input.members,
    routing: {
      humanDefault: 'coordinator',
      coordinator: input.coordinator,
      maxFanout: Math.min(3, input.members.length - 1),
      floor: 1,
    },
    guard: {
      maxDepth: 4,
      episodeTurns: 12,
      episodeMessages: 40,
      episodeTokens: 250_000,
      wallClockMs: 20 * 60 * 1000,
      memberTurnTimeoutMs: 2 * 60 * 1000,
      memberTurnsPerMinute: 6,
      memberBurst: 3,
      maxPendingPerMember: 3,
      maxDuplicates: 2,
      pingPongLimit: 4,
      noProgressWindow: 3,
      noProgressSimilarity: 0.85,
    },
    budget: { dailyTokens: 3_000_000, softLimitRatio: 0.8 },
    context: { window: 20, messageChars: 1500, summaryChars: 1200, triggerChars: 6000 },
  }
}
