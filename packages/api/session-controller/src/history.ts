/** Shared Session history pagination, address validation and wire conversion. */

import type { TextBlock } from '@tomato/llm'
import {
  isAppendSurfaceEvent,
  SessionLogOffset,
} from '@tomato/session'
import type {
  SessionEvent,
  SessionHeader,
  SessionId,
  SessionLogOffset as SessionLogOffsetType,
  SessionSeqCursor,
} from '@tomato/session'
import type { SessionObservation } from '@tomato/session-query'
import type {} from '@tomato/subagent'
import { RemoteError } from '@tomato/typert-protocol'
import type {
  SessionAddress,
  SessionEventEntry,
  SessionHistoryRecord,
  SessionHistoryView,
  SessionPageRequest,
  SessionWireEvent,
} from './types.ts'

/** Message budget applied when a history request omits `maxMessages`. */
export const DEFAULT_MAX_MESSAGES = 50
const MESSAGE_TYPES = new Set(['user/message', 'assistant/message'])

/**
 * Reject an invalid message budget or turn window.
 * @param request - history window fields.
 */
export function validateHistoryWindow(request: Pick<SessionPageRequest, 'maxMessages' | 'turnWindow'>): void {
  if (request.maxMessages !== undefined
    && (!Number.isSafeInteger(request.maxMessages) || request.maxMessages <= 0)) {
    throw new RemoteError('gateway/bad-request', 'maxMessages must be a positive safe integer', {})
  }
  const window = request.turnWindow
  if (window !== undefined) {
    if (!Number.isSafeInteger(window.minMessages) || window.minMessages <= 0
      || window.minMessages > (request.maxMessages ?? DEFAULT_MAX_MESSAGES)) {
      throw new RemoteError('gateway/bad-request', 'turnWindow.minMessages must be a positive safe integer no greater than maxMessages', {})
    }
    if (!Number.isSafeInteger(window.minTurns) || window.minTurns <= 0) {
      throw new RemoteError('gateway/bad-request', 'turnWindow.minTurns must be a positive safe integer', {})
    }
  }
}

/**
 * Select the Session whose log an address names.
 * @param address - ordinary Session or direct-subagent address.
 * @returns the Session whose log the address reads.
 */
export function addressId(address: SessionAddress): SessionId {
  return address.kind === 'session' ? address.sessionId : address.childSessionId
}

/**
 * Reject an address that does not match the observed Session.
 * @param address - ordinary Session or direct-subagent address.
 * @param header - observed Session header.
 * @param inheritedEventCount - observed fork-inherited event count.
 * @param projections - observed projections; subagent addresses require them.
 */
export function validateAddress(
  address: SessionAddress,
  header: SessionHeader,
  inheritedEventCount: SessionLogOffsetType,
  projections: SessionObservation['projections'],
): void {
  if (address.kind === 'session') {
    if (header.origin === 'subagent') {
      throw new RemoteError('session/agent-busy', 'subagent Sessions require their durable parent address', {
        reason: 'use subagent delivery for this child session',
      })
    }
    return
  }
  if (header.origin !== 'subagent' || header.parentSession !== address.parentSessionId) {
    throw new RemoteError('subagent/unauthorized', 'subagent does not belong to the supplied parent', {
      childSessionId: address.childSessionId,
    })
  }
  const identity = projections?.values.subagent
  if (identity === null) {
    throw new RemoteError('subagent/catalog-diagnostic', 'subagent descriptor is corrupt', {
      parentSessionId: address.parentSessionId,
      childSessionId: address.childSessionId,
      reason: 'corrupt',
    })
  }
  if (identity === undefined || identity.seq < inheritedEventCount) {
    throw new RemoteError('subagent/catalog-diagnostic', 'subagent descriptor is unavailable', {
      parentSessionId: address.parentSessionId,
      childSessionId: address.childSessionId,
      reason: 'unsupported',
    })
  }
  if (address.mode !== 'unknown' && identity.mode !== address.mode) {
    throw new RemoteError('subagent/unauthorized', 'subagent mode does not match the supplied address', {
      childSessionId: address.childSessionId,
    })
  }
}

/**
 * Reject a missing Session using its address-specific error.
 * @param address - ordinary Session or direct-subagent address.
 * @returns never; this operation always throws.
 * @throws RemoteError `session/not-found` or `subagent/not-found`.
 */
export function rejectNotFound(address: SessionAddress): never {
  if (address.kind === 'session') {
    throw new RemoteError('session/not-found', `session "${address.sessionId}" not found`, { sessionId: address.sessionId })
  }
  throw new RemoteError('subagent/not-found', 'subagent is unavailable', {
    parentSessionId: address.parentSessionId,
    childSessionId: address.childSessionId,
  })
}

/**
 * Cut one message-aligned backwards page from a contiguous event prefix.
 * @param events - contiguous events starting at seq 0.
 * @param beforeSeq - exclusive upper offset of an older page.
 * @param maxMessages - message budget.
 * @param throughSeq - inclusive log cut.
 * @param turnWindow - optional turn-boundary stop rule.
 * @returns the page events and whether older events remain.
 */
export function paginate(
  events: readonly SessionEvent[],
  beforeSeq: SessionLogOffsetType | undefined,
  maxMessages: number,
  throughSeq: SessionSeqCursor,
  turnWindow?: SessionPageRequest['turnWindow'],
): { readonly events: SessionEvent[]; readonly hasMore: boolean } {
  const end = SessionLogOffset(Math.min(throughSeq + 1, beforeSeq ?? throughSeq + 1))
  let count = 0
  let turns = 0
  let cut = SessionLogOffset(0)
  for (let index = end - 1; index >= 0; index--) {
    const event = events[index] as SessionEvent
    if (turnWindow !== undefined && event.type === 'turn/start') {
      turns++
      if (count >= turnWindow.minMessages && turns >= turnWindow.minTurns) {
        cut = SessionLogOffset(index)
        break
      }
    }
    if (!MESSAGE_TYPES.has(event.type) || !isAppendSurfaceEvent(event)) continue
    count++
    const sources = event.sourceEventSeqs
    let groupStart = event.seq
    if (sources !== undefined) {
      for (const source of sources) {
        if (source < groupStart) groupStart = source
      }
    }
    if (count >= maxMessages) {
      cut = SessionLogOffset(groupStart)
      break
    }
  }
  return { events: events.slice(cut, end), hasMore: cut > 0 }
}

/**
 * Convert a committed event to its wire entry.
 * @param event - committed Session event.
 * @returns the wire event entry.
 */
export function entryFor(event: SessionEvent): SessionEventEntry {
  return {
    type: 'event',
    // Session.append validates and freezes event data as JSON before publication.
    event: event as unknown as SessionWireEvent,
  }
}

/**
 * Encode one bounded logical page without changing its pagination cut.
 * @param events - page events.
 * @param view - reader's projection of each event; an omitted view delivers every event in full.
 * @returns the wire records, without the events the view drops.
 */
export function pageRecords(
  events: readonly SessionEvent[], view?: SessionHistoryView,
): SessionHistoryRecord[] {
  const records: SessionHistoryRecord[] = []
  for (const event of events) {
    const entry = viewEntry(event, view)
    if (entry !== undefined) records.push(entry)
  }
  return records
}

/**
 * Event types the conversation view delivers unchanged: the Turn structure,
 * and the Session's own settings and deliveries a reader keeps in step.
 */
const CONVERSATION_FACT_TYPES: ReadonlySet<string> = new Set([
  'turn/start', 'turn/end', 'permission/preset', 'model/selection', 'working-directory/change',
  'deliverables/presented',
])

/**
 * Convert a committed event to the wire entry one reader's view draws.
 * @param event - committed Session event.
 * @param view - the reader's projection; an omitted view delivers the event in full.
 * @returns the wire entry, or undefined when the view has no use for the event.
 */
export function viewEntry(
  event: SessionEvent, view: SessionHistoryView | undefined,
): SessionEventEntry | undefined {
  return view === undefined ? entryFor(event) : conversationEntry(event)
}

/**
 * The conversation view of one event: the person's words, the visible text of
 * an Assistant message, the name of a tool, or a conversation fact.
 * @param event - committed Session event.
 * @returns the wire entry, or undefined for context the model consumed and
 *   machinery behind a step.
 */
function conversationEntry(event: SessionEvent): SessionEventEntry | undefined {
  if (CONVERSATION_FACT_TYPES.has(event.type)) return entryFor(event)
  switch (event.type) {
    case 'user/message':
      return event.data.source.kind === 'user' ? entryFor(event) : undefined
    case 'assistant/message':
      return assistantTextEntry(event)
    case 'tool/call': {
      // The call id only pairs a call with its result, which this view drops.
      const { turn, step, name } = event.data
      return { type: 'event', event: { ...entryFor(event).event, data: { turn, step, name } } }
    }
    default:
      return undefined
  }
}

/**
 * The visible text of one Assistant message, without reasoning, tool calls, and
 * the adapter state a replay needs.
 * @param event - committed `assistant/message`.
 * @returns the wire entry, or undefined when the message says nothing visible.
 */
function assistantTextEntry(event: SessionEvent<'assistant/message'>): SessionEventEntry | undefined {
  const { turn, step, message, usage, interrupted } = event.data
  const content = message.content.filter((block): block is TextBlock => block.type === 'text')
  if (content.length === 0) return undefined
  const { provider, model } = message.source
  return {
    type: 'event',
    event: {
      ...entryFor(event).event,
      data: {
        turn,
        step,
        message: {
          id: message.id,
          role: message.role,
          content: content.map(block => ({ type: block.type, text: block.text })),
          source: { kind: message.source.kind, provider, model },
        },
        ...(usage === undefined ? {} : { usage: { ...usage } }),
        ...(interrupted === undefined ? {} : { interrupted }),
      },
    },
  }
}
