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

async function bench() {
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
  await ctx.plugin(SkillRegistry)
  return { ctx, sections, filters, registered }
}

/** Let the baseline child rows finish their own activation. */
async function settle(): Promise<void> {
  for (let index = 0; index < 20; index++) await Promise.resolve()
}

describe('robot agent preset child', () => {
  it('registers the mission, the capability ladder, and the baseline with the resolved filters', async () => {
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
        .toEqual(['edit', SHELL, 'read', 'skill', 'web_fetch', 'web_search', 'write'].sort())
      expect(test.filters).toEqual([{ allow: ['grep', 'mcp__github__create_issue'], deny: ['todo_write'] }])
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
        .toEqual(['edit', SHELL, 'read', 'skill', 'web_fetch', 'web_search', 'write'].sort())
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
      expect([...test.registered].sort()).toEqual(['edit', SHELL, 'read', 'skill', 'write'].sort())
      const ladder = test.sections.find(section =>
        (section as { name?: string }).name === 'robot:capability-ladder') as { text: string } | undefined
      expect(ladder?.text).toContain('This robot has no web tools.')
      expect(ladder?.text).not.toContain('search the web')
    } finally {
      await test.ctx.fiber.dispose()
    }
  })

  it('requires a non-empty robot id and prompt text', () => {
    expect(() => Config(config({ robotId: '' }))).toThrow()
    expect(() => Config(config({ promptText: '' }))).toThrow()
  })
})
