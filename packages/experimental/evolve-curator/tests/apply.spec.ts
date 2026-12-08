/** Applying a plan to a real temporary skill root: every operation kind, the scope cap, and the retirement nomination. */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { applyPlan, listSkills } from '@tomato/evolve-curator/src/apply.ts'
import { renderSkillFile } from '@tomato/evolve-curator/src/skill-files.ts'
import type { CurateOp, SkillFile, SkillMetadata } from '@tomato/evolve-curator/src/types.ts'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function root(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'evolve-curator-'))
  roots.push(dir)
  return dir
}

const signal = () => new AbortController().signal
const add = (name: string, signatures = ['code:X']): CurateOp => ({ op: 'add', name, trigger: `when ${name}`, procedure: ['step one', 'step two'], failureModes: ['fails when skipped'], fromSignatures: signatures })
const meta = (evidence: number, updated: string): SkillMetadata => ({ origin: 'general', status: 'active', evidence, created: '2026-11-01', updated, fromSignatures: [] })

async function seed(rootDir: string, name: string, evidence: number, updated = '2026-11-01'): Promise<void> {
  await mkdir(join(rootDir, name), { recursive: true })
  await writeFile(join(rootDir, name, 'SKILL.md'), renderSkillFile(name, `seeded ${name}`, '## 流程\n\n1. old', meta(evidence, updated), true))
}

describe('applyPlan', () => {
  it('writes an added skill as a candidate the loader hides', async () => {
    const dir = await root()
    const outcome = await applyPlan(dir, 'general', { ops: [add('probe-skill')] }, 20, signal())
    expect(outcome.results[0]).toMatchObject({ op: 'add', name: 'probe-skill', status: 'applied' })
    const text = await readFile(join(dir, 'probe-skill', 'SKILL.md'), 'utf8')
    expect(text).toContain('disable-model-invocation: true')
    expect(text).toContain('status: candidate')
    expect(text).toContain('1. step one')
    const parsed = (await listSkills(dir, 'general', signal()))[0]
    expect(parsed?.metadata).toMatchObject({ status: 'candidate', evidence: 1, fromSignatures: ['code:X'] })
  })

  it('edits an existing skill in place and bumps its evidence', async () => {
    const dir = await root()
    await seed(dir, 'seeded', 2)
    const outcome = await applyPlan(dir, 'general', { ops: [{ op: 'edit', name: 'seeded', trigger: 'new trigger', procedure: ['replaced'], failureModes: [], fromSignatures: ['code:Y'] }] }, 20, signal())
    expect(outcome.results[0]).toMatchObject({ op: 'edit', status: 'applied' })
    const parsed = (await listSkills(dir, 'general', signal()))[0] as SkillFile
    expect(parsed.description).toBe('new trigger')
    expect(parsed.body).toContain('1. replaced')
    expect(parsed.metadata.evidence).toBe(3)
    expect(parsed.metadata.fromSignatures).toEqual(['code:Y'])
    expect(parsed.modelInvocable).toBe(true)
  })

  it('counts votes and retires a skill whose evidence reaches zero', async () => {
    const dir = await root()
    await seed(dir, 'up', 1)
    await seed(dir, 'down', 1)
    const outcome = await applyPlan(dir, 'general', { ops: [{ op: 'upvote', name: 'up', fromSignatures: ['code:Z'] }, { op: 'downvote', name: 'down', reason: 'wrong' }] }, 20, signal())
    const skills = await listSkills(dir, 'general', signal())
    expect(skills.find(s => s.name === 'up')?.metadata.evidence).toBe(2)
    expect(skills.find(s => s.name === 'down')?.metadata.status).toBe('retired')
    expect(outcome.retiredNominations).toEqual(['down'])
    expect(await readFile(join(dir, 'down', 'SKILL.md'), 'utf8')).toContain('status: retired')
  })

  it('nominates the lowest-evidence skill for retirement before an add lands in a full scope', async () => {
    const dir = await root()
    await seed(dir, 'strong', 5, '2026-11-02')
    await seed(dir, 'weak', 1, '2026-11-01')
    const outcome = await applyPlan(dir, 'general', { ops: [add('newcomer')] }, 2, signal())
    expect(outcome.retiredNominations).toEqual(['weak'])
    const skills = await listSkills(dir, 'general', signal())
    expect(skills.find(s => s.name === 'weak')?.metadata.status).toBe('retired')
    expect(skills.find(s => s.name === 'newcomer')?.metadata.status).toBe('candidate')
    expect(skills.find(s => s.name === 'strong')?.metadata.status).toBe('active')
  })

  it('skips an add whose name exists and reports the reason', async () => {
    const dir = await root()
    await seed(dir, 'dup', 1)
    const outcome = await applyPlan(dir, 'general', { ops: [add('dup')] }, 20, signal())
    expect(outcome.results[0]).toMatchObject({ op: 'add', name: 'dup', status: 'skipped' })
  })

  it('leaves a hand-written skill without curator metadata untouched and uncounted', async () => {
    const dir = await root()
    await mkdir(join(dir, 'handwritten'), { recursive: true })
    await writeFile(join(dir, 'handwritten', 'SKILL.md'), '---\nname: handwritten\ndescription: mine\n---\n\nbody\n')
    const outcome = await applyPlan(dir, 'general', { ops: [{ op: 'upvote', name: 'handwritten', fromSignatures: [] }] }, 20, signal())
    expect(outcome.results[0]).toMatchObject({ op: 'upvote', name: 'handwritten', status: 'skipped', detail: 'no such skill' })
    expect(await readFile(join(dir, 'handwritten', 'SKILL.md'), 'utf8')).not.toContain('metadata')
  })
})
