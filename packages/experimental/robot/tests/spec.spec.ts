import { describe, expect, it } from 'vitest'
import { emptyRobotSpec, withoutBaselineTools } from '../src/index.ts'

describe('empty robot specification', () => {
  it('selects the permission preset the base profile registers and allows network access', () => {
    const spec = emptyRobotSpec()
    expect(spec.capability.sandbox).toBe('workspace')
    expect(spec.capability.permissionPreset).toBe('workspace-write')
    expect(spec.capability.network).toBe('any')
  })
})

describe('robot capability baseline', () => {
  it('drops the baseline capabilities a tool filter lists and keeps the rest in order', () => {
    expect(withoutBaselineTools(['grep', 'read', 'mcp__github__create_issue', 'bash', 'web_fetch', 'pwsh', 'skill', 'read_image', 'ask_user_question']))
      .toEqual(['grep', 'mcp__github__create_issue'])
    expect(withoutBaselineTools(['grep'])).toEqual(['grep'])
  })
})
