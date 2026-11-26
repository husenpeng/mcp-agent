/**
 * Single structured model call: prepareCall -> stream -> parse.
 * Follows the capture.ts pattern exactly.
 * @module @tomato/memory-dream/call
 */

import { BlockAssembler, createUserMessage } from '@tomato/llm'
import type { Context } from '@tomato/cordis'
import type { Message } from '@tomato/llm'
import { deadline } from '@tomato/timeout'
/** Most reply characters one run record keeps, so an empty plan stays explainable. */
export const MAX_LOGGED_REPLY_CHARS = 2000

import { DREAM_SYSTEM } from './prompt.ts'
import { parseDreamPlan, validatePlanOps } from './plan.ts'
import type { DreamPlan } from './types.ts'

/** Token accounting of one dream call. */
export interface DreamCallUsage {
  readonly inputTokens: number
  readonly outputTokens: number
}

/** Result of one dream model call. A reply that produced no plan still carries its text. */
export type DreamCallResult =
  | {
    readonly status: 'planned'
    readonly plan: DreamPlan
    /** Raw reply text, bounded, so the applied plan stays explainable. */
    readonly reply: string
    readonly usage?: DreamCallUsage | undefined
  }
  | {
    readonly status: 'empty'
    /** Raw reply text, bounded, so an empty plan stays explainable. */
    readonly reply: string
    readonly reason?: string | undefined
    readonly plan?: DreamPlan | undefined
    readonly usage?: DreamCallUsage | undefined
  }
  | {
    readonly status: 'failed'
    readonly reason?: string | undefined
    readonly usage?: DreamCallUsage | undefined
  }

/** Options for one dream call. */
export interface DreamCallOptions {
  readonly provider: string
  readonly model: string
  readonly maxTokens: number
  readonly timeoutMs: number
  readonly input: string
  readonly knownIds: ReadonlySet<string>
  readonly maxPlanOps: number
  readonly signal: AbortSignal
}

/**
 * Make one bounded model call to consolidate memory.
 * @param ctx - context carrying `ctx.llm`.
 * @param options - call configuration.
 * @returns the parsed and validated plan, or a failure reason.
 */
export async function dreamCall(ctx: Context, options: DreamCallOptions): Promise<DreamCallResult> {
  const { provider, model, maxTokens, timeoutMs, input, knownIds, maxPlanOps, signal } = options

  let reply: string
  let usage: DreamCallUsage | undefined
  try {
    using callDeadline = deadline(signal, timeoutMs, 'MEMORY_DREAM_TIMEOUT')
    const call = await ctx.llm.prepareCall({ provider, model, maxTokens, temperature: 0 }, callDeadline.signal)
    const messages: Message[] = [createUserMessage({
      content: [{ type: 'text', text: input }],
      source: { kind: 'experimental-memory-dream' },
    })]
    const assembler = new BlockAssembler()
    for await (const chunk of call.stream({
      ...call.config,
      messages,
      system: DREAM_SYSTEM,
      signal: callDeadline.signal,
    })) {
      assembler.push(chunk)
    }
    const finish = assembler.finish
    if (finish.kind === 'error' || finish.kind === 'aborted') {
      return { status: 'failed', reason: finish.failure.message }
    }
    if (finish.kind === 'max-tokens') {
      return { status: 'failed', reason: 'model reply truncated at max-tokens; reduce chunk size or maxPlanOps' }
    }
    reply = assembler.blocks().flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
    const rawUsage = assembler.usage
    if (rawUsage !== undefined) {
      usage = {
        /* v8 ignore start -- the stream assembler always reports a cached-input count */
        inputTokens: rawUsage.inputTokens + (rawUsage.cacheReadTokens ?? 0),
        /* v8 ignore stop */
        outputTokens: rawUsage.outputTokens,
      }
    }
  } catch (error: unknown) {
    // An interruption of the caller's own signal belongs to that caller; a call
    // deadline expiring is one failed dream call and stays a reported outcome.
    signal.throwIfAborted()
    return { status: 'failed', reason: error instanceof Error ? error.message : String(error) }
  }

  const plan = parseDreamPlan(reply)
  if (plan === undefined) {
    return { status: 'empty', reason: 'no valid JSON plan in reply', reply: reply.slice(0, MAX_LOGGED_REPLY_CHARS) }
  }

  const totalOps = plan.merges.length + plan.proposals.length + plan.promotions.length
    + plan.pins.length + plan.unpins.length + plan.prunes.length
  if (totalOps === 0) {
    return { status: 'empty', plan, usage, reply: reply.slice(0, MAX_LOGGED_REPLY_CHARS) }
  }

  const validated = validatePlanOps(plan, knownIds, maxPlanOps)
  return { status: 'planned', plan: validated, usage, reply: reply.slice(0, MAX_LOGGED_REPLY_CHARS) }
}
