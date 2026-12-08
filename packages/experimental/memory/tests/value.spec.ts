/** Deterministic value scores of stored records and episodes. */
import { describe, expect, it } from 'vitest'
import {
  MemoryId, episodeRecordSchema, episodeValue, isDerivedKey, memoryRecordSchema, recordValue,
} from '@tomato/experimental-memory'
import type { EpisodeRecord, MemoryRecord } from '@tomato/experimental-memory'
import { SessionId, SessionSeq } from '@tomato/session/types'

const NOW = 1_700_000_000_000
const DAY = 86_400_000

/** One stored record with every scored field at its baseline. */
function record(overrides: Partial<MemoryRecord> = {}): MemoryRecord {
  const stored = memoryRecordSchema.parse({
    id: 'memory-1',
    owner: 'local',
    scope: { kind: 'workspace', workspaceId: 'ws-a', path: '/work/a' },
    kind: 'preference',
    entity: 'user',
    key: 'email-tone',
    value: 'Short and direct',
    status: 'active',
    pinned: false,
    createdAt: NOW,
    updatedAt: NOW,
    source: { sessionId: 'session-1' },
  })
  return { ...stored, ...overrides }
}

/** One stored episode with every scored field at its baseline. */
function episode(overrides: Partial<EpisodeRecord> = {}): EpisodeRecord {
  const stored = episodeRecordSchema.parse({
    id: 'episode-1',
    owner: 'local',
    scope: { kind: 'project', workspaceId: 'ws-a', path: '/work/a' },
    kind: 'observation',
    type: 'command',
    title: 'bash: pnpm run test',
    narrative: 'Ran the suite.',
    facts: [],
    concepts: [],
    filesRead: [],
    filesModified: [],
    fingerprint: 'fp-1',
    source: { sessionId: 'session-1' },
    createdAt: NOW,
    updatedAt: NOW,
  })
  return { ...stored, ...overrides }
}

/** Score one record at the baseline clock with the given usage. */
function value(input: Partial<Parameters<typeof recordValue>[0]> & { record?: MemoryRecord } = {}): number {
  return recordValue({
    record: input.record ?? record(),
    relatedCount: input.relatedCount ?? 0,
    now: input.now ?? NOW,
  })
}

/** Score one episode at the baseline clock with the given usage. */
function episodeScore(input: Partial<Parameters<typeof episodeValue>[0]> & { episode?: EpisodeRecord } = {}): number {
  return episodeValue({
    episode: input.episode ?? episode(),
    hits: input.hits ?? 0,
    lastUsedAt: input.lastUsedAt ?? 0,
    now: input.now ?? NOW,
  })
}

describe('recordValue', () => {
  it('sums the status, kind, evidence, and recency terms of an active record', () => {
    // active 40 + preference 8 + evidence 1 × 3 + fresh recency 12
    expect(value()).toBe(63)
  })

  it('ranks an active record above a fresh candidate of the same statement', () => {
    const candidate = value({ record: record({ status: 'candidate' }) })
    expect(candidate).toBe(23)
    expect(value()).toBeGreaterThan(candidate)
  })

  it('adds the pinned and profile terms', () => {
    expect(value({ record: record({ pinned: true }) })).toBe(88)
    expect(value({ record: record({ scope: { kind: 'profile' } }) })).toBe(73)
  })

  it('ranks a rule above a decision, a preference, and a fact', () => {
    expect(value({ record: record({ kind: 'constraint' }) })).toBe(67)
    expect(value({ record: record({ kind: 'decision' }) })).toBe(64)
    expect(value({ record: record({ kind: 'preference' }) })).toBe(63)
    expect(value({ record: record({ kind: 'fact' }) })).toBe(60)
  })

  it('caps the evidence term at five statements', () => {
    expect(value({ record: record({ evidence: 2 }) })).toBe(66)
    expect(value({ record: record({ evidence: 5 }) })).toBe(75)
    expect(value({ record: record({ evidence: 50 }) })).toBe(75)
  })

  it('adds the quote-verified term only for a quoted write', () => {
    expect(value({
      record: record({ source: { sessionId: SessionId('session-1'), userMessageSeq: SessionSeq(7) } }),
    })).toBe(71)
    expect(value({
      record: record({ source: { sessionId: SessionId('session-1'), userMessageSeq: SessionSeq(0) } }),
    })).toBe(71)
  })

  it('caps the relatedness term at five neighbours', () => {
    expect(value({ relatedCount: 2 })).toBe(67)
    expect(value({ relatedCount: 5 })).toBe(73)
    expect(value({ relatedCount: 40 })).toBe(73)
    expect(value({ relatedCount: -3 })).toBe(63)
  })

  it('decays recency to zero after thirty days', () => {
    expect(value({ record: record({ updatedAt: NOW - 10 * DAY }) })).toBe(59)
    expect(value({ record: record({ updatedAt: NOW - 30 * DAY }) })).toBe(51)
    expect(value({ record: record({ updatedAt: NOW - 400 * DAY }) })).toBe(51)
    // A clock behind the update time never subtracts points.
    expect(value({ now: NOW - 5 * DAY })).toBe(63)
  })

  it('adds usage hits and a bonus for use inside fourteen days', () => {
    expect(value({ record: record({ hits: 2 }) })).toBe(69)
    expect(value({ record: record({ hits: 9 }) })).toBe(78)
    expect(value({ record: record({ lastUsedAt: NOW - DAY }) })).toBe(69)
    expect(value({ record: record({ lastUsedAt: NOW - 14 * DAY }) })).toBe(69)
    expect(value({ record: record({ lastUsedAt: NOW - 15 * DAY }) })).toBe(63)
    // Usage is read from the stored record alone; the input carries no usage fields.
    expect(Object.keys(recordValue({ record: record(), relatedCount: 0, now: NOW }))).toEqual([])


  })

  it('penalizes a derived identity and rewards a pending proposal', () => {
    expect(value({ record: record({ key: 'project-edit' }) })).toBe(63)
    expect(value({ record: record({ key: 'project/edit' }) })).toBe(48)
    expect(value({ record: record({ key: 'proposal/replace' }) })).toBe(48)
    expect(value({ record: record({ key: 'replace-abc' }) })).toBe(48)
    expect(value({ record: record({ key: 'edit-0123456789abcdef0123456789abcdef' }) })).toBe(48)
    expect(value({ record: record({ key: 'edit-0123456789abcdef' }) })).toBe(63)
    expect(value({ record: record({ status: 'candidate', proposalFor: MemoryId('memory-1') }) })).toBe(28)
  })

  it('clamps to the published range and never returns NaN', () => {
    const ceiling = value({
      record: record({
        kind: 'constraint',
        pinned: true,
        evidence: 9,
        source: { sessionId: SessionId('session-1'), userMessageSeq: SessionSeq(1) },
        scope: { kind: 'profile' },
        proposalFor: MemoryId('memory-2'),
        hits: 9,
        lastUsedAt: NOW,
      }),
      relatedCount: 9,
    })
    expect(ceiling).toBe(100)
    const floor = value({ record: record({ kind: 'fact', status: 'candidate', key: 'project/x', updatedAt: NOW - 400 * DAY }) })
    expect(floor).toBe(0)
    expect(value({ record: record({ updatedAt: Number.NaN }), now: Number.NaN })).toBe(63)
    expect(value({ record: record({ hits: Number.NaN, lastUsedAt: Number.NaN }), relatedCount: Number.NaN })).toBe(63)
  })
})

describe('episodeValue', () => {
  it('sums the kind, narrative, type, and recency terms of an observation', () => {
    // observation 15 + narrative 6 + command 4 + fresh recency 12
    expect(episodeScore()).toBe(37)
  })

  it('ranks a summary above an observation card of the same content', () => {
    expect(episodeScore({ episode: episode({ kind: 'summary', type: 'summary' }) })).toBe(64)
    expect(episodeScore({ episode: episode({ kind: 'summary', type: 'summary' }) }))
      .toBeGreaterThan(episodeScore())
  })

  it('caps the fact term at five facts', () => {
    expect(episodeScore({ episode: episode({ facts: ['a', 'b', 'c'] }) })).toBe(49)
    expect(episodeScore({ episode: episode({ facts: ['a', 'b', 'c', 'd', 'e'] }) })).toBe(57)
    expect(episodeScore({ episode: episode({ facts: Array.from({ length: 12 }, (_, index) => `f${index}`) }) })).toBe(57)
  })

  it('drops the narrative term for an empty narrative', () => {
    expect(episodeScore({ episode: episode({ narrative: '' }) })).toBe(31)
    expect(episodeScore({ episode: episode({ narrative: '   ' }) })).toBe(31)
  })

  it('adds the promoted term', () => {
    expect(episodeScore({ episode: episode({ promotedTo: MemoryId('memory-1') }) })).toBe(45)
  })

  it('weights each episode type', () => {
    expect(episodeScore({ episode: episode({ type: 'lesson' }) })).toBe(43)
    expect(episodeScore({ episode: episode({ type: 'discovery' }) })).toBe(43)
    expect(episodeScore({ episode: episode({ type: 'file-change' }) })).toBe(41)
    expect(episodeScore({ episode: episode({ type: 'summary' }) })).toBe(39)
    expect(episodeScore({ episode: episode({ type: 'failure' }) })).toBe(35)
    expect(episodeScore({ episode: episode({ type: 'command' }) })).toBe(37)
    expect(episodeScore({ episode: episode({ type: 'task' }) })).toBe(37)
  })

  it('decays recency toward zero across ninety days', () => {
    expect(episodeScore({ episode: episode({ createdAt: NOW - 30 * DAY }) })).toBe(33)
    expect(episodeScore({ episode: episode({ createdAt: NOW - 90 * DAY }) })).toBe(25)
    expect(episodeScore({ episode: episode({ createdAt: NOW - 900 * DAY }) })).toBe(25)
  })

  it('adds usage hits and clamps the total', () => {
    expect(episodeScore({ hits: 2 })).toBe(43)
    expect(episodeScore({ hits: 9 })).toBe(52)
    const ceiling = episodeScore({
      hits: 9,
      episode: episode({
        kind: 'summary', type: 'lesson', narrative: 'n', promotedTo: MemoryId('memory-1'),
        facts: Array.from({ length: 20 }, (_, index) => `f${index}`),
      }),
    })
    expect(ceiling).toBe(100)
    expect(episodeScore({ episode: episode({ createdAt: Number.NaN }), now: Number.NaN, hits: Number.NaN })).toBe(37)
  })
})

describe('isDerivedKey', () => {
  it('recognizes the derived prefixes and digest suffixes only', () => {
    expect(isDerivedKey('project/edit')).toBe(true)
    expect(isDerivedKey('proposal/replace')).toBe(true)
    expect(isDerivedKey('replace-memory')).toBe(true)
    expect(isDerivedKey('edit-0123456789abcdef0123456789abcdef')).toBe(true)
    expect(isDerivedKey('edit-0123456789abcdef')).toBe(false)
    expect(isDerivedKey('email-tone')).toBe(false)
    expect(isDerivedKey('replacement-plan')).toBe(false)
  })
})
