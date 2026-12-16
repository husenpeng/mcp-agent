/**
 * Streaming HTTP CUA driver loop. Each turn sends one fresh screenshot plus a
 * bounded state text, consumes streamed text deltas, parses complete command
 * lines immediately, and executes them through the backend while the model is
 * still writing. Completed lines never carry over; the next turn starts from a
 * fresh observation and rebuilt context.
 * @module @tomato/cua/driver/loop
 */
import type { RequestMessage, TokenUsage } from '@tomato/llm'
import { frameDigest, registerDriverFrame } from './image.ts'
import { parseDriverLine } from './parser.ts'
import { buildDriverContext, DRIVER_SYSTEM_PROMPT, pushDriverFeedback } from './prompt.ts'
import type {
  DriverAction,
  DriverActionOutcome,
  DriverPendingAction,
  DriverRawFrame,
  DriverRunOptions,
  DriverRunResult,
  DriverSafetyVerdict,
  DriverStatus,
} from './types.ts'

/** Counters accumulated while one run proceeds. */
interface RunState {
  turns: number
  readonly actions: string[]
  readonly messages: string[]
  readonly usage: { inputTokens: number; outputTokens: number }
}

/**
 * Convert one thrown error to bounded text for results and feedback.
 * @param error - Thrown backend or LLM failure.
 * @returns One-line description without stack details.
 */
function errorText(error: unknown): string {
  const detail = error instanceof Error ? error.message : String(error)
  const normalized = detail.replace(/\s+/gu, ' ').trim()
  return normalized.length > 300 ? `${normalized.slice(0, 299)}…` : normalized || 'unknown error'
}

/**
 * Sleep until the duration elapses or the signal aborts.
 * @param ms - Milliseconds to wait.
 * @param signal - Cancellation for the wait.
 * @returns Resolves when the wait ends, whether elapsed or aborted.
 */
function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) { resolve(); return }
    const onAbort = (): void => { clearTimeout(timer); resolve() }
    const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve() }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Build one terminal result from the run state.
 * @param state - Mutable run counters and logs.
 * @param status - Terminal status.
 * @param summary - Model summary or terminal explanation.
 * @param pending - Optional risky action requiring confirmation.
 * @param error - Optional failure detail.
 * @returns Immutable result snapshot.
 */
function finish(
  state: RunState,
  status: DriverStatus,
  summary: string,
  pending?: DriverPendingAction,
  error?: string,
): DriverRunResult {
  return {
    status,
    summary,
    turns: state.turns,
    actions: [...state.actions],
    messages: [...state.messages],
    ...pending === undefined ? {} : { pending },
    usage: { ...state.usage },
    ...error === undefined ? {} : { error },
  }
}

/** Turn-local values mutated by streaming callbacks and awaited handlers. */
interface TurnState {
  doneSummary: string | undefined
  pending: DriverPendingAction | undefined
  turnActed: boolean
  halted: boolean
  streamError: string | undefined
  stopReasonAborted: boolean
}

/**
 * Run the streaming HTTP CUA driver until completion, a stop condition, or cancellation.
 * @param options - Model route, backend, task, limits, and caller signal.
 * @returns Terminal status, summary, action list, optional pending action, and token usage.
 */
export async function runCuaDriver(options: DriverRunOptions): Promise<DriverRunResult> {
  const { llm, route, backend, attachments, task, signal, config } = options
  const startedAt = Date.now()
  const state: RunState = { turns: 0, actions: [], messages: [], usage: { inputTokens: 0, outputTokens: 0 } }
  const feedback: string[] = []
  const progress = { lastDigest: undefined as string | undefined, previousTurnActed: false, unchangedFrames: 0, emptyTurns: 0 }
  const isAborted = (): boolean => signal.aborted
  const totalUsage = (): number => state.usage.inputTokens + state.usage.outputTokens

  for (let turn = 1; turn <= config.maxTurns; turn += 1) {
    state.turns = turn
    if (isAborted()) return finish(state, 'aborted', 'The task was cancelled.')
    if (Date.now() - startedAt >= config.maxDurationMs) {
      return finish(state, 'timeout', `Stopped after ${config.maxDurationMs} ms at turn ${turn}.`)
    }
    if (totalUsage() >= config.maxTokens) {
      return finish(state, 'token_budget', `Stopped after reaching the ${config.maxTokens}-token budget.`)
    }

    let raw: DriverRawFrame
    try {
      raw = await backend.observe(signal)
    } catch (error) {
      if (isAborted()) return finish(state, 'aborted', 'The task was cancelled.')
      return finish(state, 'error', `Could not capture the screen: ${errorText(error)}`, undefined, errorText(error))
    }

    let registered: Awaited<ReturnType<typeof registerDriverFrame>>
    try {
      registered = await registerDriverFrame(attachments, raw)
    } catch (error) {
      if (isAborted()) return finish(state, 'aborted', 'The task was cancelled.')
      return finish(state, 'error', `Could not prepare the screenshot: ${errorText(error)}`, undefined, errorText(error))
    }
    const { frame, handle } = registered
    const digest = frameDigest(frame.data)
    if (progress.previousTurnActed && progress.lastDigest === digest) {
      progress.unchangedFrames += 1
      if (progress.unchangedFrames >= 2) {
        handle.release()
        return finish(state, 'no_screen_change', 'The screen did not change after two consecutive action turns; stopping.')
      }
    } else {
      progress.unchangedFrames = 0
    }
    progress.lastDigest = digest

    const controller = new AbortController()
    const turnSignal = AbortSignal.any([signal, controller.signal])
    const isTurnAborted = (): boolean => turnSignal.aborted
    const turnState: TurnState = {
      doneSummary: undefined,
      pending: undefined,
      turnActed: false,
      halted: false,
      streamError: undefined,
      stopReasonAborted: false,
    }
    let turnInput = 0
    let turnOutput = 0

    const applyUsage = (usage: TokenUsage): void => {
      turnInput = usage.inputTokens
      turnOutput = usage.outputTokens
    }

    const handleLine = async (rawLine: string): Promise<boolean> => {
      const parsed = parseDriverLine(rawLine)
      if (parsed.type === 'invalid') {
        if (rawLine.trim() !== '') pushDriverFeedback(feedback, `Rejected line: ${parsed.reason}`)
        return true
      }
      if (parsed.type === 'say') {
        const text = parsed.text.trim()
        if (text !== '') {
          state.messages.push(text)
          pushDriverFeedback(feedback, `Said to user: ${text}`)
        }
        return true
      }
      if (parsed.type === 'done') {
        turnState.doneSummary = parsed.summary.trim()
        return false
      }
      const action: DriverAction = parsed.action
      if (action.kind === 'wait') {
        await wait(action.ms, turnSignal)
        return !isTurnAborted()
      }

      if (backend.authorize !== undefined) {
        let verdict: DriverSafetyVerdict
        try {
          verdict = await backend.authorize(action, turnSignal)
        } catch (error) {
          pushDriverFeedback(feedback, `Blocked ${parsed.raw}: ${errorText(error)}`)
          return false
        }
        if (isTurnAborted()) return false
        if (verdict.decision === 'require_confirm') {
          turnState.pending = { action: parsed.raw, reason: verdict.reason ?? 'This action needs the user\'s confirmation.' }
          return false
        }
        if (verdict.decision === 'block') {
          pushDriverFeedback(feedback, `Blocked ${parsed.raw}: ${verdict.reason ?? 'not allowed'}`)
          return false
        }
      }

      let outcome: DriverActionOutcome
      try {
        outcome = await backend.execute(action, turnSignal)
      } catch (error) {
        outcome = { status: 'error', reason: errorText(error) }
      }
      if (isAborted()) {
        turnState.stopReasonAborted = true
        return false
      }
      switch (outcome.status) {
        case 'ok':
          state.actions.push(parsed.raw)
          turnState.turnActed = true
          pushDriverFeedback(feedback, outcome.detail === undefined || outcome.detail === ''
            ? `Executed ${parsed.raw}`
            : `Executed ${parsed.raw}: ${outcome.detail}`)
          return true
        case 'error':
          pushDriverFeedback(feedback, `Failed ${parsed.raw}: ${outcome.reason}`)
          return false
        case 'blocked':
          pushDriverFeedback(feedback, `Blocked ${parsed.raw}: ${outcome.reason}`)
          return false
        case 'needs_confirmation':
          turnState.pending = { action: parsed.raw, reason: outcome.reason }
          return false
      }
    }

    try {
      const call = await llm.prepareCall({
        provider: route.provider,
        model: route.model,
        maxTokens: config.maxOutputTokens,
      }, turnSignal)
      const context = buildDriverContext({
        task,
        ...options.environment === undefined ? {} : { environment: options.environment },
        turn,
        maxTurns: config.maxTurns,
        frame,
        feedback,
      })
      const message: RequestMessage = {
        role: 'user',
        content: [
          { type: 'image', attachment: handle.ref },
          { type: 'text', text: context },
        ],
      }
      const messages: RequestMessage[] = [message]
      let buffer = ''
      const consume = async (text: string): Promise<boolean> => {
        buffer += text
        let newline = buffer.indexOf('\n')
        while (newline !== -1) {
          const line = buffer.slice(0, newline)
          buffer = buffer.slice(newline + 1)
          const keepGoing = await handleLine(line)
          if (!keepGoing) return false
          newline = buffer.indexOf('\n')
        }
        return true
      }

      const stream = call.stream({
        ...call.config,
        system: DRIVER_SYSTEM_PROMPT,
        messages,
        purpose: 'cua-driver',
        signal: turnSignal,
      })
      for await (const chunk of stream) {
        if (isAborted()) { turnState.stopReasonAborted = true; break }
        if (chunk.type === 'text-delta') {
          const keepGoing = await consume(chunk.text)
          if (!keepGoing) { turnState.halted = true; controller.abort(); break }
        } else if (chunk.type === 'usage') {
          applyUsage(chunk.usage)
        } else if (chunk.type === 'finish') {
          if (chunk.reason.kind === 'error') {
            turnState.streamError = errorText(new Error(chunk.reason.failure.message))
          } else if (chunk.reason.kind === 'aborted') {
            if (isAborted()) turnState.stopReasonAborted = true
            else turnState.streamError = errorText(new Error(chunk.reason.failure.message))
          }
        }
      }
      if (!turnState.halted && !turnState.stopReasonAborted && buffer.trim() !== '') {
        await handleLine(buffer)
      }
    } catch (error) {
      if (isTurnAborted() && !isAborted()) {
        // A stop condition aborted the stream after a complete line; the line's
        // result (done, confirmation, or failure) is already recorded.
      } else if (isAborted()) {
        turnState.stopReasonAborted = true
      } else {
        turnState.streamError = errorText(error)
      }
    } finally {
      controller.abort()
      handle.release()
    }

    state.usage.inputTokens += turnInput
    state.usage.outputTokens += turnOutput
    options.onUsage?.({ inputTokens: turnInput, outputTokens: turnOutput })

    if (turnState.stopReasonAborted || isAborted()) return finish(state, 'aborted', 'The task was cancelled.')
    if (turnState.doneSummary !== undefined) return finish(state, 'done', turnState.doneSummary)
    if (turnState.pending !== undefined) {
      return finish(state, 'needs_confirmation',
        `Action requires confirmation: ${turnState.pending.action} (${turnState.pending.reason})`, turnState.pending)
    }
    if (turnState.streamError !== undefined) {
      return finish(state, 'error', `Model request failed: ${turnState.streamError}`, undefined, turnState.streamError)
    }

    if (turnState.turnActed) {
      progress.emptyTurns = 0
    } else {
      progress.emptyTurns += 1
      if (progress.emptyTurns >= 2) {
        return finish(state, 'no_progress', 'No executable command was produced for two consecutive turns; stopping.')
      }
    }
    progress.previousTurnActed = turnState.turnActed
    if (turn === config.maxTurns) {
      return finish(state, 'max_turns', `Stopped after reaching the ${config.maxTurns}-turn limit.`)
    }
    if (totalUsage() >= config.maxTokens) {
      return finish(state, 'token_budget', `Stopped after reaching the ${config.maxTokens}-token budget.`)
    }
    if (Date.now() - startedAt >= config.maxDurationMs) {
      return finish(state, 'timeout', `Stopped after ${config.maxDurationMs} ms at turn ${turn}.`)
    }
  }
  return finish(state, 'max_turns', `Stopped after reaching the ${config.maxTurns}-turn limit.`)
}
