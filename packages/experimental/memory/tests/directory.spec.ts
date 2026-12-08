/** Pure directory rendering: summaries, ordering, byte budgets, and the Markdown export. */
import { describe, expect, it } from 'vitest'
import {
  DIRECTORY_SUMMARY_CHARS, MemoryId, directoryEntries, memoryRecordSchema, orderDirectory, renderDirectoryLine, renderDirectoryMarkdown,
} from '@tomato/experimental-memory'
import type { MemoryRecord } from '@tomato/experimental-memory'

const NOW = 1_700_000_000_000

/** One active workspace record with the given statement. */
function record(value: string, overrides: Partial<MemoryRecord> = {}): MemoryRecord {
  const stored = memoryRecordSchema.parse({
    id: 'memory-1',
    owner: 'local',
    scope: { kind: 'workspace', workspaceId: 'ws-a', path: '/work/a' },
    kind: 'preference',
    entity: 'user',
    key: 'email-tone',
    value,
    status: 'active',
    pinned: false,
    createdAt: NOW,
    updatedAt: NOW,
    source: { sessionId: 'session-1' },
  })
  return { ...stored, ...overrides }
}

describe('memory directory', () => {
  it('quotes the first sentence of a statement and bounds it to forty characters', () => {
    expect(renderDirectoryLine(record('Short and direct'))).toBe('user / email-tone — Short and direct')
    expect(renderDirectoryLine(record('用中文写报告。其余不翻译。'))).toBe('user / email-tone — 用中文写报告。')
    expect(renderDirectoryLine(record('Ship it! Then rest. '))).toBe('user / email-tone — Ship it!')
    expect(renderDirectoryLine(record('First line\nSecond line'))).toBe('user / email-tone — First line')
    expect(renderDirectoryLine(record('\nAfter a leading newline'))).toBe('user / email-tone — After a leading newline')
    expect(renderDirectoryLine(record('  spaced   out   words  '))).toBe('user / email-tone — spaced out words')
    // A statement that opens with a terminator has no first sentence, so the whole statement is summarized.
    expect(renderDirectoryLine(record('！leading mark'))).toBe('user / email-tone — ！leading mark')
    const long = 'x'.repeat(DIRECTORY_SUMMARY_CHARS + 3)
    expect(renderDirectoryLine(record(long))).toBe(`user / email-tone — ${'x'.repeat(DIRECTORY_SUMMARY_CHARS)}…`)
    expect(renderDirectoryLine(record(`${'y'.repeat(45)}。tail`))).toBe(`user / email-tone — ${'y'.repeat(DIRECTORY_SUMMARY_CHARS)}…`)
  })

  it('orders pinned records first, then by value, then by newest update, then by identity', () => {
    const pinned = record('A pinned fact', { id: MemoryId('memory-p'), pinned: true, kind: 'fact', updatedAt: NOW - 5000 })
    const rule = record('A firm rule', { id: MemoryId('memory-r'), kind: 'constraint', updatedAt: NOW })
    const olderRule = record('An older rule', { id: MemoryId('memory-o'), kind: 'constraint', updatedAt: NOW - 1000 })
    const fact = record('A plain fact', { id: MemoryId('memory-f'), kind: 'fact', updatedAt: NOW })
    const tie = record('Another plain fact', { id: MemoryId('memory-a'), kind: 'fact', updatedAt: NOW })
    const ordered = orderDirectory([fact, tie, rule, pinned, olderRule], () => 0, NOW)
    expect(ordered.map(entry => entry.id)).toEqual(['memory-p', 'memory-r', 'memory-o', 'memory-a', 'memory-f'])
    // Structural neighbours raise a record's value above a newer equal-kind record.
    expect(orderDirectory([rule, fact], entry => entry.id === 'memory-f' ? 5 : 0, NOW).map(entry => entry.id)).toEqual(['memory-f', 'memory-r'])
  })

  it('adds rows while their lines fit the byte budget', () => {
    const first = record('Short', { id: MemoryId('memory-1') })
    const second = record('é'.repeat(20), { id: MemoryId('memory-2') })
    const third = record('Never reached', { id: MemoryId('memory-3') })
    const firstBytes = Buffer.byteLength(renderDirectoryLine(first), 'utf8')
    const secondBytes = Buffer.byteLength(renderDirectoryLine(second), 'utf8')
    expect(directoryEntries([first, second, third], firstBytes + secondBytes)).toEqual([
      { id: MemoryId('memory-1'), line: renderDirectoryLine(first) },
      { id: MemoryId('memory-2'), line: renderDirectoryLine(second) },
    ])
    // A row that would exceed the budget stops the list, and the rows after it are dropped too.
    expect(directoryEntries([first, second, third], firstBytes + secondBytes - 1)).toEqual([{ id: MemoryId('memory-1'), line: renderDirectoryLine(first) }])
    expect(directoryEntries([], 10)).toEqual([])
  })

  it('renders one Markdown section per group with ids and update dates', () => {
    const profile = record('Profile statement', { id: MemoryId('memory-1'), scope: { kind: 'profile' } })
    const text = renderDirectoryMarkdown([
      { title: 'Profile', records: [profile] },
      { title: 'Workspace', records: [] },
    ])
    expect(text).toBe([
      '# Memory directory',
      '## Profile',
      `- user / email-tone — Profile statement (\`memory-1\`, updated ${new Date(NOW).toISOString().slice(0, 10)})`,
      '## Workspace',
      '(none)',
    ].join('\n\n'))
    expect(renderDirectoryMarkdown([])).toBe('# Memory directory')
  })
})
