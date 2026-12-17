import { Context } from '@tomato/cordis'
import SkillRegistry from '@tomato/skill'
import { describe, expect, it } from 'vitest'
import { apply, Config, inject, name } from '../src/index.ts'

function config(overrides: Partial<Config> = {}): Config {
  return {
    robotId: 'robot-a',
    promptText: '## Robot mission\nReview changes',
    deny: [],
    network: 'any',
    ...overrides,
  }
}

/** The shell tool this platform's baseline row registers. */
const SHELL = process.platform === 'win32' ? 'pwsh' : 'bash'

async function bench(options: { questions?: boolean } = { questions: true }) {
  const ctx = new Context()
  const sections: unknown[] = []
  const filters: unknown[] = []
  const registered: string[] = []
  ctx.provide('systemPrompt', {
    section: (section: unknown) => { sections.push(section); return () => {} },
    getSectionOrder: () => 100,
  } as never)
  ctx.provide('tools', {
    register: (definition: { readonly name: string }) => { registered.push(definition.name); return () => {} },
    restrict: (filter: unknown) => { filters.push(filter); return () => {} },
  } as never)
  // The baseline rows read only the confinement mode at registration; their
  // providers own every execution-time call.
  ctx.provide('fs', { sandboxMode: undefined } as never)
  ctx.provide('shell', { sandboxMode: undefined } as never)
  ctx.provide('shellEnv', {} as never)
  ctx.provide('workingDirectory', {} as never)
  ctx.provide('web', { searchReady: () => false, fetchReady: () => false } as never)
  ctx.provide('agents', {} as never)
  if (options.questions === true) ctx.provide('userQuestions', { ask: () => Promise.reject(new Error('unused')) } as never)
  await ctx.plugin(SkillRegistry)
  return { ctx, sections, filters, registered }
}

/** Let the baseline child rows finish their own activation. */
async function settle(): Promise<void> {
  for (let index = 0; index < 20; index++) await Promise.resolve()
}

describe('robot agent preset child', () => {
  it('registers the mission, the requirement interview, the capability ladder, and the baseline with the resolved filters', async () => {
    const test = await bench()
    try {
      await test.ctx.plugin({ name, inject, apply }, config({
        allow: ['grep', 'mcp__github__create_issue'],
        deny: ['todo_write'],
      }))
      await settle()
      expect(test.sections).toContainEqual({ name: 'robot:mission', order: -500, text: '## Robot mission\nReview changes' })
      const ladder = test.sections.find(section =>
        (section as { name?: string }).name === 'robot:capability-ladder') as { text: string } | undefined
      expect(ladder?.text).toContain('search the web for an existing tool')
      expect([...test.registered].sort())
        .toEqual(['ask_user_question', 'edit', SHELL, 'read', 'skill', 'web_fetch', 'web_search', 'write'].sort())
      expect(test.filters).toEqual([{ allow: ['grep', 'mcp__github__create_issue'], deny: ['todo_write'] }])
    } finally {
      await test.ctx.fiber.dispose()
    }
  })

  it('places the requirement interview between the mission and the capability ladder', async () => {
    const test = await bench()
    try {
      await test.ctx.plugin({ name, inject, apply }, config())
      await settle()
      expect(test.sections.map(section => (section as { name?: string }).name)
        .filter(section => section !== undefined && section.startsWith('robot:')))
        .toEqual(['robot:mission', 'robot:clarify-requirements', 'robot:capability-ladder'])
      const clarify = test.sections.find(section =>
        (section as { name?: string }).name === 'robot:clarify-requirements') as { order: number; text: string } | undefined
      if (clarify === undefined) throw new Error('missing robot:clarify-requirements section')
      expect(clarify.order).toBe(-490)
      await expect(`${clarify.text}\n`).toMatchFileSnapshot('./expected/clarify-requirements.txt')
    } finally {
      await test.ctx.fiber.dispose()
    }
  })

  it('mounts the baseline without a tool filter', async () => {
    const test = await bench()
    try {
      await test.ctx.plugin({ name, inject, apply }, config({ deny: ['todo_write'] }))
      await settle()
      expect([...test.registered].sort())
        .toEqual(['ask_user_question', 'edit', SHELL, 'read', 'skill', 'web_fetch', 'web_search', 'write'].sort())
      expect(test.filters).toEqual([{ deny: ['todo_write'] }])
    } finally {
      await test.ctx.fiber.dispose()
    }
  })

  it('leaves the web tools and the external route out when the policy denies network', async () => {
    const test = await bench()
    try {
      await test.ctx.plugin({ name, inject, apply }, config({ network: 'none' }))
      await settle()
      expect([...test.registered].sort()).toEqual(['ask_user_question', 'edit', SHELL, 'read', 'skill', 'write'].sort())
      const ladder = test.sections.find(section =>
        (section as { name?: string }).name === 'robot:capability-ladder') as { text: string } | undefined
      expect(ladder?.text).toContain('This robot has no web tools.')
      expect(ladder?.text).not.toContain('search the web')
    } finally {
      await test.ctx.fiber.dispose()
    }
  })

  it('mounts the question tool only where the deployment offers a question service', async () => {
    const withoutQuestions = await bench({ questions: false })
    try {
      await withoutQuestions.ctx.plugin({ name, inject, apply }, config())
      await settle()
      expect([...withoutQuestions.registered].sort())
        .toEqual(['edit', SHELL, 'read', 'skill', 'web_fetch', 'web_search', 'write'].sort())
    } finally {
      await withoutQuestions.ctx.fiber.dispose()
    }
  })

  it('mounts goal, todo, and subagent baseline tools when host services are present', async () => {
    const test = await bench()
    const commands: string[] = []
    const projections: string[] = []
    const providers = new Map<string, { name: string; inheritsParentContext: boolean; capabilities: Record<string, boolean> }>([
      ['spawn', { name: 'spawn', inheritsParentContext: false, capabilities: { agentOptions: true, agentPreset: true, outputSchema: true, depthLimit: true } }],
      ['fork', { name: 'fork', inheritsParentContext: true, capabilities: { agentOptions: false, agentPreset: false, outputSchema: false, depthLimit: true } }],
    ])
    test.ctx.provide('subprocess', {} as never)
    test.ctx.provide('sessionQuery', {} as never)
    test.ctx.provide('goals', {} as never)
    test.ctx.provide('commands', {
      register: (definition: { readonly name: string }) => { commands.push(definition.name); return () => {} },
    } as never)
    test.ctx.provide('sessionProjections', {
      register: async (definition: { readonly key: string }) => {
        projections.push(definition.key)
        return { stateOf: () => null, dispose: () => {} }
      },
    } as never)
    test.ctx.provide('subagents', {
      getProvider: (providerName: string) => providers.get(providerName),
      resolveMaxDepth: () => 1,
    } as never)
    try {
      await test.ctx.plugin({ name, inject, apply }, config())
      await settle()
      expect(commands).toContain('goal')
      expect(projections).toContain('todos')
      expect(test.registered).toEqual(expect.arrayContaining([
        'get_goal',
        'create_goal',
        'update_goal',
        'todo_write',
        'subagent',
        'subagent_fork',
        'send_message',
        'list_agents',
        'wait_agent',
        'list_subagent_models',
      ]))
      expect(test.registered).not.toContain('interrupt_agent')
    } finally {
      await test.ctx.fiber.dispose()
    }
  })

  it('requires a non-empty robot id and prompt text', () => {
    expect(() => Config(config({ robotId: '' }))).toThrow()
    expect(() => Config(config({ promptText: '' }))).toThrow()
  })
})
