/** Sandboxed toolset tests: memory CRUD, narrow session search, and read-only workspace verification. */
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { SessionId, SessionSeq } from '@tomato/session'
import { ProjectId } from '@tomato/experimental-memory'
import { createDreamToolset, globToRegExp, MAX_OVERVIEW_OUTPUT_CHARS, MAX_TOOL_OUTPUT_CHARS } from '../src/tools.ts'
import { cleanup, harness, makeTempDir, seedEpisodes } from './harness.ts'

afterEach(cleanup)

describe('globToRegExp', () => {
  it('matches *, **, ?, and escaped literal characters', () => {
    expect(globToRegExp('src/**/*.ts').test('src/a/b/index.ts')).toBe(true)
    expect(globToRegExp('src/**/*.ts').test('src/index.ts')).toBe(true)
    expect(globToRegExp('src/*.ts').test('src/a/index.ts')).toBe(false)
    expect(globToRegExp('file?.md').test('file1.md')).toBe(true)
    expect(globToRegExp('pkg.json').test('pkgXjson')).toBe(false)
    expect(globToRegExp('docs/**').test('docs/a/b.txt')).toBe(true)
  })
})

describe('dream toolset', () => {
  it('executes memory overview, episodes, save, confirm, pin, and delete in full mode', async () => {
    const test = await harness({ config: { enabled: false } })
    const workspaceScope = { kind: 'workspace' as const, workspaceId: test.view.workspace!.id, path: test.directory }

    const cand = await test.memory.remember({
      owner: test.view.owner,
      scope: workspaceScope,
      kind: 'decision',
      entity: 'build',
      key: 'runner',
      value: 'Use pnpm run test',
      status: 'candidate',
      pinned: false,
      source: { sessionId: test.session.id },
    })
    const stale = await test.memory.remember({
      owner: test.view.owner,
      scope: workspaceScope,
      kind: 'fact',
      entity: 'legacy',
      key: 'old-framework',
      value: 'Uses Express',
      status: 'active',
      pinned: false,
      source: { sessionId: test.session.id },
    })
    const epIds = await seedEpisodes(test.memory, test.view, 2, { kind: 'summary' })

    const tools = await createDreamToolset({
      ctx: test.ctx,
      session: test.session,
      view: test.view,
      applyMode: 'full',
      watermark: 0,
      pinnedBudget: 20,
      workspaceRoot: test.directory,
    })

    // 1. overview
    const overview = await tools.execute('dream_memory_overview', '{}')
    expect(overview.isError).toBe(false)
    expect(overview.output).toContain(stale.id)
    expect(overview.output).toContain(cand.id)
    expect(overview.output).toContain(epIds[0]!)

    // 2. list episodes
    const episodes = await tools.execute('dream_list_episodes', JSON.stringify({ kind: 'summary', sinceWatermarkOnly: true }))
    expect(episodes.isError).toBe(false)
    expect(episodes.output).toContain(epIds[0]!)

    // 3. save active workspace + occurredAt + mark source episodes promoted
    const save = await tools.execute('dream_memory_save', JSON.stringify({
      scope: 'workspace',
      kind: 'constraint',
      entity: 'api',
      key: 'framework',
      value: 'Migrated to Fastify on 2026-12-01',
      pinned: true,
      occurredAt: '2026-12-01T00:00:00Z',
      episodeIds: epIds,
      reason: 'verified in summary',
    }))
    expect(save.isError).toBe(false)
    expect(save.output).toContain('marked 2 source episodes promoted')
    const savedApi = test.memory.list(test.view).find(r => r.entity === 'api' && r.key === 'framework')
    expect(savedApi?.occurredAt).toBe(Date.parse('2026-12-01T00:00:00Z'))

    // Save profile memory directly as well (full autonomy).
    const saveProfile = await tools.execute('dream_memory_save', JSON.stringify({
      scope: 'profile',
      kind: 'preference',
      entity: 'user',
      key: 'language',
      value: 'Always respond in Chinese',
    }))
    expect(saveProfile.isError).toBe(false)

    // 4. confirm candidate
    const confirm = await tools.execute('dream_memory_confirm', JSON.stringify({ id: cand.id }))
    expect(confirm.isError).toBe(false)
    expect(test.memory.list(test.view).find(r => r.id === cand.id)?.status).toBe('active')

    // 4b. link active memories with a typed semantic edge
    const link = await tools.execute('dream_memory_link', JSON.stringify({
      fromId: savedApi!.id,
      toId: cand.id,
      kind: 'depends_on',
      note: 'Fastify migration uses pnpm test runner',
    }))
    expect(link.isError).toBe(false)
    expect(test.memory.edges(test.view, savedApi!.id)).toHaveLength(1)

    // 5. pin / unpin
    const pin = await tools.execute('dream_memory_pin', JSON.stringify({ id: cand.id, pinned: true }))
    expect(pin.isError).toBe(false)
    expect(test.memory.list(test.view).find(r => r.id === cand.id)?.pinned).toBe(true)
    const unpin = await tools.execute('dream_memory_pin', JSON.stringify({ id: cand.id, pinned: false }))
    expect(unpin.isError).toBe(false)

    // 6. delete stale record
    const del = await tools.execute('dream_memory_delete', JSON.stringify({ id: stale.id }))
    expect(del.isError).toBe(false)
    expect(test.memory.list(test.view).find(r => r.id === stale.id)).toBeUndefined()

    expect(tools.mutations.every(m => m.status === 'applied')).toBe(true)
    expect(tools.mutations).toHaveLength(7)
  })

  it('records dry-run intents in report mode without mutating stored memory', async () => {
    const test = await harness({ config: { enabled: false } })
    const workspaceScope = { kind: 'workspace' as const, workspaceId: test.view.workspace!.id, path: test.directory }
    const cand = await test.memory.remember({
      owner: test.view.owner,
      scope: workspaceScope,
      kind: 'fact',
      entity: 'proj',
      key: 'note',
      value: 'Draft note',
      status: 'candidate',
      pinned: false,
      source: { sessionId: test.session.id },
    })
    const active = await test.memory.remember({
      owner: test.view.owner,
      scope: workspaceScope,
      kind: 'fact',
      entity: 'proj',
      key: 'active-note',
      value: 'Active note',
      status: 'active',
      pinned: false,
      source: { sessionId: test.session.id },
    })

    const tools = await createDreamToolset({
      ctx: test.ctx,
      session: test.session,
      view: test.view,
      applyMode: 'report',
      watermark: 0,
      pinnedBudget: 20,
    })

    await tools.execute('dream_memory_save', JSON.stringify({ scope: 'workspace', kind: 'fact', entity: 'a', key: 'b', value: 'c' }))
    await tools.execute('dream_memory_confirm', JSON.stringify({ id: cand.id }))
    await tools.execute('dream_memory_pin', JSON.stringify({ id: active.id, pinned: true }))
    await tools.execute('dream_memory_delete', JSON.stringify({ id: cand.id }))

    expect(tools.mutations.every(m => m.status === 'reported')).toBe(true)
    expect(test.memory.list(test.view).find(r => r.id === cand.id)?.status).toBe('candidate')
    expect(test.memory.list(test.view).find(r => r.id === active.id)?.pinned).toBe(false)
  })

  it('supports narrow session search and snippet reads scoped to the workspace', async () => {
    const test = await harness({ config: { enabled: false } })
    const now = Date.now()
    const wsPath = test.view.workspace!.path
    test.query.searchHits = [
      {
        header: { id: SessionId('s-in'), createdAt: now, cwd: wsPath, version: 4, isSeeded: false },
        live: false,
        persisted: true,
        bestMatch: { sessionId: SessionId('s-in'), seq: SessionSeq(2), type: 'user/message', time: now, surface: 'current', snippet: 'Please use Fastify instead of Express' },
      },
      {
        header: { id: SessionId('s-out'), createdAt: now, cwd: '/elsewhere', version: 4, isSeeded: false },
        live: false,
        persisted: true,
        bestMatch: { sessionId: SessionId('s-out'), seq: SessionSeq(1), type: 'user/message', time: now, surface: 'current', snippet: 'Fastify in another repo' },
      },
    ]
    test.query.snapshots.set('s-in', {
      session: { id: SessionId('s-in'), createdAt: now, cwd: wsPath, version: 4, isSeeded: false },
      inheritedEventCount: 0 as never,
      events: [
        { seq: SessionSeq(1), time: now, type: 'user/message', data: { content: [{ type: 'text', text: 'Switch to Fastify' }], source: { kind: 'user' } } } as never,
      ],
    })
    test.query.snapshots.set('s-out', {
      session: { id: SessionId('s-out'), createdAt: now, cwd: '/elsewhere', version: 4, isSeeded: false },
      inheritedEventCount: 0 as never,
      events: [],
    })

    const tools = await createDreamToolset({
      ctx: test.ctx,
      session: test.session,
      view: test.view,
      applyMode: 'full',
      watermark: 0,
      pinnedBudget: 20,
      workspaceRoot: test.directory,
    })

    const search = await tools.execute('dream_search_sessions', JSON.stringify({ query: 'Fastify' }))
    expect(search.isError).toBe(false)
    expect(search.output).toContain('s-in')
    expect(search.output).not.toContain('s-out')

    const snippet = await tools.execute('dream_read_session_snippet', JSON.stringify({ sessionId: 's-in', aroundSeq: 1 }))
    expect(snippet.isError).toBe(false)
    expect(snippet.output).toContain('Switch to Fastify')

    const outside = await tools.execute('dream_read_session_snippet', JSON.stringify({ sessionId: 's-out' }))
    expect(outside.isError).toBe(true)
    expect(outside.output).toContain('does not belong to this workspace')
  })

  it('fits large overviews by section without truncating workspace records or candidates', async () => {
    const test = await harness({ config: { enabled: false } })
    const wsPath = test.view.workspace!.path
    const wsScope = { kind: 'workspace' as const, workspaceId: test.view.workspace!.id, path: wsPath }
    const value = 'v'.repeat(600)
    const workspaceIds: string[] = []
    for (let i = 0; i < 18; i++) {
      const r = await test.memory.remember({
        owner: test.view.owner, scope: wsScope, kind: 'fact', entity: `ws-${String(i)}`, key: 'k', value,
        status: 'active', pinned: false, source: { sessionId: test.session.id },
      })
      workspaceIds.push(r.id)
    }
    const candidateIds: string[] = []
    for (let i = 0; i < 3; i++) {
      const r = await test.memory.remember({
        owner: test.view.owner, scope: wsScope, kind: 'fact', entity: `cand-${String(i)}`, key: 'k', value,
        status: 'candidate', pinned: false, source: { sessionId: test.session.id },
      })
      candidateIds.push(r.id)
    }
    const profileIds: string[] = []
    for (let i = 0; i < 20; i++) {
      const r = await test.memory.remember({
        owner: test.view.owner, scope: { kind: 'profile' }, kind: 'preference', entity: `prof-${String(i)}`, key: 'k', value,
        status: 'active', pinned: false, source: { sessionId: test.session.id },
      })
      profileIds.push(r.id)
    }
    await seedEpisodes(test.memory, test.view, 2)

    const tools = await createDreamToolset({
      ctx: test.ctx, session: test.session, view: test.view, applyMode: 'full', watermark: 0, pinnedBudget: 20,
    })
    const overview = await tools.execute('dream_memory_overview', JSON.stringify({ summaryLimit: 2 }))
    expect(overview.isError).toBe(false)
    expect(overview.output.length).toBeLessThanOrEqual(MAX_OVERVIEW_OUTPUT_CHARS)
    expect(overview.output).not.toContain('[output truncated]')
    for (const id of [...workspaceIds, ...candidateIds]) expect(overview.output).toContain(id)
    expect(overview.output).toContain('## Active Workspace Memories')
    expect(overview.output).toContain('## Unconfirmed Candidates')
    expect(overview.output).toContain('## Active Profile Memories')
    const shownProfileId = profileIds.find(id => overview.output.includes(id))
    expect(shownProfileId).toBeDefined()
    expect(overview.output).toContain(`- id=${shownProfileId!} prof-`)
    expect(overview.output).not.toMatch(/prof-\d+\/k \(updated/u)
    expect(overview.output).toContain('more omitted')
  })

  it('scopes dream session search and snippets to the agent preset for path-scoped namespaces', async () => {
    const test = await harness({ config: { enabled: false } })
    const now = Date.now()
    const wsPath = test.view.workspace!.path
    test.query.searchHits = [
      {
        header: { id: SessionId('s-robot'), createdAt: now, cwd: wsPath, version: 4, isSeeded: false, agentPreset: 'robot:robot-a' },
        live: false, persisted: true,
        bestMatch: { sessionId: SessionId('s-robot'), seq: SessionSeq(1), type: 'user/message', time: now, surface: 'current', snippet: 'Fastify robot' },
      },
      {
        header: { id: SessionId('s-project'), createdAt: now, cwd: wsPath, version: 4, isSeeded: false },
        live: false, persisted: true,
        bestMatch: { sessionId: SessionId('s-project'), seq: SessionSeq(1), type: 'user/message', time: now, surface: 'current', snippet: 'Fastify project' },
      },
      {
        header: { id: SessionId('s-other'), createdAt: now, cwd: wsPath, version: 4, isSeeded: false, agentPreset: 'robot:robot-b' },
        live: false, persisted: true,
        bestMatch: { sessionId: SessionId('s-other'), seq: SessionSeq(1), type: 'user/message', time: now, surface: 'current', snippet: 'Fastify other' },
      },
    ]
    for (const [id, preset] of [['s-robot', 'robot:robot-a'], ['s-project', undefined], ['s-other', 'robot:robot-b']] as const) {
      test.query.snapshots.set(id, {
        session: {
          id: SessionId(id), createdAt: now, cwd: wsPath, version: 4, isSeeded: false,
          ...preset === undefined ? {} : { agentPreset: preset },
        },
        inheritedEventCount: 0 as never,
        events: [{
          seq: SessionSeq(1), time: now, type: 'user/message',
          data: { content: [{ type: 'text', text: 'Switch to Fastify' }], source: { kind: 'user' } },
        } as never],
      })
    }
    const robotView = {
      ...test.view,
      pathScoped: true,
      workspace: { id: ProjectId('robot:robot-a'), path: wsPath },
    }
    const tools = await createDreamToolset({
      ctx: test.ctx, session: test.session, view: robotView, applyMode: 'full', watermark: 0, pinnedBudget: 20,
    })
    const search = await tools.execute('dream_search_sessions', JSON.stringify({ query: 'Fastify', limit: 2 }))
    expect(search.isError).toBe(false)
    expect(search.output).toContain('s-robot')
    expect(search.output).not.toContain('s-project')
    expect(search.output).not.toContain('s-other')
    expect(test.query.searchRequests.at(-1)?.limit).toBe(10)
    expect((await tools.execute('dream_read_session_snippet', JSON.stringify({ sessionId: 's-robot' }))).output).toContain('Switch to Fastify')
    expect((await tools.execute('dream_read_session_snippet', JSON.stringify({ sessionId: 's-project' }))).isError).toBe(true)
    expect((await tools.execute('dream_read_session_snippet', JSON.stringify({ sessionId: 's-other' }))).isError).toBe(true)
  })

  it('verifies workspace files read-only and blocks path traversal or binary reads', async () => {
    const test = await harness({ config: { enabled: false } })
    const outsideDir = await makeTempDir('dream-outside-')
    await writeFile(join(outsideDir, 'secret.txt'), 'TOP_SECRET', 'utf8')
    await mkdir(join(test.directory, 'src'), { recursive: true })
    await mkdir(join(test.directory, 'node_modules', 'pkg'), { recursive: true })
    await writeFile(join(test.directory, 'src', 'app.ts'), 'export const engine = "fastify"\nexport const port = 3000\n', 'utf8')
    await writeFile(join(test.directory, 'src', 'bin.dat'), Buffer.from([0, 1, 2, 3]))
    await writeFile(join(test.directory, 'node_modules', 'pkg', 'ignored.ts'), 'export const engine = "ignored"\n', 'utf8')
    await symlink(join(outsideDir, 'secret.txt'), join(test.directory, 'escape-link.txt'))

    const tools = await createDreamToolset({
      ctx: test.ctx,
      session: test.session,
      view: test.view,
      applyMode: 'full',
      watermark: 0,
      pinnedBudget: 20,
      workspaceRoot: test.directory,
    })

    const globbed = await tools.execute('dream_workspace_glob', JSON.stringify({ pattern: 'src/**/*.ts' }))
    expect(globbed.isError).toBe(false)
    expect(globbed.output).toContain('src/app.ts')
    expect(globbed.output).not.toContain('node_modules')

    const grepped = await tools.execute('dream_workspace_grep', JSON.stringify({ pattern: 'fastify' }))
    expect(grepped.isError).toBe(false)
    expect(grepped.output).toContain('src/app.ts:1:')
    expect(grepped.output).not.toContain('ignored')

    // Invalid regex falls back to literal match.
    const literalGrep = await tools.execute('dream_workspace_grep', JSON.stringify({ pattern: '[unclosed', subpath: 'src/app.ts' }))
    expect(literalGrep.isError).toBe(false)
    expect(literalGrep.output).toContain('No matches')

    const readOk = await tools.execute('dream_workspace_read', JSON.stringify({ path: 'src/app.ts', offset: 1, limit: 2 }))
    expect(readOk.isError).toBe(false)
    expect(readOk.output).toContain('1| export const engine = "fastify"')

    const readBin = await tools.execute('dream_workspace_read', JSON.stringify({ path: 'src/bin.dat' }))
    expect(readBin.isError).toBe(true)
    expect(readBin.output).toContain('binary')

    // Symlink escape and parent traversal are blocked.
    const escapeLink = await tools.execute('dream_workspace_read', JSON.stringify({ path: 'escape-link.txt' }))
    expect(escapeLink.isError).toBe(true)
    expect(escapeLink.output).toContain('escapes workspace root')

    const escapeRel = await tools.execute('dream_workspace_read', JSON.stringify({ path: '../secret.txt' }))
    expect(escapeRel.isError).toBe(true)
  })

  it('omits workspace tools when workspaceRoot is missing and validates bad arguments', async () => {
    const test = await harness({ config: { enabled: false } })
    const tools = await createDreamToolset({
      ctx: test.ctx,
      session: test.session,
      view: { owner: test.view.owner },
      applyMode: 'full',
      watermark: 0,
      pinnedBudget: 20,
      workspaceRoot: '/nonexistent-dream-workspace-path',
    })

    expect(tools.schemas.some(s => s.name === 'dream_workspace_read')).toBe(false)
    expect((await tools.execute('dream_workspace_read', '{"path":"a.ts"}')).isError).toBe(true)
    expect((await tools.execute('dream_workspace_glob', '{"pattern":"*"}')).isError).toBe(true)
    expect((await tools.execute('dream_workspace_grep', '{"pattern":"x"}')).isError).toBe(true)
    expect((await tools.execute('unknown_tool', '{}')).isError).toBe(true)
    expect((await tools.execute('dream_memory_save', 'not-json')).isError).toBe(true)
    expect((await tools.execute('dream_memory_save', '[]')).isError).toBe(true)
    expect((await tools.execute('dream_memory_save', JSON.stringify({ scope: 'workspace', kind: 'fact', entity: 'a', key: 'b', value: 'v' }))).isError).toBe(true)
    expect((await tools.execute('dream_memory_save', JSON.stringify({ scope: 'bad', kind: 'fact', entity: 'a', key: 'b', value: 'v' }))).isError).toBe(true)
    expect((await tools.execute('dream_memory_save', JSON.stringify({ scope: 'profile', kind: 'bad', entity: 'a', key: 'b', value: 'v' }))).isError).toBe(true)
    expect((await tools.execute('dream_memory_confirm', JSON.stringify({ id: 'missing' }))).isError).toBe(true)
    expect((await tools.execute('dream_memory_delete', JSON.stringify({ id: 'missing' }))).isError).toBe(true)
    expect((await tools.execute('dream_memory_pin', JSON.stringify({ id: 'missing', pinned: true }))).isError).toBe(true)
    expect((await tools.execute('dream_memory_pin', JSON.stringify({ id: 'missing', pinned: 'yes' }))).isError).toBe(true)
    expect((await tools.execute('dream_search_sessions', JSON.stringify({ query: 'x' }))).output).toContain('No workspace')
    expect((await tools.execute('dream_list_episodes', '{}')).output).toContain('No matching episodes')

    // Large file read truncation check.
    const ws = await makeTempDir('dream-big-')
    await writeFile(join(ws, 'big.txt'), 'a'.repeat(MAX_TOOL_OUTPUT_CHARS + 500), 'utf8')
    const bigTools = await createDreamToolset({
      ctx: test.ctx,
      session: test.session,
      view: test.view,
      applyMode: 'full',
      watermark: 0,
      pinnedBudget: 20,
      workspaceRoot: ws,
    })
    const bigRead = await bigTools.execute('dream_workspace_read', JSON.stringify({ path: 'big.txt' }))
    expect(bigRead.isError).toBe(false)
    expect(bigRead.output.length).toBeLessThanOrEqual(MAX_TOOL_OUTPUT_CHARS)
    expect(bigRead.output).toContain('[output truncated]')

    // Additional edge branches: empty args, non-regular file read, oversized file read, no glob matches,
    // glob limit truncation, overview with >40 candidates & watermark & proposalFor & evidence>1 & includeCandidates=false,
    // session snippet empty events & aroundSeq past end & no text events & search miss.
    await mkdir(join(ws, 'subdir'), { recursive: true })
    await writeFile(join(ws, 'huge.txt'), 'x'.repeat(550 * 1024), 'utf8')
    await writeFile(join(ws, 'a.ts'), 'match1\n', 'utf8')
    await writeFile(join(ws, 'b.ts'), 'match2\n', 'utf8')
    expect((await bigTools.execute('dream_workspace_read', JSON.stringify({ path: 'subdir' }))).isError).toBe(true)
    expect((await bigTools.execute('dream_workspace_read', JSON.stringify({ path: 'huge.txt' }))).output).toContain('too large')
    expect((await bigTools.execute('dream_workspace_glob', JSON.stringify({ pattern: '*.nope' }))).output).toContain('No files matched')
    expect((await bigTools.execute('dream_workspace_glob', JSON.stringify({ pattern: '*.ts', limit: 1 }))).output).toContain('more matches')
    expect((await bigTools.execute('dream_workspace_grep', JSON.stringify({ pattern: 'match', limit: 1 }))).output).toContain('a.ts')
    expect((await bigTools.execute('dream_memory_overview', '')).isError).toBe(false)
    expect((await bigTools.execute('dream_memory_overview', JSON.stringify({ includeCandidates: false }))).isError).toBe(false)
    expect((await bigTools.execute('dream_search_sessions', JSON.stringify({ query: 'nomatch-xyz' }))).output).toContain('No workspace session matches')

    // Candidate formatting (>40 candidates, proposalFor, evidence > 1, watermark > 0, episode with narrative & no facts)
    const wsScope = { kind: 'workspace' as const, workspaceId: test.view.workspace!.id, path: test.view.workspace!.path }
    await test.memory.remember({
      owner: test.view.owner, scope: { kind: 'profile' }, kind: 'preference', entity: 'user', key: 'style', value: 'Direct',
      status: 'active', pinned: false, source: { sessionId: test.session.id },
    })
    const activeBase = await test.memory.remember({
      owner: test.view.owner, scope: wsScope, kind: 'fact', entity: 'base', key: 'k', value: 'orig',
      status: 'active', pinned: true, source: { sessionId: test.session.id },
    })
    for (let i = 0; i < 42; i++) {
      await test.memory.remember({
        owner: test.view.owner, scope: wsScope, kind: 'fact', entity: 'bulk', key: `k-${String(i)}`, value: `val ${String(i)}`,
        status: 'candidate', pinned: false, source: { sessionId: test.session.id },
      })
    }
    await test.memory.remember({
      owner: test.view.owner, scope: wsScope, kind: 'fact', entity: 'rep', key: 'k', value: 'same stmt',
      status: 'candidate', pinned: false, source: { sessionId: test.session.id },
    })
    await test.memory.remember({
      owner: test.view.owner, scope: wsScope, kind: 'fact', entity: 'rep', key: 'k', value: 'same stmt',
      status: 'candidate', pinned: false, source: { sessionId: test.session.id },
    })
    await test.memory.remember({
      owner: test.view.owner, scope: wsScope, kind: 'fact', entity: 'prop', key: 'k', value: 'replacement',
      status: 'candidate', pinned: false, source: { sessionId: test.session.id }, proposalFor: activeBase.id,
    })
    await test.memory.rememberEpisode({
      owner: test.view.owner,
      scope: { kind: 'project', workspaceId: test.view.workspace!.id, path: test.view.workspace!.path },
      kind: 'summary', type: 'summary', title: 'Empty facts', narrative: '', facts: [], concepts: [],
      fingerprint: 'fp-empty-facts', source: { sessionId: test.session.id },
    })
    const richTools = await createDreamToolset({
      ctx: test.ctx, session: test.session, view: test.view, applyMode: 'full', watermark: 1, pinnedBudget: 20, workspaceRoot: ws, signal: new AbortController().signal,
    })
    const richOverview = await richTools.execute('dream_memory_overview', '{}')
    expect(richOverview.output).toContain('more candidates omitted')
    expect(richOverview.output).toContain(`proposalFor=${activeBase.id}`)
    const richEps = await richTools.execute('dream_list_episodes', JSON.stringify({ sinceWatermarkOnly: false }))
    expect(richEps.output).toContain('Empty facts')
    // Also exercise promotedTo rendering on an episode and absolute path confinement.
    const promotedEp = await seedEpisodes(test.memory, test.view, 1, { prefix: 'Prom' })
    await test.memory.markEpisodesPromoted(test.view, promotedEp, activeBase.id)
    const promList = await richTools.execute('dream_list_episodes', JSON.stringify({ sinceWatermarkOnly: false }))
    expect(promList.output).toContain(`promotedTo=${activeBase.id}`)
    const absRead = await richTools.execute('dream_workspace_read', JSON.stringify({ path: join(ws, 'a.ts') }))
    expect(absRead.isError).toBe(false)
    // Exercise delete with explicit reason in report mode and in full mode.
    const delWithReason = await richTools.execute('dream_memory_delete', JSON.stringify({ id: activeBase.id, reason: 'obsolete' }))
    expect(delWithReason.isError).toBe(false)

    // Session snippet edge cases: empty events, omitted aroundSeq, aroundSeq past end, non-searchable events.
    const now = Date.now()
    test.query.snapshots.set('s-empty', {
      session: { id: SessionId('s-empty'), createdAt: now, cwd: test.view.workspace!.path, version: 4, isSeeded: false },
      inheritedEventCount: 0 as never, events: [],
    })
    test.query.snapshots.set('s-meta', {
      session: { id: SessionId('s-meta'), createdAt: now, cwd: test.view.workspace!.path, version: 4, isSeeded: false },
      inheritedEventCount: 0 as never,
      events: [{ seq: SessionSeq(1), time: now, type: 'turn/start', data: { turn: 1 } } as never],
    })
    expect((await richTools.execute('dream_read_session_snippet', JSON.stringify({ sessionId: 's-empty' }))).output).toContain('no events')
    expect((await richTools.execute('dream_read_session_snippet', JSON.stringify({ sessionId: 's-meta', aroundSeq: 99 }))).isError).toBe(false)
    expect((await richTools.execute('dream_read_session_snippet', JSON.stringify({ sessionId: 's-meta' }))).isError).toBe(false)
    expect((await richTools.execute('dream_search_sessions', JSON.stringify({ query: 'anything' }))).isError).toBe(false)

    // workspaceRoot pointing to a regular file (not directory) omits workspace tools.
    const fileTools = await createDreamToolset({
      ctx: test.ctx, session: test.session, view: test.view, applyMode: 'full', watermark: 0, pinnedBudget: 20, workspaceRoot: join(ws, 'a.ts'),
    })
    expect(fileTools.schemas.some(s => s.name === 'dream_workspace_read')).toBe(false)
    // Calling asString with non-string field triggers validation error.
    expect((await fileTools.execute('dream_memory_delete', JSON.stringify({ id: 123 }))).isError).toBe(true)
    // Workspace-less overview & readSessionSnippet with no workspace.
    const noWsTools = await createDreamToolset({
      ctx: test.ctx, session: test.session, view: { owner: test.view.owner }, applyMode: 'full', watermark: 0, pinnedBudget: 20,
    })
    expect((await noWsTools.execute('dream_memory_overview', '{}')).output).toContain('(profile-only)')
    expect((await noWsTools.execute('dream_read_session_snippet', JSON.stringify({ sessionId: 's-empty' }))).isError).toBe(true)
    // Session with undefined cwd in snapshot fails workspaceMatches.
    test.query.snapshots.set('s-nocwd', {
      session: { id: SessionId('s-nocwd'), createdAt: now, version: 4, isSeeded: false },
      inheritedEventCount: 0 as never, events: [],
    })
    expect((await richTools.execute('dream_read_session_snippet', JSON.stringify({ sessionId: 's-nocwd' }))).isError).toBe(true)
  })
})
