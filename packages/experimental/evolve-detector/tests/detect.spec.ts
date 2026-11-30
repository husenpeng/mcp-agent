/** Unresolved-failure grouping and per-turn skill aggregation rules. */
import { describe, expect, it } from 'vitest'
import { scanUnresolved } from '@tomato/evolve-detector/src/detect.ts'
import { aggregateTurn, totalsOf } from '@tomato/evolve-detector/src/stats.ts'
import type { DetectorCall } from '@tomato/evolve-detector/src/types.ts'

const call = (tool: string, target: string, failed: boolean, signature = `code:${tool.toUpperCase()}_ERR`): DetectorCall => ({
  tool, target, failed, signature: failed ? signature : '', message: failed ? `${tool} broke on ${target}` : '',
})

describe('scanUnresolved', () => {
  it('reports a signature that reached the threshold and never succeeded on its targets', () => {
    const scan = scanUnresolved([
      call('fill', 'uid=1', true), call('fill', 'uid=2', true),
    ], 2, 20)
    expect(scan.capped).toBe(false)
    expect(scan.unresolved).toHaveLength(1)
    expect(scan.unresolved[0]).toMatchObject({ tool: 'fill', count: 2, targets: ['uid=1', 'uid=2'], lastMessage: 'fill broke on uid=2' })
  })

  it('drops a signature below the threshold', () => {
    expect(scanUnresolved([call('fill', 'a', true)], 2, 20).unresolved).toEqual([])
    expect(scanUnresolved([call('fill', 'a', true)], 1, 20).unresolved).toHaveLength(1)
  })

  it('treats any tool succeeding on a target as that target resolved, not only the same tool', () => {
    const scan = scanUnresolved([
      call('fill', 'a', true), call('fill', 'a', true), call('evaluate_script', 'a', false),
    ], 2, 20)
    expect(scan.unresolved).toEqual([])
  })

  it('keeps a signature unresolved while any of its targets never succeeded', () => {
    const scan = scanUnresolved([
      call('fill', 'a', true), call('fill', 'b', true), call('fill', 'a', false),
    ], 2, 20)
    expect(scan.unresolved).toHaveLength(1)
    expect(scan.unresolved[0]?.targets).toEqual(['a', 'b'])
  })

  it('separates signatures by id and orders groups by their newest failure', () => {
    const scan = scanUnresolved([
      call('edit', 'a', true, 'code:E1'), call('edit', 'a', true, 'code:E1'),
      call('read', 'b', true, 'code:R1'), call('read', 'b', true, 'code:R1'),
    ], 2, 20)
    expect(scan.unresolved.map(group => group.signature)).toEqual(['code:R1', 'code:E1'])
  })

  it('drops the oldest groups past the cap and says so', () => {
    const calls: DetectorCall[] = []
    for (let index = 0; index < 5; index += 1) calls.push(call('t', `a${index}`, true, `code:S${index}`), call('t', `a${index}`, true, `code:S${index}`))
    const scan = scanUnresolved(calls, 2, 3)
    expect(scan.capped).toBe(true)
    expect(scan.unresolved.map(group => group.signature)).toEqual(['code:S4', 'code:S3', 'code:S2'])
  })

  it('floors a non-integer or sub-one threshold to one failure', () => {
    expect(scanUnresolved([call('x', 'a', true)], 0.4, 20).unresolved).toHaveLength(1)
  })

  it('returns nothing for an empty or all-success sequence', () => {
    expect(scanUnresolved([], 2, 20)).toEqual({ unresolved: [], capped: false })
    expect(scanUnresolved([call('a', 'x', false), call('b', 'y', false)], 2, 20).unresolved).toEqual([])
  })
})

describe('aggregateTurn', () => {
  const loads = [
    { skill: 'alpha', sessionId: 's1', turn: 1, index: 1 },
    { skill: 'beta', sessionId: 's1', turn: 1, index: 3 },
  ]
  const calls = [
    { index: 0, failed: false },
    { index: 1, failed: true },
    { index: 2, failed: false },
    { index: 3, failed: true },
    { index: 4, failed: true },
  ]

  it('counts for each skill only the calls after its own load, excluding the load call', () => {
    const outcomes = aggregateTurn(loads, calls, false)
    expect(outcomes[0]).toMatchObject({ skill: 'alpha', toolCalls: 3, failures: 2, aborted: false })
    expect(outcomes[1]).toMatchObject({ skill: 'beta', toolCalls: 1, failures: 1, aborted: false })
  })

  it('marks every outcome of an aborted turn', () => {
    expect(aggregateTurn(loads, calls, true).every(outcome => outcome.aborted)).toBe(true)
  })

  it('produces nothing for a turn without loads', () => {
    expect(aggregateTurn([], calls, false)).toEqual([])
  })
})

describe('totalsOf', () => {
  it('sums loads, calls, failures, and aborts per skill across turns', () => {
    const totals = totalsOf([
      { skill: 'alpha', sessionId: 's1', turn: 1, toolCalls: 2, failures: 1, aborted: false },
      { skill: 'alpha', sessionId: 's1', turn: 2, toolCalls: 3, failures: 0, aborted: true },
      { skill: 'beta', sessionId: 's1', turn: 2, toolCalls: 1, failures: 1, aborted: false },
    ])
    expect(totals.get('alpha')).toEqual({ loads: 2, toolCalls: 5, failures: 1, aborted: 1 })
    expect(totals.get('beta')).toEqual({ loads: 1, toolCalls: 1, failures: 1, aborted: 0 })
  })

  it('returns an empty map for no rows', () => {
    expect(totalsOf([]).size).toBe(0)
  })
})
