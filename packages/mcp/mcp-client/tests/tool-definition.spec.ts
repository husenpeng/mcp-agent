import { executeToolFixture } from '@tomato/tool-testkit'
import * as NativeToolExecutor from '@tomato/tool-executor-native'
import { Context } from '@tomato/cordis'
import { ToolCallId } from '@tomato/llm'
import SystemPrompt from '@tomato/system-prompt'
import ToolRuntime from '@tomato/tools'
import type { ToolExecution } from '@tomato/tools'
import { describe, expect, it, vi } from 'vitest'
import { createMcpToolDefinition } from '../src/index.ts'

describe('MCP result callback adaptation', () => {
  it('folds draft-07 tuple items into anyOf so providers can parse the input schema', () => {
    const ctx = new Context()
    const definition = createMcpToolDefinition(ctx, {
      name: 'tuple_input', rawName: 'tuple', description: 'Tuple input fixture.',
      inputSchema: {
        type: 'object',
        properties: {
          pad: {
            anyOf: [
              { type: 'number' },
              { type: 'array', minItems: 2, maxItems: 2, items: [{ type: 'number' }, { type: 'number' }] },
            ],
            default: 0,
          },
        },
        additionalProperties: false,
      },
      call: async () => ({ content: [] }),
    })
    expect(definition.parameters).toEqual({
      type: 'object',
      properties: {
        pad: {
          anyOf: [
            { type: 'number' },
            {
              type: 'array', minItems: 2, maxItems: 2,
              items: { anyOf: [{ type: 'number' }, { type: 'number' }] },
            },
          ],
          default: 0,
        },
      },
      additionalProperties: false,
    })
  })
  it('preserves the exact execution, arguments and canonical structured results', async () => {
    const ctx = new Context()
    try {
      await ctx.plugin(SystemPrompt)
      await ctx.plugin(ToolRuntime)
      await ctx.plugin(NativeToolExecutor)
      let execution: ToolExecution | undefined
      ctx.on('tools/execute', (exec, next) => {
        execution = exec
        return next()
      })
      const call = vi.fn(async () => ({
        content: [{ type: 'text', text: 'Observed window.' }],
        structuredContent: { window: 7 },
      }))
      ctx.tools.register(createMcpToolDefinition(ctx, {
        name: 'native_window', rawName: 'window', description: 'Read the selected window.',
        inputSchema: { type: 'object', properties: { window: { type: 'integer' } } },
        outputSchema: { type: 'object', properties: { window: { type: 'integer' } }, required: ['window'] },
        call,
      }))
      const signal = new AbortController().signal
      const result = await executeToolFixture(ctx, {
        name: 'native_window', callId: ToolCallId('window-call'), arguments: { window: 7 }, signal,
      })
      expect(call).toHaveBeenCalledWith({ window: 7 }, execution)
      expect(execution?.signal).toBe(signal)
      expect(result.isError).toBe(false)
      expect(result.value).toEqual({
        content: [{ type: 'text', text: 'Observed window.' }], structuredContent: { window: 7 },
      })
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it.each([null, { content: [42] }, { content: [{ type: 'image' }] }])(
    'rejects invalid external results before exposing content (%j)', async (invalid) => {
      const ctx = new Context()
      try {
        await ctx.plugin(SystemPrompt)
        await ctx.plugin(ToolRuntime)
        await ctx.plugin(NativeToolExecutor)
        ctx.tools.register(createMcpToolDefinition(ctx, {
          name: 'invalid_result', rawName: 'invalid', description: 'External result fixture.',
          inputSchema: { type: 'object' }, call: async () => invalid,
        }))
        const result = await executeToolFixture(ctx, {
          name: 'invalid_result', callId: ToolCallId('invalid-call'), arguments: {},
          signal: new AbortController().signal,
        })
        expect(result.isError).toBe(true)
        expect(result.value).toBeUndefined()
      } finally {
        await ctx.fiber.dispose()
      }
    },
  )
})
