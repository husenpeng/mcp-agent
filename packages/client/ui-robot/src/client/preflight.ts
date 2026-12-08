/** Client-side installation preflight for the robot configuration form. */
import type { RobotCapabilityCatalog, RobotSpec } from '@tomato/api-robot-controller/client'
import { MISSION_STUB, NAME_STUB } from './spec.ts'

/** One check shown in the configuration page's installation preflight. */
export interface PreflightCheck {
  /** Stable identity used by tests and for the pending-check filter. */
  readonly key: 'name' | 'mission' | 'criteria' | 'skills' | 'workspace' | 'permissions'
  /** Whether the draft satisfies this check. */
  readonly ok: boolean
}

/** Aggregate readiness of one draft. */
export interface Preflight {
  /** All checks in display order. */
  readonly checks: readonly PreflightCheck[]
  /** Number of checks that pass. */
  readonly passed: number
  /** Number of checks that need a fix. */
  readonly failed: number
  /** Whether installation may start. */
  readonly ready: boolean
}

/** Why a name is not acceptable, in the order the field reports it. */
export type NameProblem = 'empty' | 'short' | 'long' | 'characters' | 'duplicate'

/** Name limits the installation preflight enforces. */
export const NAME_MIN_LENGTH = 2
/** Inclusive upper bound for a robot name. */
export const NAME_MAX_LENGTH = 40

/** Absolute POSIX or Windows path, the only workspace values a run can accept. */
const ABSOLUTE_PATH = /^(?:[A-Za-z]:[\\/]|\/)/u

/** Unicode letters, numbers, spaces, and hyphens, matching the name field's hint. */
const NAME_CHARACTERS = /^[\p{L}\p{N} _-]+$/u

/**
 * Validate the display name shown in the identity card.
 * @param value - current draft name.
 * @param existingNames - every robot name this deployment lists.
 * @param ownName - the name the edited revision already had, excluded from duplicates.
 * @returns the first problem, or undefined for an acceptable name.
 */
export function nameProblem(
  value: string,
  existingNames: readonly string[] = [],
  ownName?: string,
): NameProblem | undefined {
  const name = value.trim()
  if (name === '' || name === NAME_STUB) return 'empty'
  if (name.length < NAME_MIN_LENGTH) return 'short'
  if (name.length > NAME_MAX_LENGTH) return 'long'
  if (!NAME_CHARACTERS.test(name)) return 'characters'
  const taken = new Set(existingNames.filter(candidate => candidate !== ownName))
  if (taken.has(name)) return 'duplicate'
  return undefined
}

/**
 * Whether a success criterion can be judged as met or not met. Subjective
 * comparatives are the common way an otherwise complete criterion fails.
 * @param value - one criterion row.
 * @returns whether the row has a concrete, checkable statement.
 */
export function judgeableCriterion(value: string): boolean {
  const text = value.trim()
  if (text === '') return false
  return !/(更好|更快|更优|尽量|适当|合理|大概|左右|提升效果|效果更)/u.test(text)
}

/**
 * Compute the six installation checks from the draft and the deployment catalog.
 * A missing skill catalog cannot be verified locally, so it does not fail the
 * check; the installation step still reports an unavailable declaration.
 * @param spec - draft specification.
 * @param options - deployment facts and the name the edited revision already had.
 * @returns checks with counts and overall readiness.
 */
export function preflight(
  spec: RobotSpec,
  options: {
    readonly capabilities?: RobotCapabilityCatalog | undefined
    readonly existingNames?: readonly string[] | undefined
    readonly ownName?: string | undefined
    readonly presetValues?: readonly string[] | undefined
  } = {},
): Preflight {
  const skills = options.capabilities?.skills
  const skillNames = skills === undefined ? undefined : new Set(skills.map(option => option.value))
  const criteria = spec.goal.successCriteria.map(value => value.trim())
  const checks: PreflightCheck[] = [
    { key: 'name', ok: nameProblem(spec.name, options.existingNames, options.ownName) === undefined },
    { key: 'mission', ok: spec.goal.mission.trim() !== '' && spec.goal.mission.trim() !== MISSION_STUB },
    { key: 'criteria', ok: criteria.length > 0 && criteria.every(value => value !== '') },
    {
      key: 'skills',
      ok: skillNames === undefined || spec.capability.skills.every(value => skillNames.has(value)),
    },
    {
      key: 'workspace',
      ok: spec.capability.workspaceRoots.length > 0
        && spec.capability.workspaceRoots.every(root => ABSOLUTE_PATH.test(root)),
    },
    {
      key: 'permissions',
      ok: spec.capability.permissionPreset.trim() !== ''
        && (options.presetValues === undefined
          || options.presetValues.includes(spec.capability.permissionPreset)),
    },
  ]
  const passed = checks.filter(check => check.ok).length
  return { checks, passed, failed: checks.length - passed, ready: passed === checks.length }
}

/** Why an output-cap draft cannot be stored on the specification. */
export type TokenLimitProblem = 'notInteger' | 'notPositive'

/**
 * Validate the optional per-request output cap text. An empty field keeps the
 * adapter or provider default, so only a non-empty value can be invalid.
 * @param value - raw input text.
 * @returns the problem, or undefined for an empty or positive integer value.
 */
export function tokenLimitProblem(value: string): TokenLimitProblem | undefined {
  const text = value.trim()
  if (text === '') return undefined
  const parsed = Number(text)
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) return 'notInteger'
  if (parsed <= 0) return 'notPositive'
  return undefined
}
