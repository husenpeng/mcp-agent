/**
 * Strict parser for the driver's line-command protocol. One line is one
 * command; grid coordinates are integers on a 0..1000 scale over the attached
 * screenshot. Prose, numbering, markdown fences, and unknown verbs are rejected.
 * @module @tomato/cua/driver/parser
 */
import type { DriverAction, DriverParsedLine } from './types.ts'

const COORDINATE = /^\d{1,4}$/u
const INTEGER = /^-?\d{1,5}$/u
const MAX_WAIT_MS = 10_000
const MAX_COMMAND_CHARS = 4_000

const MODIFIER_ALIASES: Readonly<Record<string, string>> = {
  cmd: 'command',
  command: 'command',
  ctrl: 'control',
  control: 'control',
  opt: 'option',
  alt: 'option',
  option: 'option',
  shift: 'shift',
  fn: 'fn',
}

/**
 * Validate one grid coordinate in the inclusive 0..1000 range.
 * @param token - decimal integer token from a command line.
 * @returns The parsed coordinate, or undefined when malformed or out of range.
 */
function grid(token: string | undefined): number | undefined {
  if (token === undefined || !COORDINATE.test(token)) return undefined
  const value = Number(token)
  return value <= 1000 ? value : undefined
}

/**
 * Validate one signed integer delta token.
 * @param token - decimal integer token from a command line.
 * @param maxAbs - inclusive absolute bound.
 * @returns The parsed integer, or undefined when malformed or out of range.
 */
function integer(token: string | undefined, maxAbs: number): number | undefined {
  if (token === undefined || !INTEGER.test(token)) return undefined
  const value = Number(token)
  return Math.abs(value) <= maxAbs ? value : undefined
}

/**
 * Parse one double-quoted argument with the protocol's escape sequences.
 * @param rest - argument text after the verb.
 * @returns The decoded text, or an error message.
 */
function quoted(rest: string): { text: string } | { error: string } {
  const trimmed = rest.trim()
  if (!trimmed.startsWith('"')) return { error: 'expected a double-quoted string' }
  let text = ''
  for (let index = 1; index < trimmed.length; index += 1) {
    const char = trimmed.charAt(index)
    if (char === '"') {
      if (trimmed.slice(index + 1).trim() !== '') return { error: 'unexpected text after the quoted string' }
      return { text }
    }
    if (char !== '\\') {
      text += char
      continue
    }
    index += 1
    const escaped = trimmed.charAt(index)
    if (escaped === '') return { error: 'unterminated escape sequence' }
    switch (escaped) {
      case 'n': text += '\n'; break
      case 'r': text += '\r'; break
      case 't': text += '\t'; break
      case '"': text += '"'; break
      case '\\': text += '\\'; break
      default: return { error: `unsupported escape \\${escaped}` }
    }
  }
  return { error: 'unterminated quoted string' }
}

/**
 * Parse one key chord such as `cmd+shift+t`.
 * @param token - non-empty chord text.
 * @returns Normalized modifiers and the final key token, or an error message.
 */
function chord(token: string): { key: string; modifiers: string[] } | { error: string } {
  const parts = token.split('+').map(part => part.trim())
  if (parts.length === 0 || parts.some(part => part === '')) return { error: 'malformed key combination' }
  const key = parts[parts.length - 1] as string
  const modifiers: string[] = []
  for (const part of parts.slice(0, -1)) {
    const normalized = MODIFIER_ALIASES[part.toLowerCase()]
    if (normalized === undefined) return { error: `unknown modifier ${JSON.stringify(part)}` }
    if (!modifiers.includes(normalized)) modifiers.push(normalized)
  }
  return { key, modifiers }
}

/**
 * Parse one complete command line.
 * @param rawLine - One line emitted by the model (trailing newline already removed).
 * @returns Parsed command, or an invalid result explaining why it cannot run.
 */
export function parseDriverLine(rawLine: string): DriverParsedLine {
  const raw = rawLine.trim()
  if (raw === '') return { type: 'invalid', reason: 'empty line', raw: rawLine }
  if (raw.length > MAX_COMMAND_CHARS) return { type: 'invalid', reason: 'command line is too long', raw: rawLine.slice(0, 200) }
  const match = /^([a-z]+)(?:\s+(.*))?$/su.exec(raw)
  if (match === null) return { type: 'invalid', reason: 'expected a command word followed by arguments', raw }
  const verb = match[1] as string
  const rest = match[2] ?? ''
  const args = rest.trim()
  const tokens = args === '' ? [] : args.split(/\s+/u)

  const action = (value: DriverAction): DriverParsedLine => ({ type: 'action', action: value, raw })

  switch (verb) {
    case 'move':
    case 'click':
    case 'double':
    case 'right': {
      if (tokens.length !== 2) return { type: 'invalid', reason: `${verb} needs X Y`, raw }
      const x = grid(tokens[0])
      const y = grid(tokens[1])
      if (x === undefined || y === undefined) return { type: 'invalid', reason: `${verb} coordinates must be integers in 0..1000`, raw }
      return action({ kind: verb, x, y })
    }
    case 'drag': {
      if (tokens.length !== 4) return { type: 'invalid', reason: 'drag needs X1 Y1 X2 Y2', raw }
      const [fromX, fromY, toX, toY] = tokens.map(grid)
      if (fromX === undefined || fromY === undefined || toX === undefined || toY === undefined) {
        return { type: 'invalid', reason: 'drag coordinates must be integers in 0..1000', raw }
      }
      return action({ kind: 'drag', fromX, fromY, toX, toY })
    }
    case 'scroll': {
      if (tokens.length !== 4) return { type: 'invalid', reason: 'scroll needs X Y DX DY', raw }
      const x = grid(tokens[0])
      const y = grid(tokens[1])
      const dx = integer(tokens[2], 1000)
      const dy = integer(tokens[3], 1000)
      if (x === undefined || y === undefined) return { type: 'invalid', reason: 'scroll coordinates must be integers in 0..1000', raw }
      if (dx === undefined || dy === undefined) return { type: 'invalid', reason: 'scroll deltas must be integers in -1000..1000', raw }
      if (dx === 0 && dy === 0) return { type: 'invalid', reason: 'scroll deltas cannot both be zero', raw }
      return action({ kind: 'scroll', x, y, dx, dy })
    }
    case 'type': {
      const parsed = quoted(rest)
      if ('error' in parsed) return { type: 'invalid', reason: `type ${parsed.error}`, raw }
      return action({ kind: 'type', text: parsed.text })
    }
    case 'press': {
      if (tokens.length !== 1) return { type: 'invalid', reason: 'press needs one key or combination', raw }
      const parsed = chord(tokens[0] as string)
      if ('error' in parsed) return { type: 'invalid', reason: `press ${parsed.error}`, raw }
      return action({ kind: 'press', key: parsed.key, modifiers: parsed.modifiers })
    }
    case 'wait': {
      if (tokens.length !== 1) return { type: 'invalid', reason: 'wait needs milliseconds', raw }
      const ms = integer(tokens[0], MAX_WAIT_MS)
      if (ms === undefined || ms < 0) return { type: 'invalid', reason: `wait needs an integer between 0 and ${MAX_WAIT_MS}`, raw }
      return action({ kind: 'wait', ms })
    }
    case 'say': {
      const parsed = quoted(rest)
      if ('error' in parsed) return { type: 'invalid', reason: `say ${parsed.error}`, raw }
      return { type: 'say', text: parsed.text, raw }
    }
    case 'done': {
      const parsed = quoted(rest)
      if ('error' in parsed) return { type: 'invalid', reason: `done ${parsed.error}`, raw }
      return { type: 'done', summary: parsed.text, raw }
    }
    default:
      return { type: 'invalid', reason: `unknown command ${JSON.stringify(verb)}`, raw: raw.slice(0, 200) }
  }
}

/**
 * Format one action back into its canonical command line for logs and feedback.
 * @param action - Parsed executable action.
 * @returns Canonical one-line command.
 */
export function formatDriverAction(action: DriverAction): string {
  switch (action.kind) {
    case 'move':
    case 'click':
    case 'double':
    case 'right':
      return `${action.kind} ${action.x} ${action.y}`
    case 'drag':
      return `drag ${action.fromX} ${action.fromY} ${action.toX} ${action.toY}`
    case 'scroll':
      return `scroll ${action.x} ${action.y} ${action.dx} ${action.dy}`
    case 'type':
      return `type ${JSON.stringify(action.text)}`
    case 'press':
      return `press ${[...action.modifiers, action.key].join('+')}`
    case 'wait':
      return `wait ${action.ms}`
  }
}

/**
 * Convert one 0..1000 grid coordinate to a CUA 0..999 integer relative coordinate.
 * @param value - Grid coordinate in the inclusive 0..1000 range.
 * @returns Integer in 0..999; 1000 clamps to the window edge.
 */
export function gridToRelative(value: number): number {
  return Math.min(999, Math.max(0, Math.round(value * 999 / 1000)))
}

/**
 * Convert one 0..1000 grid coordinate to a normalized 0..1 display coordinate.
 * @param value - Grid coordinate in the inclusive 0..1000 range.
 * @returns Fraction in the inclusive 0..1 range.
 */
export function gridToNormalized(value: number): number {
  return Math.min(1, Math.max(0, value / 1000))
}
