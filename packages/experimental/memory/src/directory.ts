/**
 * Read-only directory of a view's active records: one bounded line per record
 * in display order, and the Markdown export a consumer writes wherever it
 * wants. Pure over stored records and a clock; nothing here touches storage.
 * @module @tomato/experimental-memory/directory
 */

import type { MemoryId } from './types.ts'
import type { MemoryRecord } from './storage.ts'
import { recordValue } from './value.ts'

/** Most characters of a record value one directory line quotes. */
export const DIRECTORY_SUMMARY_CHARS = 40

/** Characters that end the sentence a directory line quotes; a newline ends it without being kept. */
const SENTENCE_END = /[。．.!?\n]/u

/** One directory row: the record identity and its rendered line. */
export interface DirectoryEntry {
  /** Directory row identity. */
  readonly id: MemoryId
  /** `entity / key — summary` text of the row. */
  readonly line: string
}

/** First sentence of a statement, bounded to {@link DIRECTORY_SUMMARY_CHARS}; an overrun ends with `…`. */
function summaryOf(value: string): string {
  const end = value.search(SENTENCE_END)
  const sentence = end === -1 ? value : value.slice(0, value[end] === '\n' ? end : end + 1)
  const flattened = (sentence.trim() === '' ? value : sentence).replace(/\s+/gu, ' ').trim()
  if (flattened.length <= DIRECTORY_SUMMARY_CHARS) return flattened
  return `${flattened.slice(0, DIRECTORY_SUMMARY_CHARS)}…`
}

/**
 * Render one directory line: `entity / key — <first sentence of the value>`.
 * @param record - the stored record.
 * @returns the line text.
 */
export function renderDirectoryLine(record: MemoryRecord): string {
  return `${record.entity} / ${record.key} — ${summaryOf(record.value)}`
}

/**
 * Order records for the directory: pinned first, then by descending value,
 * then newest update, then identity for a total order.
 * @param records - active records of one view.
 * @param relatedCount - neighbour count of one record inside the view.
 * @param now - epoch milliseconds the value is computed at.
 * @returns the records in directory order.
 */
export function orderDirectory(
  records: readonly MemoryRecord[],
  relatedCount: (record: MemoryRecord) => number,
  now: number,
): MemoryRecord[] {
  return records
    .map(record => ({ record, value: recordValue({ record, relatedCount: relatedCount(record), now }) }))
    .sort((left, right) => Number(right.record.pinned) - Number(left.record.pinned)
      || right.value - left.value
      || right.record.updatedAt - left.record.updatedAt
      || left.record.id.localeCompare(right.record.id))
    .map(entry => entry.record)
}

/**
 * Directory rows that fit a UTF-8 byte budget; the first row that would
 * exceed it and every row after it are left out.
 * @param records - active records of one view, in directory order.
 * @param maxChars - most UTF-8 bytes of line text the rows may carry together; `0` lists nothing.
 * @returns the rows that fit.
 */
export function directoryEntries(records: readonly MemoryRecord[], maxChars: number): DirectoryEntry[] {
  if (!Number.isFinite(maxChars) || maxChars <= 0) return []
  const entries: DirectoryEntry[] = []
  let bytes = 0
  for (const record of records) {
    const line = renderDirectoryLine(record)
    const size = Buffer.byteLength(line, 'utf8')
    if (bytes + size > maxChars) break
    bytes += size
    entries.push({ id: record.id, line })
  }
  return entries
}

/** Markdown rows of one directory section with their record identity and update date. */
export interface DirectorySection {
  /** Section heading text. */
  readonly title: string
  /** Active records of the section, in directory order. */
  readonly records: readonly MemoryRecord[]
}

/** ISO date of one update time in UTC. */
function isoDate(epoch: number): string {
  return new Date(epoch).toISOString().slice(0, 10)
}

/**
 * Render the Markdown export: one `# Memory directory` title and one `##`
 * section per group, each row carrying its line, record id, and update date.
 * @param sections - sections in output order.
 * @returns the Markdown text.
 */
export function renderDirectoryMarkdown(sections: readonly DirectorySection[]): string {
  const blocks = ['# Memory directory']
  for (const section of sections) {
    blocks.push(`## ${section.title}`)
    if (section.records.length === 0) {
      blocks.push('(none)')
      continue
    }
    blocks.push(section.records
      .map(record => `- ${renderDirectoryLine(record)} (\`${record.id}\`, updated ${isoDate(record.updatedAt)})`)
      .join('\n'))
  }
  return blocks.join('\n\n')
}
