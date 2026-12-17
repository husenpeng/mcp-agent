import { describe, expect, it } from 'vitest'
import { emptyRobotSpec, withoutBaselineTools } from '../src/index.ts'

describe('empty robot specification', () => {
  it('selects the permission preset the base profile registers and allows network access', () => {
    const spec = emptyRobotSpec()
    expect(spec.capability.sandbox).toBe('workspace')
    expect(spec.capability.permissionPreset).toBe('workspace-write')
    expect(spec.capability.network).toBe('any')
  })

  it('keeps memory on with hybrid recall for every new robot', () => {
    expect(emptyRobotSpec().memory).toEqual({ enabled: true, read: [], write: [], recall: 'hybrid' })
  })
})

describe('robot capability baseline', () => {
  it('drops the baseline capabilities a tool filter lists and keeps the rest in order', () => {
    expect(withoutBaselineTools(['grep', 'read', 'mcp__github__create_issue', 'bash', 'web_fetch', 'pwsh', 'skill', 'read_image', 'ask_user_question']))
      .toEqual(['grep', 'mcp__github__create_issue'])
    expect(withoutBaselineTools(['grep'])).toEqual(['grep'])
    expect(withoutBaselineTools(['bash', 'memory_search', 'memory_write', 'grep'])).toEqual(['grep'])
    expect(withoutBaselineTools(['session_search', 'glob', 'todo_write', 'create_goal', 'subagent', 'send_message', 'custom_tool'])).toEqual(['glob', 'custom_tool'])
  })
})
