/**
 * Skill files under the user skill root: write a curated skill, read one back,
 * enforce the per-scope cap, and nominate the lowest-evidence skill for
 * retirement when a scope is full. Every self-evolution field lives under the
 * frontmatter `metadata` object, because the skill loader keeps that object
 * verbatim and ignores unknown top-level keys; a retired skill stays on disk
 * with `disable-model-invocation: true`, so the loader hides it and a person
 * can restore it.
 * @module @tomato/evolve-curator/skill-files
 */

import { parse, stringify } from 'yaml'
import type { SkillFile, SkillMetadata, SkillOrigin } from './types.ts'

/** File name the skill loader reads inside a skill directory. */
export const SKILL_FILE = 'SKILL.md'

/** Lower-kebab-case skill name a directory may carry. */
const NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/u

/** Default most active and candidate skills the shared user root keeps. */
export const DEFAULT_MAX_GENERAL = 20

/** Directory of one origin under the skill root. */
function directoryOf(root: string, origin: SkillOrigin): string {
  return typeof origin === 'string' ? root : `${root}/${origin.robot}`
}

/**
 * Path of one skill file.
 * @param root - user skill root.
 * @param origin - scope the skill lives in.
 * @param name - skill directory name.
 * @returns the absolute path of its `SKILL.md`.
 */
export function skillPath(root: string, origin: SkillOrigin, name: string): string {
  return `${directoryOf(root, origin)}/${name}/${SKILL_FILE}`
}

/**
 * Validate a skill name and return it, or reject with the reason.
 * @param name - directory name the plan asked for.
 * @returns the name.
 * @throws when the name is not lower-kebab-case within 64 characters.
 */
export function assertSkillName(name: string): string {
  if (!NAME_PATTERN.test(name)) throw new Error(`skill name "${name}" must be lower-kebab-case, start with a letter or digit, and stay within 64 characters`)
  return name
}

/**
 * Render a skill file. The frontmatter carries only loader-known keys plus
 * the `metadata` object; the body names the trigger, the procedure, and the
 * failure modes the skill exists to avoid.
 * @param name - skill name.
 * @param description - routing description the model reads.
 * @param body - Markdown body.
 * @param metadata - curator-owned fields.
 * @param modelInvocable - whether the loader may offer the skill to the model.
 * @returns the complete file text.
 */
export function renderSkillFile(name: string, description: string, body: string, metadata: SkillMetadata, modelInvocable: boolean): string {
  const frontmatter: Record<string, unknown> = { name, description, metadata }
  if (!modelInvocable) frontmatter['disable-model-invocation'] = true
  return `---\n${stringify(frontmatter)}---\n\n${body.trim()}\n`
}

/** Read `disable-model-invocation` as the loader does: absent or false means invocable. */
function modelInvocableOf(data: Record<string, unknown>): boolean {
  return data['disable-model-invocation'] !== true
}

/**
 * Parse one skill file's text. Returns undefined for text whose frontmatter
 * lacks a name, a description, or a curator metadata object, so a hand-written
 * skill in the same root is never mistaken for a curated one.
 * @param text - file text.
 * @returns the parsed skill, or undefined when the file is not a curated skill.
 */
export function parseSkillText(text: string): SkillFile | undefined {
  const match = /^---\n([\s\S]*?)\n---\n\n?([\s\S]*)$/u.exec(text)
  if (match === null) return undefined
  let data: unknown
  try {
    data = parse(match[1] ?? '')
  } catch {
    return undefined
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return undefined
  const record = data as Record<string, unknown>
  const name = record.name
  const description = record.description
  const metadata = record.metadata
  if (typeof name !== 'string' || typeof description !== 'string') return undefined
  if (typeof metadata !== 'object' || metadata === null || Array.isArray(metadata)) return undefined
  const meta = metadata as Partial<SkillMetadata>
  const status = meta.status
  if (status !== 'candidate' && status !== 'active' && status !== 'retired') return undefined
  if (typeof meta.evidence !== 'number' || typeof meta.created !== 'string' || typeof meta.updated !== 'string') return undefined
  const robot = typeof meta.origin === 'object' ? (meta.origin as { robot?: unknown }).robot : undefined
  const origin: SkillOrigin = meta.origin === 'general' ? 'general' : { robot: typeof robot === 'string' ? robot : '' }
  const fromSignatures = Array.isArray(meta.fromSignatures)
    ? meta.fromSignatures.filter((item): item is string => typeof item === 'string')
    : []
  return {
    name,
    description,
    body: (match[2] ?? '').trim(),
    metadata: {
      origin,
      status,
      evidence: meta.evidence,
      created: meta.created,
      updated: meta.updated,
      fromSignatures,
    },
    modelInvocable: modelInvocableOf(record),
  }
}

/**
 * Name the lowest-evidence non-retired skill in a scope, the one a full scope
 * gives up first. Ties resolve by the earlier `updated` date.
 * @param skills - every curated skill of one scope.
 * @returns the skill to nominate, or undefined when the scope has none to give.
 */
export function lowestEvidence(skills: readonly SkillFile[]): SkillFile | undefined {
  const eligible = skills.filter(skill => skill.metadata.status !== 'retired')
  if (eligible.length === 0) return undefined
  return [...eligible].sort((left, right) => left.metadata.evidence - right.metadata.evidence
    || left.metadata.updated.localeCompare(right.metadata.updated))[0]
}
