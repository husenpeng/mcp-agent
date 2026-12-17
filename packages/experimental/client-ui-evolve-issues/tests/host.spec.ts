/** Issue worklist Remote over the production storage stack: list, ignore, and fix answer from the detector's rows. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@tomato/cordis'
import { EVOLVE_DOMAIN_NAME, evolveDomain, issueKey, renderIssueLine, renderFixPrompt, type IssueRow } from '@tomato/evolve-detector'
import type { KvTable } from '@tomato/storage-domain'
import * as StorageDomain from '@tomato/storage-domain'
import * as StorageJson from '@tomato/storage-json'
import Storage from '@tomato/storage'
import TypertRegistry from '@tomato/typert-registry'
import { afterEach, describe, expect, it } from 'vitest'
import EvolveIssuesRemote, { MAX_LISTED_ISSUES } from '../src/index.ts'
import type { IssueViewItem } from '../src/types.ts'

const homes: string[] = []
const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const home of homes.splice(0)) await rm(home, { recursive: true, force: true })
})

/** One stored issue row with the fields the Remote reads. */
function row(signature: string, overrides: Partial<IssueRow> = {}): IssueRow {
  return {
    signature,
    source: 'tool',
    tool: 'read',
    code: 'FS_NOT_FOUND',
    detail: 'cannot read <name>: not found',
    state: 'open',
    count: 2,
    sessions: ['session-a', 'session-b'],
    refs: ['session-a#1', 'session-b#3'],
    workspaces: ['/work/client-monorepo', '/work/other'],
    lastMessage: 'cannot read "x": not found',
    firstSeen: 1,
    lastSeen: 2,
    ...overrides,
  }
}

/** The table the detector owns, as the Remote finds it. */
type Issues = KvTable<string, unknown>

/**
 * Mount the JSON storage stack, optionally the detector's domain, and the Remote.
 * @param open - whether the detector's domain is open, as it is once the detector loaded.
 * @returns the service and the issue table.
 */
async function bench(
  open = true,
  fixWorkspace?: string,
): Promise<{ service: EvolveIssuesRemote; table: Issues | undefined }> {
  const ctx = new Context()
  contexts.push(ctx)
  const home = await mkdtemp(join(tmpdir(), 'evolve-issues-'))
  homes.push(home)
  await ctx.plugin(Storage)
  await ctx.plugin(StorageJson, { root: join(home, 'storages') })
  await ctx.plugin(StorageDomain, { backend: 'json' })
  // The storage plugins provide their services inside async applies; wait for
  // the domain facility exactly as an injecting plugin would.
  await ctx.plugin({ inject: ['storageDomain'], apply: () => {} })
  if (open) await ctx.storageDomain.open(evolveDomain)
  await ctx.plugin(TypertRegistry)
  await ctx.plugin(EvolveIssuesRemote, fixWorkspace === undefined ? {} : { fixWorkspace })
  const service = ctx.get('evolveIssues') as EvolveIssuesRemote
  return { service, table: open ? ctx.storageDomain.get(EVOLVE_DOMAIN_NAME)?.table('issues') : undefined }
}

describe('EvolveIssuesRemote', () => {
  it('answers an unavailable list and refuses actions while the detector domain is not open', async () => {
    const { service } = await bench(false)
    expect(await service.list()).toEqual({ available: false, issues: [] })
    expect(await service.ignore({ signature: 'sig' })).toEqual({ ok: false, code: 'not-found' })
    expect(await service.fix({ signature: 'sig' })).toEqual({ ok: false, code: 'not-found' })
  })

  it('lists an open domain without rows as available and empty', async () => {
    const { service } = await bench()
    expect(await service.list()).toEqual({ available: true, issues: [] })
  })

  it('lists the visible rows newest first with the detector line and the curator narrative', async () => {
    const { service, table } = await bench()
    const narrated = row('tool:read:FS_NOT_FOUND:cannot read <name>: not found', {
      lastSeen: 10,
      title: 'read fails inside app.asar',
      suspectedCause: 'an asar archive is not a directory',
      suggestedFix: 'list the unpacked sibling instead',
    })
    const regression = row('tool:fill:STALE_UID:uid <name> is stale', {
      lastSeen: 30,
      state: 'regression',
      tool: 'fill',
      code: 'STALE_UID',
      detail: 'uid <name> is stale',
      workspaces: ['/work/only'],
    })
    const tracking = row('tool:navigate:BROWSER_AUTH_REQUIRED:browser authentication required', { lastSeen: 20, state: 'tracking' })
    const fixed = row('tool:edit:INTERNAL:internal error', { lastSeen: 40, state: 'fixed' })
    const placeless = row('turn:turn:MAX_TOKENS:turn ended: max-tokens', {
      lastSeen: 5,
      source: 'turn',
      tool: '',
      code: 'MAX_TOKENS',
      detail: 'turn ended: max-tokens',
      sessions: ['session-c'],
      workspaces: [],
    })
    await table!.put(issueKey(narrated.signature), narrated)
    await table!.put(issueKey(regression.signature), regression)
    await table!.put(issueKey(tracking.signature), tracking)
    await table!.put(issueKey(fixed.signature), fixed)
    await table!.put(issueKey(placeless.signature), placeless)

    const listed = await service.list()

    expect(listed.available).toBe(true)
    expect(listed.issues.map((issue: IssueViewItem) => issue.signature))
      .toEqual([regression.signature, narrated.signature, placeless.signature])
    expect(listed.issues[2]).toMatchObject({ workspace: '', sessions: 1, line: renderIssueLine(placeless) })
    const first = listed.issues[0]!
    expect(first).toMatchObject({
      state: 'regression',
      tool: 'fill',
      code: 'STALE_UID',
      detail: 'uid <name> is stale',
      count: 2,
      sessions: 2,
      workspace: '/work/only',
      lastSeen: 30,
      line: renderIssueLine(regression),
    })
    expect(first).not.toHaveProperty('title')
    expect(first).not.toHaveProperty('suspectedCause')
    expect(first).not.toHaveProperty('suggestedFix')
    expect(listed.issues[1]).toMatchObject({
      state: 'open',
      workspace: '/work/other',
      lastSeen: 10,
      line: renderIssueLine(narrated),
      title: 'read fails inside app.asar',
      suspectedCause: 'an asar archive is not a directory',
      suggestedFix: 'list the unpacked sibling instead',
    })
  })

  it('caps the list at the newest rows', async () => {
    const { service, table } = await bench()
    for (let index = 0; index < MAX_LISTED_ISSUES + 5; index++) {
      await table!.put(issueKey(`sig-${index}`), row(`sig-${index}`, { lastSeen: index }))
    }
    const listed = await service.list()
    expect(listed.issues).toHaveLength(MAX_LISTED_ISSUES)
    expect(listed.issues[0]?.signature).toBe(`sig-${MAX_LISTED_ISSUES + 4}`)
    expect(listed.issues.at(-1)?.signature).toBe('sig-5')
  })

  it('refuses to ignore a missing row or one a person cannot see', async () => {
    const { service, table } = await bench()
    const tracking = row('sig-tracking', { state: 'tracking' })
    await table!.put(issueKey(tracking.signature), tracking)
    expect(await service.ignore({ signature: 'missing' })).toEqual({ ok: false, code: 'not-found' })
    expect(await service.ignore({ signature: tracking.signature })).toEqual({ ok: false, code: 'not-visible' })
    expect(table!.get(issueKey(tracking.signature))).toMatchObject({ state: 'tracking' })
  })

  it('ignores a visible row so the list no longer carries it', async () => {
    const { service, table } = await bench()
    const open = row('sig-open')
    await table!.put(issueKey(open.signature), open)
    expect(await service.ignore({ signature: open.signature })).toEqual({ ok: true })
    expect(table!.get(issueKey(open.signature))).toMatchObject({ state: 'ignored', count: 2 })
    expect((await service.list()).issues).toEqual([])
  })

  it('refuses to fix a missing row or one a person cannot see', async () => {
    const { service, table } = await bench()
    const ignored = row('sig-ignored', { state: 'ignored' })
    await table!.put(issueKey(ignored.signature), ignored)
    expect(await service.fix({ signature: 'missing' })).toEqual({ ok: false, code: 'not-found' })
    expect(await service.fix({ signature: ignored.signature })).toEqual({ ok: false, code: 'not-visible' })
  })

  it('attributes a fix to the configured repository instead of the observed workspace', async () => {
    const { service, table } = await bench(true, '/repo/tomatoHarness')
    const open = row('sig-owned')
    await table!.put(issueKey(open.signature), open)
    const result = await service.fix({ signature: open.signature })
    expect(result).toEqual({
      ok: true,
      prompt: renderFixPrompt(open, '/repo/tomatoHarness'),
      workspacePath: '/repo/tomatoHarness',
    })
  })

  it('fixes a visible row: marks it fixed and returns the prompt with its newest workspace', async () => {
    const { service, table } = await bench()
    const open = row('sig-open', { title: 'a title' })
    const placeless = row('sig-placeless', { workspaces: [] })
    await table!.put(issueKey(open.signature), open)
    await table!.put(issueKey(placeless.signature), placeless)
    const result = await service.fix({ signature: open.signature })
    expect(result).toEqual({ ok: true, prompt: renderFixPrompt(open), workspacePath: '/work/other' })
    expect(await service.fix({ signature: placeless.signature }))
      .toEqual({ ok: true, prompt: renderFixPrompt(placeless), workspacePath: '' })
    expect(table!.get(issueKey(open.signature))).toMatchObject({ state: 'fixed', title: 'a title' })
    expect((await service.list()).issues).toEqual([])
  })
})
