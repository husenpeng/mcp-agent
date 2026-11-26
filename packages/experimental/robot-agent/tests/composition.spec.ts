/**
 * REAL-composition coverage: the registry loads this package through its
 * Loader-backed preset mount, and the real tool registry sees the restriction
 * the child contributes. The phase unit tests cover the apply logic in
 * isolation; this test proves the shipping entry path mounts it.
 */
import { Context } from '@tomato/cordis'
import Loader from '@tomato/cordis-plugin-loader'
import Group from '@tomato/cordis-plugin-group'
import AgentPresets from '@tomato/agent-preset-registry'
import AgentRegistry from '@tomato/agent'
import SessionStore from '@tomato/session'
import SessionProjectionRegistry from '@tomato/session-projection'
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

describe('robot agent preset composition', () => {
  it('mounts through the registry and narrows the real tool catalog', async () => {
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
      ctx.tools.register(tool('read'))
      ctx.tools.register(tool('bash'))

      await ctx.agentPresets.register({
        id: 'robot:test',
        hidden: true,
        plugins: [{
          name: './robot-agent.js',
          config: { robotId: 'test', promptText: '## Robot mission\nReview changes', deny: ['bash'], skills: [] },
        }],
      })
      expect((await ctx.agentPresets.resolve('robot:test')).broken).toBeUndefined()
      expect((await ctx.agentPresets.remoteExportList()).presets).toEqual([])
      expect((await ctx.agentPresets.list()).map(row => row.id)).toEqual(['robot:test'])

      const scope = createScope(ctx, {})
      await ctx.agentPresets.mount(scope.ctx, 'robot:test')
      expect(ctx.tools.definitions(scopeOf(scope.ctx)).map(definition => definition.name)).toEqual(['read'])
      await scope.dispose()
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
