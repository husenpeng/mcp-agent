import { describe, expect, it } from 'vitest'
import { emptyRobotSpec } from '@tomato/experimental-robot'
import type { RobotSpec } from '@tomato/experimental-robot'
import { memoryEnabled } from '../src/composition.ts'

/** A specification published before the memory switch existed. */
function legacy(): RobotSpec {
  return { ...emptyRobotSpec(), memory: { read: [], write: [], recall: 'none' } }
}

describe('robot memory default', () => {
  it('keeps memory on for a new specification', () => {
    expect(memoryEnabled(emptyRobotSpec())).toBe(true)
  })

  it('keeps memory on for a specification published before the switch', () => {
    expect(memoryEnabled(legacy())).toBe(true)
  })

  it('turns memory off only when the specification says so', () => {
    expect(memoryEnabled({
      ...emptyRobotSpec(),
      memory: { enabled: false, read: [], write: [], recall: 'none' },
    })).toBe(false)
  })
})
