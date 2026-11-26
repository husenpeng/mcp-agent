import { Context } from '@tomato/cordis'
import { describe, expect, it } from 'vitest'
import { apply, Config, inject, name } from '../src/index.ts'

function config(overrides: Partial<Config> = {}): Config {
  return {
    robotId: 'robot-a',
    promptText: '## Robot mission\nReview changes',
    deny: [],
    skills: [],
    ...overrides,
  }
}

async function bench(options: { skillRegistry?: boolean } = {}) {
  const ctx = new Context()
  const sections: unknown[] = []
  const filters: unknown[] = []
  const skillFilters: unknown[] = []
  ctx.provide('systemPrompt', {
    section: (section: unknown) => { sections.push(section); return () => {} },
  } as never)
  ctx.provide('tools', {
    restrict: (filter: unknown) => { filters.push(filter); return () => {} },
  } as never)
  if (options.skillRegistry !== false) {
    ctx.provide('skills', {
      restrict: (filter: unknown) => { skillFilters.push(filter); return () => {} },
    } as never)
  }
  return { ctx, sections, filters, skillFilters }
}

describe('robot agent preset child', () => {
  it('registers the mission section and applies the resolved tool and skill filters', async () => {
    const test = await bench()
    try {
      await test.ctx.plugin({ name, inject, apply }, config({
        allow: ['read', 'mcp__github__create_issue'],
        deny: ['bash'],
        skills: ['office-docx'],
      }))
      expect(test.sections).toEqual([{ name: 'robot:mission', order: -500, text: '## Robot mission\nReview changes' }])
      expect(test.filters).toEqual([{ allow: ['read', 'mcp__github__create_issue'], deny: ['bash'] }])
      expect(test.skillFilters).toEqual([{ allow: ['office-docx'] }])
    } finally {
      await test.ctx.fiber.dispose()
    }
  })

  it('applies a deny-only filter and skips the skill filter when no skill is selected', async () => {
    const test = await bench()
    try {
      await test.ctx.plugin({ name, inject, apply }, config({ deny: ['bash'] }))
      expect(test.filters).toEqual([{ deny: ['bash'] }])
      expect(test.skillFilters).toEqual([])
    } finally {
      await test.ctx.fiber.dispose()
    }
  })

  it('fails activation when a selected skill has no registry', async () => {
    const test = await bench({ skillRegistry: false })
    try {
      await expect(test.ctx.plugin({ name, inject, apply }, config({ skills: ['office-docx'] })))
        .rejects.toThrow('this deployment mounts no skill registry')
    } finally {
      await test.ctx.fiber.dispose()
    }
  })

  it('requires a non-empty robot id and prompt text', () => {
    expect(() => Config(config({ robotId: '' }))).toThrow()
    expect(() => Config(config({ promptText: '' }))).toThrow()
  })
})
