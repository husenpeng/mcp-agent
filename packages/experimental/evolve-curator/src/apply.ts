/**
 * Apply a validated curation plan to the skill root. Each operation becomes
 * one file write or one status change; a full scope nominates its
 * lowest-evidence skill for retirement before an add lands, and every write
 * goes through the filesystem service so the skill root's watcher reloads it.
 * @module @tomato/evolve-curator/apply
 */

import { mkdir, readdir, readFile, writeFile, rename } from 'node:fs/promises'
import { dirname } from 'node:path'
import { lowestEvidence, parseSkillText, renderSkillFile, skillPath } from './skill-files.ts'
import type { CurateOp, CurateOutcome, OpResult, SkillFile, SkillOrigin } from './types.ts'

/** Today's ISO date. */
function today(): string {
  return new Date().toISOString().slice(0, 10)
}

/**
 * Read every curated skill of one scope.
 * @param root - user skill root.
 * @param origin - scope to list.
 * @param signal - cancellation of the reads.
 * @returns the curated skills found, in name order.
 */
export async function listSkills(root: string, origin: SkillOrigin, signal: AbortSignal): Promise<SkillFile[]> {
  const dir = typeof origin === 'string' ? root : `${root}/${origin.robot}`
  let names: string[]
  try {
    names = (await readDirectoryNames(dir)).sort()
  } catch {
    return []
  }
  const skills: SkillFile[] = []
  for (const name of names) {
    signal.throwIfAborted()
    let text: string
    try {
      text = await readFile(`${dir}/${name}/SKILL.md`, 'utf8')
    } catch {
      continue
    }
    const parsed = parseSkillText(text)
    if (parsed !== undefined) skills.push(parsed)
  }
  return skills
}

/** Names of the subdirectories of one directory; an absent directory reads as empty. */
async function readDirectoryNames(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true })
    return entries.filter(entry => entry.isDirectory()).map(entry => entry.name)
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

/**
 * Write one file atomically: write beside the target, then rename over it.
 * @param path - destination file.
 * @param text - complete new content.
 */
export async function writeAtomic(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const temporary = `${path}.tmp-${process.pid}-${Date.now()}`
  await writeFile(temporary, text, 'utf8')
  await rename(temporary, path)
}

/** Bump a skill's evidence and signatures and rewrite its file. */
function withEvidence(skill: SkillFile, delta: number, signatures: readonly string[]): SkillFile {
  return {
    ...skill,
    metadata: {
      ...skill.metadata,
      evidence: Math.max(0, skill.metadata.evidence + delta),
      updated: today(),
      fromSignatures: [...new Set([...skill.metadata.fromSignatures, ...signatures])],
    },
  }
}

/** Rewrite one skill file from its parsed form. */
async function persist(root: string, skill: SkillFile): Promise<void> {
  await writeAtomic(skillPath(root, skill.metadata.origin, skill.name), renderSkillFile(skill.name, skill.description, skill.body, skill.metadata, skill.metadata.status === 'active'))
}

/**
 * Apply one plan to the skill root.
 * @param root - user skill root.
 * @param origin - scope the plan targets.
 * @param plan - validated operations.
 * @param maxSkills - the scope's cap.
 * @param signal - cancellation between writes.
 * @returns what the run did, including any retirement nominations.
 */
export async function applyPlan(
  root: string,
  origin: SkillOrigin,
  plan: { readonly ops: readonly CurateOp[] },
  maxSkills: number,
  signal: AbortSignal,
): Promise<CurateOutcome> {
  const results: OpResult[] = []
  const retiredNominations: string[] = []
  const skills = await listSkills(root, origin, signal)
  const byName = new Map(skills.map(skill => [skill.name, skill]))
  let live = skills.filter(skill => skill.metadata.status !== 'retired').length

  for (const op of plan.ops) {
    signal.throwIfAborted()
    if (op.op === 'add') {
      if (byName.has(op.name)) {
        results.push({ op: 'add', name: op.name, status: 'skipped', detail: 'a skill with this name already exists; edit it instead' })
        continue
      }
      if (live >= maxSkills) {
        const victim = lowestEvidence(skills)
        if (victim === undefined) {
          results.push({ op: 'add', name: op.name, status: 'skipped', detail: `the scope is full (${live}) and every skill is retired` })
          continue
        }
        const retired: SkillFile = { ...victim, metadata: { ...victim.metadata, status: 'retired', updated: today() } }
        await persist(root, retired)
        byName.set(retired.name, retired)
        skills.splice(skills.findIndex(skill => skill.name === retired.name), 1, retired)
        live -= 1
        retiredNominations.push(retired.name)
      }
      const created: SkillFile = {
        name: op.name,
        description: op.trigger,
        body: renderBody(op.trigger, op.procedure, op.failureModes),
        metadata: { origin, status: 'candidate', evidence: 1, created: today(), updated: today(), fromSignatures: op.fromSignatures },
        modelInvocable: false,
      }
      await persist(root, created)
      byName.set(created.name, created)
      skills.push(created)
      live += 1
      results.push({ op: 'add', name: op.name, status: 'applied', detail: `candidate written; derived from ${op.fromSignatures.length} signature(s)` })
      continue
    }
    const existing = byName.get(op.name)
    if (existing === undefined) {
      results.push({ op: op.op, name: op.name, status: 'skipped', detail: 'no such skill' })
      continue
    }
    if (op.op === 'edit') {
      const edited: SkillFile = withEvidence({
        ...existing,
        description: op.trigger ?? existing.description,
        body: renderBody(op.trigger ?? existing.description, op.procedure, op.failureModes.length === 0 ? bulletsOf(existing.body, '失败模式') : op.failureModes),
      }, 1, op.fromSignatures)
      await persist(root, edited)
      byName.set(edited.name, edited)
      results.push({ op: 'edit', name: op.name, status: 'applied', detail: 'body replaced; evidence +1' })
      continue
    }
    if (op.op === 'upvote') {
      const voted = withEvidence(existing, 1, op.fromSignatures)
      await persist(root, voted)
      byName.set(voted.name, voted)
      results.push({ op: 'upvote', name: op.name, status: 'applied', detail: `evidence ${voted.metadata.evidence}` })
      continue
    }
    const voted = withEvidence(existing, -1, [])
    const next: SkillFile = voted.metadata.evidence === 0 ? { ...voted, metadata: { ...voted.metadata, status: 'retired', updated: today() } } : voted
    await persist(root, next)
    byName.set(next.name, next)
    retiredNominations.push(...next.metadata.status === 'retired' ? [next.name] : [])
    results.push({ op: 'downvote', name: op.name, status: 'applied', detail: next.metadata.status === 'retired' ? 'evidence reached 0; retired' : `evidence ${next.metadata.evidence}` })
  }
  return { results, retiredNominations }
}

/** Render the skill body the model will load. */
function renderBody(trigger: string | undefined, procedure: readonly string[], failureModes: readonly string[]): string {
  const parts: string[] = []
  if (trigger !== undefined) parts.push(`## 触发\n\n${trigger}`)
  parts.push(`## 流程\n\n${procedure.map((step, index) => `${index + 1}. ${step}`).join('\n')}`)
  if (failureModes.length > 0) parts.push(`## 失败模式\n\n${failureModes.map(mode => `- ${mode}`).join('\n')}`)
  return parts.join('\n\n')
}

/** Re-read the failure-mode bullets of an existing body, for an edit that supplies none. */
function bulletsOf(body: string, heading: string): string[] {
  const at = body.indexOf(`## ${heading}`)
  if (at < 0) return []
  const rest = body.slice(at).split('\n## ')[0] ?? ''
  return rest.split('\n').filter(line => line.startsWith('- ')).map(line => line.slice(2))
}
