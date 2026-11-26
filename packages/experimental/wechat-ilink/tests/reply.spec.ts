import { describe, expect, it } from 'vitest'
import { approvalNotice, emptyTurnNotice, splitReply } from '../src/reply.ts'

describe('splitReply', () => {
  it('returns nothing to send for blank text', () => {
    expect(splitReply('   \n\n ')).toEqual([])
  })

  it('keeps short text in one message', () => {
    expect(splitReply('  short answer  ')).toEqual(['short answer'])
  })

  it('splits at a paragraph break before the limit', () => {
    const text = `${'a'.repeat(30)}\n\n${'b'.repeat(30)}`
    expect(splitReply(text, 40)).toEqual(['a'.repeat(30), 'b'.repeat(30)])
  })

  it('falls back to a line break, then a space, then the hard limit', () => {
    expect(splitReply(`${'a'.repeat(30)}\n${'b'.repeat(30)}`, 40)).toEqual(['a'.repeat(30), 'b'.repeat(30)])
    expect(splitReply(`${'a'.repeat(30)} ${'b'.repeat(30)}`, 40)).toEqual(['a'.repeat(30), 'b'.repeat(30)])
    expect(splitReply('x'.repeat(45), 20)).toEqual(['x'.repeat(20), 'x'.repeat(20), 'x'.repeat(5)])
  })

  it('never drops content across many splits', () => {
    const words = Array.from({ length: 200 }, (_, index) => `w${index}`).join(' ')
    const joined = splitReply(words, 50).join(' ')
    expect(joined).toBe(words)
  })

  it('rejects an unusable limit', () => {
    expect(() => splitReply('text', 0)).toThrow(RangeError)
  })
})

describe('notices', () => {
  it('names the blocked tool and points at the app', () => {
    const notice = approvalNotice('shell')
    expect(notice).toContain('操作：shell')
    expect(notice).toContain('应用')
  })

  it('keeps an excerpt of a very long tool name', () => {
    expect(approvalNotice('t'.repeat(500)).length).toBeLessThan(300)
  })

  it('explains an empty turn with its end kind', () => {
    expect(emptyTurnNotice('aborted')).toContain('aborted')
    expect(emptyTurnNotice(undefined)).not.toContain('（')
  })
})
