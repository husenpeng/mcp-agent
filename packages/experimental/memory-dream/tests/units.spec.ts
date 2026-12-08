/** Unit planning: the window is cut before the agent runs. */
import { describe, expect, it } from 'vitest'
import { LOCAL_MEMORY_OWNER, provisionalProjectId } from '@tomato/experimental-memory'
import type { EpisodeRecord } from '@tomato/experimental-memory'
import { estimateTokens, planUnit } from '../src/units.ts'

function episode(createdAt: number, title = 'summary', narrative = 'done'): EpisodeRecord {
  return {
    id: `episode-${String(createdAt)}` as EpisodeRecord['id'],
    owner: LOCAL_MEMORY_OWNER,
    scope: { kind: 'project', workspaceId: provisionalProjectId('/work/a'), path: '/work/a' },
    kind: 'summary',
    type: 'summary',
    title,
    narrative,
    facts: [],
    concepts: [],
    filesRead: [],
    filesModified: [],
    fingerprint: `fp-${String(createdAt)}`,
    source: { sessionId: 'session-1' as EpisodeRecord['source']['sessionId'] },
    createdAt,
    updatedAt: createdAt,
  }
}

describe('planUnit', () => {
  it('takes only episodes newer than the watermark and stops at the count limit', () => {
    const episodes = [episode(1_000), episode(2_000), episode(3_000), episode(4_000)]
    const unit = planUnit(episodes, 2_500, { maxEpisodes: 1, maxTokens: 8_000 })
    expect(unit.episodes.map(record => record.createdAt)).toEqual([3_000])
    expect(unit.nextWatermark).toBe(3_000)
    expect(unit.remaining).toBe(1)
  })

  it('stops before a unit would exceed the estimated token limit', () => {
    const long = 'x'.repeat(20_000)
    const unit = planUnit([episode(1_000, 'a', long)], 0, { maxEpisodes: 12, maxTokens: 4_000 })
    // The first episode always fits, so a single oversized record cannot stall the
    // window forever; the next one would push the unit over the estimate.
    expect(unit.episodes).toHaveLength(1)
    const capped = planUnit([episode(1_000, 'a', long), episode(2_000, 'b', long)], 0, { maxEpisodes: 12, maxTokens: 8_000 })
    expect(capped.episodes).toHaveLength(1)
    expect(capped.remaining).toBe(1)
  })

  it('keeps the previous watermark when nothing is waiting', () => {
    const unit = planUnit([episode(1_000)], 5_000)
    expect(unit.episodes).toEqual([])
    expect(unit.nextWatermark).toBe(5_000)
    expect(unit.remaining).toBe(0)
  })

  it('estimates tokens from characters', () => {
    expect(estimateTokens('abcd')).toBe(1)
    expect(estimateTokens('abcde')).toBe(2)
  })
})
