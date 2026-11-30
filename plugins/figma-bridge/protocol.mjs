/**
 * Envelope constants and builders shared by the relay and its tests.
 * @module figma-bridge/protocol
 */

/** Wire version for every relay↔plugin envelope. */
export const PROTOCOL_VERSION = 1

/** Default loopback port; the Dev Mode MCP server owns 3845. */
export const DEFAULT_PORT = 3846

/** Closed set of envelope error codes. */
export const ERROR_CODES = Object.freeze([
  'UNAUTHENTICATED',
  'NOT_BOUND',
  'NODE_NOT_FOUND',
  'CAPABILITY_MISSING',
  'FONT_UNAVAILABLE',
  'VARIABLE_CONFLICT',
  'PLAN_LIMIT',
  'TIMEOUT',
  'CANCELLED',
  'PLUGIN_DISCONNECTED',
  'INTERNAL',
])

let sequence = 0

/**
 * Mint a sortable request id without a dependency.
 * @returns {string} timestamp, counter, and random suffix.
 */
export function makeId() {
  sequence = (sequence + 1) % 1296
  const time = Date.now().toString(36)
  const counter = sequence.toString(36).padStart(2, '0')
  const random = Math.random().toString(36).slice(2, 6)
  return `${time}${counter}${random}`
}

/**
 * Build a success envelope.
 * @param {string} id - request id being answered.
 * @param {object} [result] - op result.
 * @param {string[]} [warnings] - non-fatal notes.
 * @returns {object} success envelope.
 */
export function ok(id, result = {}, warnings = []) {
  return { v: PROTOCOL_VERSION, id, ok: true, result, warnings }
}

/**
 * Build a failure envelope.
 * @param {string} id - request id being answered.
 * @param {string} code - one of {@link ERROR_CODES}.
 * @param {string} message - human-readable cause.
 * @param {object} [detail] - structured context such as the offending path.
 * @returns {object} failure envelope.
 */
export function fail(id, code, message, detail) {
  return {
    v: PROTOCOL_VERSION,
    id,
    ok: false,
    error: { code, message, retryable: false, ...(detail === undefined ? {} : { detail }) },
  }
}

/**
 * Test whether a parsed message is a well-formed request envelope.
 * @param {unknown} value - parsed JSON value.
 * @returns {boolean} true when the message can be dispatched.
 */
export function isEnvelope(value) {
  return Boolean(value)
    && typeof value === 'object'
    && value.v === PROTOCOL_VERSION
    && typeof value.id === 'string'
    && typeof value.op === 'string'
}

/** Typed protocol failure carried across the relay. */
export class BridgeError extends Error {
  /**
   * @param {string} code - one of {@link ERROR_CODES}.
   * @param {string} message - human-readable cause.
   * @param {object} [detail] - structured context.
   */
  constructor(code, message, detail) {
    super(message)
    this.name = 'BridgeError'
    this.code = code
    this.detail = detail
  }
}