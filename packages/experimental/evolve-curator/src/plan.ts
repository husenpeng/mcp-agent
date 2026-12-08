/**
 * The curation request and the plan it yields. The prompt names the
 * unresolved signatures a chunk carries and asks for JSON operations over
 * them; parsing accepts only well-formed operations, and validation drops any
 * that names a skill the chunk did not carry or adds past the scope cap.
 * @module @tomato/evolve-curator/plan
 */

import type { CurateOp, CuratePlan } from './types.ts'

/** System instruction of one curation request. */
export const CURATE_SYSTEM = `You turn repeated tool failures into a reusable skill for an AI agent.
You receive failure signatures that repeated inside one or more Sessions and never met a fix, each with the tool, its arguments, and the newest error, plus the skill files the same scope already holds.
Reply with JSON only: {"ops":[...]}.
Each op is one of:
  {"op":"add","name":"<lower-kebab-case>","trigger":"<when to load this skill>","procedure":["<step>",...],"failureModes":["<what goes wrong if skipped>",...],"fromSignatures":["<signature>",...]}
  {"op":"edit","name":"<existing skill>","trigger":"<optional new trigger>","procedure":[...],"failureModes":[...],"fromSignatures":[...]}
  {"op":"upvote","name":"<existing skill>","fromSignatures":[...]}
  {"op":"downvote","name":"<existing skill>","reason":"<why the evidence contradicts it>"}
Rules: add a skill only when the failures show a procedure the agent could follow next time; upvote or edit an existing skill that already covers the situation instead of adding a near duplicate; downvote when the new evidence contradicts a stored skill; name only signatures you were given; keep each procedure step imperative and short; write at most 8 steps and 6 failure modes per skill; produce an empty ops list when the failures do not justify a skill.`

/** Most operations one reply may carry. */
export const DEFAULT_MAX_PLAN_OPS = 8

/** Most procedure steps one skill body names. */
export const MAX_PROCEDURE_STEPS = 8

/** Most failure modes one skill body names. */
export const MAX_FAILURE_MODES = 6

/** Characters one procedure step or failure mode may carry. */
const MAX_ITEM_CHARS = 240

/** Characters one trigger may carry. */
const MAX_TRIGGER_CHARS = 400

/** Most signatures one operation may cite. */
const MAX_SIGNATURES = 12

/** Bound a list: clip each item and drop the tail. */
function boundList(items: readonly unknown[], maxItems: number, maxChars: number): string[] {
  return items
    .filter((item): item is string => typeof item === 'string' && item.trim() !== '')
    .slice(0, maxItems)
    .map(item => item.trim().slice(0, maxChars))
}

/** Read a string field, or undefined. */
function stringOf(value: unknown, maxChars: number): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, maxChars) : undefined
}

/** Read a non-empty string field. */
function requireString(value: unknown, maxChars: number): string | undefined {
  return stringOf(value, maxChars)
}

/**
 * Parse one raw operation object. Returns undefined when a required field is
 * missing or malformed, so a single bad entry never discards the whole reply.
 * @param raw - one element of the reply's ops array.
 * @returns the typed operation, or undefined.
 */
export function parseOp(raw: unknown): CurateOp | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  const name = requireString(record.name, 64)
  const fromSignatures = Array.isArray(record.fromSignatures) ? boundList(record.fromSignatures, MAX_SIGNATURES, 300) : []
  const op = record.op
  if (name === undefined) return undefined
  if (op === 'add' || op === 'edit') {
    const trigger = stringOf(record.trigger, MAX_TRIGGER_CHARS)
    const procedure = Array.isArray(record.procedure) ? boundList(record.procedure, MAX_PROCEDURE_STEPS, MAX_ITEM_CHARS) : []
    const failureModes = Array.isArray(record.failureModes) ? boundList(record.failureModes, MAX_FAILURE_MODES, MAX_ITEM_CHARS) : []
    if (procedure.length === 0 || (op === 'add' && trigger === undefined)) return undefined
    if (op === 'add') return { op, name, trigger: trigger ?? '', procedure, failureModes, fromSignatures }
    return { op, name, ...(trigger === undefined ? {} : { trigger }), procedure, failureModes, fromSignatures }
  }
  if (op === 'upvote') return { op, name, fromSignatures }
  if (op === 'downvote') {
    const reason = requireString(record.reason, MAX_TRIGGER_CHARS)
    return reason === undefined ? undefined : { op, name, reason }
  }
  return undefined
}

/**
 * Parse the first JSON object in a reply and read its ops.
 * @param reply - raw model reply.
 * @returns the plan, or undefined when no JSON object with an ops array is present.
 */
export function parseCuratePlan(reply: string): CuratePlan | undefined {
  const start = reply.indexOf('{')
  const end = reply.lastIndexOf('}')
  if (start < 0 || end <= start) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(reply.slice(start, end + 1))
  } catch {
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
  const ops = (parsed as { ops?: unknown }).ops
  if (!Array.isArray(ops)) return undefined
  return { ops: ops.map(parseOp).filter((op): op is CurateOp => op !== undefined) }
}

/**
 * Drop operations that name a skill the chunk did not carry (except adds),
 * and keep at most `maxPlanOps` of the rest.
 * @param plan - parsed plan.
 * @param knownSkills - names of the skills the prompt showed.
 * @param maxPlanOps - most operations to accept.
 * @returns the validated plan.
 */
export function validatePlan(plan: CuratePlan, knownSkills: ReadonlySet<string>, maxPlanOps: number): CuratePlan {
  const known = new Set([...knownSkills].map(name => name.toLowerCase()))
  const ops = plan.ops
    .filter(op => op.op === 'add' || known.has(op.name.toLowerCase()))
    .slice(0, maxPlanOps)
  return { ops }
}

/**
 * Render the request text for one chunk: the signatures and the skills the
 * scope already holds, in the fixed form the system instruction describes.
 * @param scopeLabel - `general` or the robot id, shown so the reply names the right scope.
 * @param failures - unresolved signatures with their evidence.
 * @param skills - skills the scope holds.
 * @param maxSkills - the scope's cap, so the model knows whether an add must displace.
 * @returns the user message text.
 */
/** One failure the request names, as the detector aggregated it. */
export interface FailureInput {
  readonly signature: string
  readonly tool: string
  readonly count: number
  readonly sessions: number
  readonly targets: readonly string[]
  readonly lastMessage: string
}

/** One existing skill the request shows. */
export interface ExistingSkillInput {
  readonly name: string
  readonly description: string
  readonly evidence: number
  readonly body: string
}

/**
 * Render the curation request input: the scope, the unresolved signatures with
 * their evidence, and the skills the model may edit or vote on.
 * @param scopeLabel - name of the scope the request curates.
 * @param failures - unresolved signatures of the workspace, newest first.
 * @param skills - existing skills of the scope.
 * @param maxSkills - the scope's cap, shown so an add knows what it displaces.
 * @returns the user-message text of the curation request.
 */
export function renderCurateInput(
  scopeLabel: string,
  failures: readonly FailureInput[],
  skills: readonly ExistingSkillInput[],
  maxSkills: number,
): string {
  const lines = [`Scope: ${scopeLabel} (holds ${skills.length} of ${maxSkills} skills)`, '', '## Unresolved failures']
  for (const failure of failures) {
    lines.push(`### ${failure.tool} · ${failure.signature}`)
    lines.push(`Failed ${failure.count} time(s) across ${failure.sessions} session(s) without a success on any target.`)
    lines.push(`Targets: ${failure.targets.map(target => JSON.stringify(target)).join(', ')}`)
    lines.push(`Newest error: ${JSON.stringify(failure.lastMessage)}`)
    lines.push('')
  }
  lines.push('## Skills this scope already holds')
  if (skills.length === 0) lines.push('(none)')
  for (const skill of skills) {
    lines.push(`### ${skill.name} (evidence ${skill.evidence})`)
    lines.push(skill.description)
    lines.push(skill.body.length > 1200 ? `${skill.body.slice(0, 1200)}…` : skill.body)
    lines.push('')
  }
  return lines.join('\n')
}
