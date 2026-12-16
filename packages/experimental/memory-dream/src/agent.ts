/**
 * Bounded multi-step tool-calling loop for the dream consolidation agent.
 * Calls `ctx.llm.prepareCall` directly without registering a Session on `ctx.sessions`,
 * so consolidation never triggers recursive `session/event` traffic or pollutes UI lists.
 * @module @tomato/memory-dream/agent
 */

import {
  BlockAssembler,
  createToolResultMessage,
  createUserMessage,
  type Message,
  type ReasoningEffortId,
  type ToolCallBlock,
} from '@tomato/llm'
import type { Context } from '@tomato/cordis'
import { deadline } from '@tomato/timeout'
import type { DreamToolset } from './tools.ts'
import { estimateTokens } from './units.ts'
import type { ApplyMode, DreamOutcome, DreamToolTrace } from './types.ts'

/** Maximum characters stored per logged argument/result excerpt. */
const MAX_TRACE_CHARS = 400

/** Maximum characters stored for the final summary. */
export const MAX_SUMMARY_CHARS = 1000

export { estimateTokens } from './units.ts'

/** Parameters for running one multi-step dream consolidation agent loop. */
export interface DreamAgentOptions {
  readonly ctx: Context
  readonly provider: string
  readonly model: string
  readonly reasoningEffort?: ReasoningEffortId | undefined
  readonly system: string
  readonly initialPrompt: string
  readonly toolset: DreamToolset
  readonly applyMode: ApplyMode
  readonly maxSteps: number
  readonly maxTokensPerStep: number
  readonly maxTotalTokens: number
  readonly timeoutMs: number
  readonly signal?: AbortSignal | undefined
}

/** Complete execution result including bounded tool trace for the session run record. */
export interface DreamAgentResult {
  readonly outcome: DreamOutcome
  readonly trace: readonly DreamToolTrace[]
}

/** Extract visible text from assembled assistant blocks. */
function textOf(blocks: readonly { type: string; text?: string }[]): string {
  const parts: string[] = []
  for (const block of blocks) {
    if (block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
  }
  return parts.join('\n').trim()
}

/**
 * Execute the bounded four-phase dream agent loop until the model finishes without
 * tool calls, exhausts its step/token budget, or hits the run deadline.
 * @param options - route, prompt, sandboxed toolset, and hard limits.
 * @returns the structured outcome and compact tool trace.
 */
export async function runDreamAgent(options: DreamAgentOptions): Promise<DreamAgentResult> {
  const {
    ctx,
    provider,
    model,
    reasoningEffort,
    system,
    initialPrompt,
    toolset,
    applyMode,
    maxSteps,
    maxTokensPerStep,
    maxTotalTokens,
    timeoutMs,
    signal,
  } = options

  const messages: Message[] = [
    createUserMessage({
      content: [{ type: 'text', text: initialPrompt }],
      source: { kind: 'experimental-memory-dream' },
    }),
  ]
  const trace: DreamToolTrace[] = []
  let steps = 0
  let toolCalls = 0
  let inputTokens = 0
  let outputTokens = 0
  let lastText = ''
  let nudgedForOrient = false
  let windDownSent = false

  const makeOutcome = (
    status: DreamOutcome['status'],
    summary: string,
    reason?: string,
    exhausted?: boolean,
  ): DreamOutcome => ({
    status,
    ...reason === undefined ? {} : { reason },
    ...exhausted === true ? { exhausted: true } : {},
    applyMode,
    steps,
    toolCalls,
    mutations: [...toolset.mutations],
    summary: summary.slice(0, MAX_SUMMARY_CHARS),
    inputTokens,
    outputTokens,
    modelRoute: { provider, model },
  })

  /* v8 ignore next -- default AbortController is only used when caller omits signal */
  using runDeadline = deadline(signal ?? new AbortController().signal, timeoutMs, 'MEMORY_DREAM_TIMEOUT')

  // Reserve room for this step's own completion, capped so a tiny budget still
  // admits one short step instead of refusing everything.
  const reserve = Math.min(maxTokensPerStep, Math.floor(maxTotalTokens / 4))
  // Tool declarations travel with every request; the window check pays for them once.
  const toolTokens = estimateTokens(JSON.stringify(toolset.schemas))

  try {
    for (let step = 1; step <= maxSteps; step++) {
      runDeadline.signal.throwIfAborted()
      // The run budget charges what the provider bills at full price: uncached
      // prompt tokens and completions. A cached prefix read is a fraction of the
      // cost, so re-sending the growing transcript does not consume it as new input.
      const spent = inputTokens + outputTokens
      if (spent + reserve >= maxTotalTokens) {
        return {
          outcome: makeOutcome(
            'completed',
            `Stopped at the token budget (${String(spent)} tokens spent) after ${String(toolset.mutations.length)} operation(s).`,
            undefined,
            true,
          ),
          trace,
        }
      }
      const call = await ctx.llm.prepareCall(
        {
          provider,
          model,
          maxTokens: maxTokensPerStep,
          ...reasoningEffort === undefined ? {} : { reasoningEffort },
        },
        runDeadline.signal,
      )
      // The budget no longer bounds one request, so refuse a prompt that cannot fit
      // this route's window instead of letting the provider reject it.
      const window = call.context?.contextWindow
      if (window !== undefined) {
        const promptTokens = estimateTokens(system) + estimateTokens(JSON.stringify(messages)) + toolTokens
        if (promptTokens + maxTokensPerStep > window) {
          return {
            outcome: makeOutcome(
              'completed',
              `Stopped before a step whose prompt would not fit the model window (${String(promptTokens)} estimated tokens of ${String(window)}) after ${String(toolset.mutations.length)} operation(s).`,
              undefined,
              true,
            ),
            trace,
          }
        }
      }

      const assembler = new BlockAssembler()
      for await (const chunk of call.stream({
        ...call.config,
        messages,
        system,
        tools: [...toolset.schemas],
        purpose: 'memory-dream',
        signal: runDeadline.signal,
      })) {
        assembler.push(chunk)
      }

      steps = step
      const usage = assembler.usage
      if (usage !== undefined) {
        inputTokens += usage.inputTokens
        outputTokens += usage.outputTokens
      }

      const finish = assembler.finish
      if (finish.kind === 'aborted') {
        if (signal?.aborted === true) {
          return {
            outcome: makeOutcome('skipped', lastText || 'Dream run cancelled.', 'cancelled'),
            trace,
          }
        }
        return {
          outcome: makeOutcome('failed', lastText || 'Dream run failed.', finish.failure.message),
          trace,
        }
      }
      if (finish.kind === 'error') {
        return {
          outcome: makeOutcome('failed', lastText || 'Dream run failed.', finish.failure.message),
          trace,
        }
      }

      const blocks = assembler.blocks()
      const stepText = textOf(blocks)
      if (stepText !== '') lastText = stepText

      const assistantMessage = assembler.message({ provider, model })
      messages.push(assistantMessage)

      const calls = blocks.filter((block): block is ToolCallBlock => block.type === 'tool-call')
      if (calls.length === 0) {
        // Guard against a model announcing "I'll start by orienting..." without issuing a tool call.
        if (toolCalls === 0) {
          if (!nudgedForOrient && step < maxSteps && inputTokens + outputTokens < maxTotalTokens) {
            nudgedForOrient = true
            messages.push(createUserMessage({
              content: [{
                type: 'text',
                text: 'Do not narrate before acting. Call `dream_memory_overview` now to inspect stored memories and candidates.',
              }],
              source: { kind: 'experimental-memory-dream' },
            }))
            continue
          }
          return {
            outcome: makeOutcome(
              'skipped',
              lastText || 'Model ended without calling any consolidation tool.',
              'no tool calls issued',
            ),
            trace,
          }
        }
        const finalSummary = lastText !== ''
          ? lastText
          : toolset.mutations.length === 0
            ? 'Memory already clean; no changes needed.'
            : `Completed ${String(toolset.mutations.length)} memory operation(s).`
        return { outcome: makeOutcome('completed', finalSummary), trace }
      }

      for (const toolCall of calls) {
        runDeadline.signal.throwIfAborted()
        toolCalls += 1
        const result = await toolset.execute(toolCall.name, toolCall.arguments)
        trace.push({
          step,
          tool: toolCall.name,
          arguments: toolCall.arguments.slice(0, MAX_TRACE_CHARS),
          isError: result.isError,
          resultExcerpt: result.output.slice(0, MAX_TRACE_CHARS),
        })
        messages.push(createToolResultMessage({
          callId: toolCall.id,
          content: [{ type: 'text', text: result.output }],
          isError: result.isError,
        }))
      }

      const totalTokens = inputTokens + outputTokens
      if (totalTokens >= maxTotalTokens) {
        const budgetSummary = lastText !== ''
          ? lastText
          : `Stopped at the token budget (${String(totalTokens)} tokens spent) after ${String(toolset.mutations.length)} operation(s).`
        return { outcome: makeOutcome('completed', budgetSummary, undefined, true), trace }
      }

      // Reserve the final quarter of the token budget (or final 3 steps) for Phase 3/4 writes so reads cannot starve mutations.
      const nearTokenLimit = totalTokens >= Math.floor(maxTotalTokens * 0.75)
      const nearStepLimit = maxSteps >= 4 && step >= maxSteps - 3
      if (!windDownSent && (nearTokenLimit || nearStepLimit) && step < maxSteps) {
        windDownSent = true
        messages.push(createUserMessage({
          content: [{
            type: 'text',
            text: 'Budget checkpoint: stop gathering further context and execute your remaining Phase 3/4 write operations (`dream_memory_save`, `dream_memory_confirm`, `dream_memory_delete`, `dream_memory_pin`, `dream_memory_link`) now, then finish with a brief summary.',
          }],
          source: { kind: 'experimental-memory-dream' },
        }))
      }
    }

    const stepSummary = lastText !== ''
      ? lastText
      : `Reached step limit (${String(maxSteps)}) after ${String(toolset.mutations.length)} operation(s).`
    return { outcome: makeOutcome('completed', stepSummary, undefined, true), trace }
  } catch (error: unknown) {
    /* v8 ignore start -- abort during prepareCall or tool execution before stream finish */
    if (signal?.aborted === true) {
      return {
        outcome: makeOutcome('skipped', lastText || 'Dream run cancelled.', 'cancelled'),
        trace,
      }
    }
    /* v8 ignore stop */
    const reason = error instanceof Error ? error.message : String(error)
    return {
      outcome: makeOutcome('failed', lastText || 'Dream run failed.', reason),
      trace,
    }
  }
}
