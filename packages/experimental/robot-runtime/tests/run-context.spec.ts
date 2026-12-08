/** A new robot run reads its own finished runs back as context. */
import { describe, expect, it } from 'vitest'
import { brandString } from '@tomato/branded'
import type { RobotId, RobotSpecId, Run, RunId } from '@tomato/experimental-robot'
import { recentRunContext } from '../src/index.ts'

function run(id: string, state: Run['state'], overrides: Partial<Run> = {}): Run {
  return {
    id: brandString<RunId>(id),
    robot: brandString<RobotId>('robot-a'),
    spec: { spec: brandString<RobotSpecId>('spec-a'), revision: 1 },
    state,
    input: { message: 'crawl the site' },
    startedAt: 1_000,
    ...overrides,
  }
}

const current = run('run-current', 'running', { startedAt: 9_000 })

describe('recent run context', () => {
  it('summarizes the newest finished runs and excludes the run that is starting', () => {
    const text = recentRunContext([
      run('run-1', 'succeeded', { endedAt: 2_000, output: 'saved 3 new pages' }),
      run('run-2', 'failed', { endedAt: 3_000, error: 'site unreachable' }),
      current,
    ], current)
    expect(text).toContain('saved 3 new pages')
    expect(text).toContain('site unreachable')
    expect(text).toContain('Continue from what these runs already established')
    expect(text).not.toContain('run-current')
  })

  it('returns nothing when the robot has no finished run', () => {
    expect(recentRunContext([current], current)).toBe('')
  })
})
