/**
 * The persistence failures a room member's Session resume can reject with, in
 * the shape the contract names them: an absent Session is
 * `SessionPersistenceNotFoundError`, everything else is a real failure the room
 * must report rather than fall back from.
 */

/**
 * Build the absence failure `SessionPersistence.open` throws for an unstored
 * Session.
 * @param sessionId - the identity nothing is stored under.
 * @returns the typed failure, carrying the contract's class name.
 */
export function missingStoredSession(sessionId = 'room-member'): Error {
  const error = new Error(`session "${sessionId}" not found`)
  error.name = 'SessionPersistenceNotFoundError'
  return error
}

/**
 * Build a resume failure that is not an absent Session.
 * @param detail - the reason resume failed.
 * @returns the failure.
 */
export function resumeFailure(detail = 'setup failed'): Error {
  return new Error(detail)
}

/**
 * Build a fake agent Session that records what the room appends to it.
 * @param events - list that receives each append and its surface intent.
 * @returns the Session-shaped fake.
 */
export function fakeAgentSession(events: unknown[] = []): { id: string; append: (...args: unknown[]) => unknown } {
  let seq = 1
  return {
    id: 'agent-1',
    append: (...args: unknown[]) => {
      events.push(args)
      const event = { seq: seq++, type: args[0], data: args[1] }
      seq += 1
      return event
    },
  }
}
