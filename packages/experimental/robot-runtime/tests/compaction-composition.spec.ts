/**
 * REAL-composition coverage: the robot preset the runtime registers mounts the
 * compaction group through the registry's Loader-backed mount, so a robot
 * conversation condenses its history instead of replaying it until the routed
 * model refuses the request. The unit suites cover the registered rows; this
 * test proves the shipping rows activate with their real packages and stay
 * isolated from the root service store.
 */
import AgentPresets from '@tomato/agent-preset-registry'
import { mountAgentLoopTestDependencies } from '@tomato/agent-loop-testkit'
import BasicCompactionEngine from '@tomato/compaction-basic'
import ToolResultPruner from '@tomato/compaction-tool-result-pruner'
import * as CommandCompact from '@tomato/command-compact'
import CommandRuntime from '@tomato/commands'
import { Context } from '@tomato/cordis'
import Loader from '@tomato/cordis-plugin-loader'
import Group from '@tomato/cordis-plugin-group'
import * as RobotAgent from '@tomato/robot-agent'
import { createScope } from '@tomato/scope'
import SkillRegistry from '@tomato/skill'
import TokenMeter from '@tomato/token-meter'
import { describe, expect, it, vi } from 'vitest'
import { ROBOT_COMPACTION_GROUP } from '../src/composition.ts'

describe('robot preset compaction composition', () => {
  it('mounts the compaction group so a robot conversation condenses its own history', async () => {
    const ctx = new Context()
    try {
      await mountAgentLoopTestDependencies(ctx)
      await ctx.plugin(TokenMeter)
      await ctx.plugin(CommandRuntime)
      await ctx.plugin(SkillRegistry)
      await ctx.plugin(Loader)
      ctx.loader.builtins.group = Group
      if (!ctx.loader.internal) throw new Error('Loader module importer is unavailable')
      const modules = new Map<string, unknown>([
        ['@tomato/robot-agent', RobotAgent],
        ['@tomato/compaction-basic', BasicCompactionEngine],
        ['@tomato/command-compact', CommandCompact],
        ['@tomato/compaction-tool-result-pruner', ToolResultPruner],
      ])
      const imported = vi.spyOn(ctx.loader.internal, 'import').mockImplementation(async (specifier: string) => {
        const module = modules.get(specifier)
        if (module === undefined) throw new Error(`unexpected Loader import: ${specifier}`)
        return module
      })
      await ctx.plugin(AgentPresets, { default: 'standard' })
      // The baseline rows read these providers at registration only; executing a
      // baseline tool is outside this composition test.
      ctx.provide('fs', { sandboxMode: undefined } as never)
      ctx.provide('shell', { sandboxMode: undefined } as never)
      ctx.provide('shellEnv', {} as never)
      ctx.provide('workingDirectory', {} as never)

      await ctx.agentPresets.register({
        id: 'robot:test',
        hidden: true,
        plugins: [
          {
            name: '@tomato/robot-agent',
            config: { robotId: 'test', promptText: '## Robot mission\nReview changes', deny: [], network: 'none' },
          },
          ROBOT_COMPACTION_GROUP,
        ],
      })
      expect((await ctx.agentPresets.resolve('robot:test')).broken).toBeUndefined()

      const scope = createScope(ctx, {})
      await ctx.agentPresets.mount(scope.ctx, 'robot:test')
      expect(ctx.agentPresets.serviceFor({ ctx: scope.ctx }, 'compaction')).toBeInstanceOf(BasicCompactionEngine)
      expect(ctx.agentPresets.serviceFor({ ctx: scope.ctx }, 'toolResultPruner')).toBeInstanceOf(ToolResultPruner)
      // The group's isolate realms keep both services out of the root store,
      // which is what lets the next preset mount its own pair.
      expect(ctx.get('compaction')).toBeUndefined()
      expect(ctx.get('toolResultPruner')).toBeUndefined()
      await scope.dispose()
      imported.mockRestore()
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
