/**
 * REAL-composition coverage: the registry loads this package through its
 * Loader-backed preset mount, and the real tool registry sees both the
 * capability baseline the child mounts and the restriction it contributes. The
 * phase unit tests cover the apply logic in isolation; this test proves the
 * shipping entry path mounts it.
 */
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@tomato/cordis'
import Loader from '@tomato/cordis-plugin-loader'
import Group from '@tomato/cordis-plugin-group'
import AgentPresets from '@tomato/agent-preset-registry'
import AgentRegistry from '@tomato/agent'
import SessionStore from '@tomato/session'
import SessionProjectionRegistry from '@tomato/session-projection'
import LocalFileSystem from '@tomato/fs-local'
import * as SkillFilesystem from '@tomato/skill-filesystem'
import SkillRegistry from '@tomato/skill'
import SystemPrompt from '@tomato/system-prompt'
import ToolRuntime, { defineTool } from '@tomato/tools'
import { createScope, scopeOf } from '@tomato/scope'
import { describe, expect, it } from 'vitest'

function tool(name: string) {
  return defineTool({
    name,
    description: `${name} tool`,
    parameters: {},
    output: { schema: { type: 'null' }, render: () => [] },
    async execute() { return null },
  })
}

/** The shell tool this platform's baseline row registers. */
const SHELL = process.platform === 'win32' ? 'pwsh' : 'bash'

async function writeSkill(root: string, name: string, description: string): Promise<void> {
  const directory = join(root, name)
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\nBody.\n`)
}

describe('robot agent preset composition', () => {
  it('mounts through the registry and composes the baseline beside the narrowed catalog', async () => {
    const ctx = new Context()
    ctx.baseUrl = new URL('./fixtures/', import.meta.url).href
    try {
      await ctx.plugin(Loader)
      ctx.loader.builtins.group = Group
      await ctx.plugin(SessionStore)
      await ctx.plugin(SessionProjectionRegistry)
      await ctx.plugin(AgentRegistry)
      await ctx.plugin(SystemPrompt, { personaPrefix: '' })
      await ctx.plugin(ToolRuntime)
      await ctx.plugin(SkillRegistry)
      await ctx.plugin(AgentPresets, { default: 'standard' })
      // The baseline rows read these providers at registration only; executing
      // a baseline tool is outside this composition test.
      ctx.provide('fs', { sandboxMode: undefined } as never)
      ctx.provide('shell', { sandboxMode: undefined } as never)
      ctx.provide('shellEnv', {} as never)
      ctx.provide('workingDirectory', {} as never)
      ctx.provide('subprocess', {} as never)
      ctx.provide('sessionQuery', {} as never)
      ctx.provide('web', { searchReady: () => false, fetchReady: () => false } as never)
      ctx.tools.register(tool('read'))
      ctx.tools.register(tool('grep'))

      await ctx.agentPresets.register({
        id: 'robot:test',
        hidden: true,
        plugins: [{
          name: './robot-agent.js',
          config: { robotId: 'test', promptText: '## Robot mission\nReview changes', allow: ['grep'], deny: ['grep'], network: 'any' },
        }],
      })
      expect((await ctx.agentPresets.resolve('robot:test')).broken).toBeUndefined()
      expect((await ctx.agentPresets.remoteExportList()).presets).toEqual([])
      expect((await ctx.agentPresets.list()).map(row => row.id)).toEqual(['robot:test'])

      const scope = createScope(ctx, {})
      await ctx.agentPresets.mount(scope.ctx, 'robot:test')
      // The baseline rows activate asynchronously; resolving the preset awaits
      // the mounted tree before the catalog is read.
      expect(ctx.tools.definitions(scopeOf(scope.ctx)).map(definition => definition.name).sort())
        .toEqual(['edit', SHELL, 'read', 'glob', 'grep', 'skill', 'todo_write', 'web_fetch', 'web_search', 'write', 'session_search', 'session_event_search', 'session_trace', 'session_event_trace', 'session_event_read'].sort())
      await scope.dispose()
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('reads app, project, and local skills through the host catalog', async () => {
    const home = await mkdtemp(join(tmpdir(), 'robot-skill-home-'))
    const project = await mkdtemp(join(tmpdir(), 'robot-skill-project-'))
    const ctx = new Context()
    ctx.baseUrl = new URL('./fixtures/', import.meta.url).href
    try {
      await writeSkill(join(project, '.agents/skills'), 'project-skill', 'Project-local robot skill.')
      await writeSkill(join(home, 'skills'), 'local-skill', 'User-local robot skill.')
      await ctx.plugin(Loader)
      ctx.loader.builtins.group = Group
      await ctx.plugin(SessionStore)
      await ctx.plugin(SessionProjectionRegistry)
      await ctx.plugin(AgentRegistry)
      await ctx.plugin(SystemPrompt, { personaPrefix: '' })
      await ctx.plugin(ToolRuntime)
      await ctx.plugin(SkillRegistry)
      await ctx.plugin(LocalFileSystem)
      // The host provider the robot bundle restores: app skill providers stay
      // global, and this row adds the project and user roots.
      await ctx.plugin(SkillFilesystem, { tomatoHome: home, agentsHome: home, watch: false })
      ctx.effect(() => ctx.skills.register({
        name: 'app-skill',
        description: 'Skill shipped with the app.',
        source: 'runtime',
        content: 'App body.',
      }))
      await ctx.plugin(AgentPresets, { default: 'standard' })
      ctx.provide('shell', { sandboxMode: undefined } as never)
      ctx.provide('shellEnv', {} as never)
      ctx.provide('workingDirectory', {} as never)
      ctx.provide('web', { searchReady: () => false, fetchReady: () => false } as never)

      await ctx.agentPresets.register({
        id: 'robot:skills',
        hidden: true,
        plugins: [{
          name: './robot-agent.js',
          config: { robotId: 'skills', promptText: '## Robot mission\nUse skills', deny: [], network: 'any' },
        }],
      })
      const scope = createScope(ctx, {})
      await ctx.agentPresets.mount(scope.ctx, 'robot:skills')
      const names = (await ctx.skills.list({ cwd: project, scope: scopeOf(scope.ctx) })).map(skill => skill.name)
      expect(names.sort()).toEqual(['app-skill', 'local-skill', 'project-skill'].sort())
      await scope.dispose()
    } finally {
      await ctx.fiber.dispose()
      await rm(home, { recursive: true, force: true })
      await rm(project, { recursive: true, force: true })
    }
  })
})
