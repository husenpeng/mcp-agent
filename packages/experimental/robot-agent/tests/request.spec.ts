/** Model-request regression for baseline tools inherited from a filtered robot preset. */
import { Context } from '@tomato/cordis'
import Loader from '@tomato/cordis-plugin-loader'
import Group from '@tomato/cordis-plugin-group'
import AgentPresets from '@tomato/agent-preset-registry'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@tomato/agent-loop-testkit'
import { createUserMessage, LlmAdapter, ToolCallId } from '@tomato/llm'
import type { GenerateOptions, LlmResolvedModelInfo, StreamChunk } from '@tomato/llm'
import { SessionId } from '@tomato/session'
import SkillRegistry from '@tomato/skill'
import { defineTool } from '@tomato/tools'
import LocalBash from '@tomato/bash-local'
import LocalPwsh from '@tomato/pwsh-local'
import * as ShellEnv from '@tomato/shell-env'
import LocalSubprocess from '@tomato/subprocess-local'
import { describe, expect, it } from 'vitest'

const SHELL = process.platform === 'win32' ? 'pwsh' : 'bash'
const SKILL = {
  name: 'robot-review',
  description: 'Review the workspace using the robot baseline tools.',
  source: 'runtime',
  content: 'Read the supplied diff, inspect the affected files, and report actionable defects.',
}

class SkillAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model })
  }

  async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    if (this.requests.length === 1) {
      const id = ToolCallId('load-robot-review')
      const args = JSON.stringify({ name: SKILL.name })
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id, name: 'skill', argumentsDelta: args }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name: 'skill', arguments: args } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    if (this.requests.length !== 2) throw new Error('unexpected model request')
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'Review skill loaded.' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'Review skill loaded.' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

function inheritedTool(name: string) {
  return defineTool({
    name,
    description: `Inherited ${name} fixture.`,
    parameters: {},
    output: { schema: { type: 'null' }, render: () => [] },
    async execute() { return null },
  })
}

describe('robot preset model requests', () => {
  it('sends baseline schemas and executes the skill loader despite the preset allow filter', async () => {
    const ctx = new Context()
    ctx.baseUrl = new URL('./fixtures/', import.meta.url).href
    try {
      await ctx.plugin(Loader)
      ctx.loader.builtins.group = Group
      await mountAgentLoopTestDependencies(ctx, {
        workingDirectory: true,
        systemPrompt: { personaPrefix: '' },
      })
      await ctx.plugin(LocalSubprocess)
      await ctx.plugin(process.platform === 'win32' ? LocalPwsh : LocalBash, {})
      await ctx.plugin(ShellEnv)
      await ctx.plugin(SkillRegistry)
      ctx.effect(() => ctx.skills.register(SKILL))
      ctx.effect(() => ctx.tools.register(inheritedTool('grep')))
      ctx.effect(() => ctx.tools.register(inheritedTool('host_only')))
      await ctx.plugin(AgentPresets, { default: 'robot:request' })
      ctx.effect(async () => await ctx.agentPresets.register({
        id: 'robot:request',
        hidden: true,
        plugins: [{
          name: './robot-agent.js',
          config: {
            robotId: 'request',
            promptText: '## Robot mission\nLoad robot-review and review the supplied diff.',
            allow: ['grep'],
            deny: [],
            network: 'none',
          },
        }],
      }))
      expect((await ctx.agentPresets.resolve()).broken).toBeUndefined()
      for (const name of ['skill', 'read', SHELL]) expect(ctx.tools.get(name)).toBeUndefined()
      const adapter = new SkillAdapter()
      ctx.effect(() => ctx.llm.registerAdapter(['robot-test'], adapter))
      await mountAgentLoopTestHarness(ctx)
      const handle = await ctx.agents.create({
        sessionId: SessionId('robot-request'),
        agentOptions: { provider: 'robot-test', model: 'keyless' },
        setup: async (agentCtx) => { await ctx.agentPresets.mount(agentCtx) },
      })
      const { agent } = handle
      agent.followup(createUserMessage({
        content: [{ type: 'text', text: 'Load robot-review before reviewing the diff.' }],
        source: { kind: 'user' },
      }))
      await agent.whenIdle()

      expect(adapter.requests).toHaveLength(2)
      for (const request of adapter.requests) {
        expect(request.tools?.map(tool => tool.name).sort())
          .toEqual([SHELL, 'edit', 'glob', 'grep', 'read', 'skill', 'todo_write', 'write'].sort())
        expect(request.tools?.find(tool => tool.name === SHELL)?.parameters).toHaveProperty('properties.command')
      }
      const [first, second] = adapter.requests
      expect(first).toBeDefined()
      expect(second).toBeDefined()
      if (first === undefined || second === undefined) throw new Error('missing model requests')
      const events = agent.session.snapshotEvents()
      const catalogs = events.flatMap(event => event.type === 'user/message' && event.data.source.kind === 'skill-catalog'
        ? [{ source: event.data.source, content: event.data.content }]
        : [])
      const results = events.flatMap(event => event.type === 'tool/result' ? [event.data] : [])
      expect(catalogs).toHaveLength(1)
      expect(results).toHaveLength(1)
      expect(results[0]).toMatchObject({ message: { isError: false } })
      expect(second.messages.filter(message => message.role === 'tool')).toEqual(results.map(result => result.message))
      expect(JSON.stringify(second.messages)).toContain(SKILL.content)
      expect(JSON.stringify(first.messages)).not.toContain(SKILL.content)
      expect(JSON.stringify(first.messages)).toContain('<available_skills>')
      expect(JSON.stringify(first.messages)).toContain(SKILL.description)
      expect(JSON.stringify(first.messages)).toContain('## Robot mission')
      const recorded = {
        schemas: first.tools?.filter(tool => tool.name === 'read' || tool.name === 'skill'),
        catalogs,
        results: results.map(({ turn, step, message }) => ({
          turn,
          step,
          toolCallId: message.toolCallId,
          content: message.content,
          isError: message.isError,
        })),
      }
      await expect(JSON.stringify(recorded, null, 2) + '\n').toMatchFileSnapshot('./expected/request.json')
      await handle.dispose()
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
