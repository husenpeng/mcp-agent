/**
 * Executes queued robot runs through the robot's hidden Agent preset. It reacts
 * to durable run writes, opens each run in its own conversation Session, drives
 * the run's turns until it settles, and records the outcome through
 * `ctx.robots.finish`. It also registers the conversation provider the Remote
 * controller delegates to and the memory namespace resolver robot Sessions use.
 * @module @tomato/experimental-robot-runtime
 */

import { randomUUID } from 'node:crypto'
import type { AgentHandle } from '@tomato/agent'
import type {} from '@tomato/agent-default-model'
import { brandString } from '@tomato/branded'
import type { Context } from '@tomato/cordis'
import { isTerminalRunState } from '@tomato/experimental-robot'
import type { Run, RunId, RunOutcome } from '@tomato/experimental-robot'
import type {} from '@tomato/experimental-memory'
import { createUserMessage } from '@tomato/llm'
import type {} from '@tomato/mcp-resources'
import type {} from '@tomato/permission-presets'
import type {} from '@tomato/skill'
import { appendPluginRecord } from '@tomato/session'
import type { SessionEvent, SessionId } from '@tomato/session'
import type {} from '@tomato/storage-domain'
import type {} from '@tomato/system-prompt'
import type {} from '@tomato/tools'
import type {} from '@tomato/workspace'
import { z } from 'zod'
import {
  RobotComposition, applyPermissionPreset, robotIdOfPreset,
} from './composition.ts'
import { RobotConversationProvider } from './conversations.ts'
import {
  robotConversationProjectionDefinition, robotRunProjectionDefinition,
} from './projection.ts'

/** Stable Cordis plugin name. */
export const name = 'robot-runtime'

/** Services required before queued runs can execute. */
export const inject = ['agentDefaultModel', 'agents', 'robots', 'sessionProjections', 'sessions']

/** Deployment limits for run execution. */
export const Config = z.object({
  /**
   * Wall-clock milliseconds a run may stay `waiting` for human input before the
   * executor settles it as `cancelled`. A paused run holds the robot's only
   * execution slot and its Agent, so the wait is always bounded.
   */
  pauseTimeoutMs: z.number().int().min(1).default(30 * 60 * 1000),
}).prefault({})

/** Validated run-execution limits. */
export type Config = z.infer<typeof Config>

const ROBOT_DOMAIN = 'tomato_robot'

/** Prefix of a hidden robot agent preset. */
const ROBOT_PRESET_PREFIX = 'robot:'

type TurnEndReason = SessionEvent<'turn/end'>['data']['reason']

function outcomeOf(reason: TurnEndReason | undefined, text: string): RunOutcome {
  if (reason === undefined) return { state: 'failed', error: 'run ended without a turn result' }
  switch (reason.kind) {
    case 'completed':
      return { state: 'succeeded', output: text }
    case 'aborted':
      return { state: 'cancelled' }
    case 'error':
      return { state: 'failed', error: `${reason.error.code}: ${reason.error.message}` }
    default:
      return { state: 'failed', error: `run ended with ${reason.kind}` }
  }
}

/** Most finished runs one new run reads back as context. */
const RUN_CONTEXT_LIMIT = 3

/** Characters one previous run contributes to that context. */
const RUN_CONTEXT_OUTPUT_CHARS = 240

/**
 * Render what one robot did in its recent runs.
 *
 * A robot runs as a fresh conversation each time, so without this block it
 * starts from what the specification and skills know and rediscovers the rest.
 * Reading its own finished runs back gives it the增量 the last run established.
 * @param runs - every stored run of the robot.
 * @param current - run about to start, excluded from its own history.
 * @returns the context text, or '' when no finished run exists.
 */
export function recentRunContext(runs: readonly Run[], current: Run): string {
  const finished = runs
    .filter(run => run.id !== current.id && isTerminalRunState(run.state))
    .sort((left, right) => (right.endedAt ?? right.startedAt) - (left.endedAt ?? left.startedAt))
    .slice(0, RUN_CONTEXT_LIMIT)
  if (finished.length === 0) return ''
  return [
    'Recent runs of this robot:',
    ...finished.map((run) => {
      const at = new Date(run.endedAt ?? run.startedAt).toISOString()
      const detail = run.output ?? run.error ?? ''
      return `- ${at} ${run.state}: ${detail.slice(0, RUN_CONTEXT_OUTPUT_CHARS)}`
    }),
    'Continue from what these runs already established instead of rediscovering it.',
  ].join('\n')
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Why a paused run stopped waiting for human input. */
type ResumeOutcome = 'resumed' | 'terminal' | 'timeout'

/**
 * Mount the queued-run executor, the conversation provider, and the robot
 * memory namespace resolver. It scans existing queued runs on load and follows
 * `domain/changed` writes afterwards; each run drives its own Agent in one
 * conversation Session, across as many turns as the run stays non-terminal.
 * @param ctx - plugin context carrying the robot service and Agent factory.
 * @param config - validated run-execution limits; direct composition without a
 *   configuration gets the schema defaults.
 */
export async function apply(ctx: Context, config: Config = Config.parse({})): Promise<void> {
  await ctx.sessionProjections.register(robotRunProjectionDefinition)
  const conversations = await ctx.sessionProjections.register(robotConversationProjectionDefinition)
  const compositions = new RobotComposition(ctx)
  ctx.plugin(RobotConversationProvider, compositions.prepare.bind(compositions))
  const active = new Map<RunId, AgentHandle>()
  const queued = new Set<RunId>()
  /** One resolver per run a paused executor is waiting on. */
  const stateWaiters = new Map<RunId, () => void>()

  /**
   * Wait until the run's stored state changes or the budget expires.
   * @param id - run the executor waits on.
   * @param millis - remaining wait budget.
   * @returns whether a durable run write woke the waiter.
   */
  const waitForRunWrite = (id: RunId, millis: number): Promise<boolean> => new Promise((resolve) => {
    let settled = false
    const finish = (changed: boolean): void => {
      if (settled) return
      settled = true
      stateWaiters.delete(id)
      clearTimeout(timer)
      resolve(changed)
    }
    const timer = setTimeout(() => { finish(false) }, millis)
    timer.unref()
    stateWaiters.set(id, () => { finish(true) })
  })

  /**
   * Hold a paused run open until it resumes, settles, or exhausts its wait.
   * @param id - run awaiting human input.
   * @returns whether the run resumed, settled, or timed out.
   */
  const awaitResume = async (id: RunId): Promise<ResumeOutcome> => {
    const deadline = Date.now() + config.pauseTimeoutMs
    for (;;) {
      const current = await ctx.robots.run(id)
      if (current === undefined || isTerminalRunState(current.state)) return 'terminal'
      if (current.state !== 'waiting') return 'resumed'
      const remaining = deadline - Date.now()
      if (remaining <= 0) return 'timeout'
      await waitForRunWrite(id, remaining)
    }
  }

  /**
   * Record one run failure without letting the report itself escape.
   * A provider refuses the failure write for a run it no longer holds; that
   * must not become an unhandled rejection after the run has already failed.
   * @param id - run to settle.
   * @param error - failure the run is reporting.
   */
  const settleFailure = async (id: RunId, error: unknown): Promise<void> => {
    try {
      await ctx.robots.finish(id, { state: 'failed', error: messageOf(error) })
    } catch (finishError) {
      /* v8 ignore next -- the local provider refuses failure writes only for runs it no longer holds, and it never deletes a run */
      ctx.logger.warn(`robot run ${id} failed and the failure could not be recorded: ${messageOf(finishError)}`)
    }
  }

  const execute = async (candidate: Run): Promise<void> => {
    let created: AgentHandle | undefined
    let stop: (() => void) | undefined
    try {
      const prepared = await compositions.prepare(candidate.robot)
      const fresh = candidate.sessionId === undefined
      const sessionId = candidate.sessionId ?? brandString<SessionId>(`robot-run-${randomUUID()}`)
      const setup = compositions.setup(prepared.presetId)
      const handle = fresh
        ? await ctx.agents.create({
          sessionId,
          meta: { cwd: prepared.cwd, agentPreset: prepared.presetId },
          agentOptions: prepared.agentOptions,
          setup,
        })
        : await ctx.agents.resume({
          resumeSessionId: sessionId,
          agentOptions: prepared.agentOptions,
          setup,
        })
      created = handle
      await ctx.robots.attachSession(candidate.id, sessionId)
      // Log-only records: clients list conversations from the conversation
      // projection and resolve the run's Session from the run projection. Both
      // precede any other event so their folds start from the links.
      if (conversations.stateOf(handle.agent.session) === null) {
        appendPluginRecord(handle.agent.session, 'plugin:robot/conversation', { robotId: candidate.robot })
      }
      appendPluginRecord(handle.agent.session, 'plugin:robot/run', { robotId: candidate.robot, runId: candidate.id })
      await ctx.sessions.flush(handle.agent.session)
      active.set(candidate.id, handle)
      applyPermissionPreset(ctx, handle.agent.session, prepared.spec)
      let text = ''
      let reason: TurnEndReason | undefined
      stop = ctx.on('session/event', (session, event) => {
        if (session !== handle.agent.session) return
        if (event.type === 'assistant/message') {
          text = event.data.message.content.filter(block => block.type === 'text').map(block => block.text).join('')
        }
        if (event.type === 'turn/end') reason = event.data.reason
      })
      await ctx.robots.advance(candidate.id, 'running')
      // Only a new conversation needs the read-back; a resumed one already holds it.
      const context = fresh ? recentRunContext(await ctx.robots.runs(candidate.robot), candidate) : ''
      handle.agent.followup(createUserMessage({
        content: [{ type: 'text', text: context === '' ? candidate.input.message : `${context}\n\n${candidate.input.message}` }],
        source: { kind: 'user' },
      }))
      for (;;) {
        await handle.agent.whenIdle()
        await ctx.sessions.flush(handle.agent.session)
        const current = await ctx.robots.run(candidate.id)
        if (current === undefined || isTerminalRunState(current.state)) return
        if (current.state === 'waiting') {
          const resumed = await awaitResume(candidate.id)
          if (resumed === 'terminal') return
          if (resumed === 'timeout') {
            await ctx.robots.finish(candidate.id, {
              state: 'cancelled',
              error: 'the run stayed paused for human input until its wait budget expired',
            })
            return
          }
          continue
        }
        await ctx.robots.finish(candidate.id, outcomeOf(reason, text))
        return
      }
    } catch (error: unknown) {
      await settleFailure(candidate.id, error)
    } finally {
      stop?.()
      active.delete(candidate.id)
      stateWaiters.delete(candidate.id)
      if (created !== undefined) {
        try {
          await created.dispose()
        } catch (disposeError) {
          ctx.logger.warn(`robot run ${candidate.id} could not dispose its Agent: ${messageOf(disposeError)}`)
        }
      }
    }
  }

  const dispatch = (candidate: Run): void => {
    // Only a queued run needs a claim. A run the executor already reported on
    // keeps its own Agent, including across a pause.
    if (candidate.state !== 'queued' || queued.has(candidate.id)) return
    queued.add(candidate.id)
    // The executor contains its own failures; this catch is the last resort for a
    // defect in that containment, because an unhandled rejection ends the Host.
    void execute(candidate)
      .catch(
        /* v8 ignore next -- execute contains its own failures; this arm covers a defect in that containment */
        (error: unknown) => settleFailure(candidate.id, error),
      )
      .finally(() => { queued.delete(candidate.id) })
  }

  ctx.on('domain/changed', (change) => {
    if (change.domain !== ROBOT_DOMAIN || change.table !== 'runs' || change.operation !== 'put') return
    const id = brandString<RunId>(change.key)
    const wake = stateWaiters.get(id)
    if (wake !== undefined) {
      stateWaiters.delete(id)
      wake()
    }
    void ctx.robots.run(id).then((candidate) => {
      /* v8 ignore next -- the provider never deletes a run record */
      if (candidate === undefined) return
      if (isTerminalRunState(candidate.state)) {
        const handle = active.get(id)
        if (handle !== undefined) handle.agent.cancel({ kind: 'user' })
        return
      }
      dispatch(candidate)
    }).catch(
      /* v8 ignore next -- a durable storage read rejects only on a store fault; the warning keeps the Host alive */
      (error: unknown) => { ctx.logger.warn(`robot run ${id} could not be read after its record changed: ${messageOf(error)}`) },
    )
  })

  ctx.inject(['memory'], (memoryCtx) => {
    memoryCtx.effect(() => memoryCtx.memory.registerNamespaceResolver(({ session, header }) => {
      const conversation = session === undefined ? undefined : conversations.stateOf(session)
      const robot = conversation?.robotId ?? robotIdOfPreset(header.agentPreset)
      if (robot === undefined) return undefined
      const purpose = compositions.purposeOf(robot)
      return {
        namespace: `${ROBOT_PRESET_PREFIX}${String(robot)}`,
        includeProfile: true,
        pathScoped: true,
        disabled: !compositions.memoryEnabledOf(robot),
        ...(purpose === undefined ? {} : { purpose }),
      }
    }), 'robot-runtime: memory namespace')
  })

  ctx.effect(() => () => Promise.all([...active.values()].map(handle => handle.dispose())))
  ctx.effect(() => () => compositions.dispose())

  void (async () => {
    for (const robot of await ctx.robots.robots()) {
      for (const candidate of await ctx.robots.runs(robot.id)) dispatch(candidate)
    }
  })().catch(
    /* v8 ignore next -- the load scan reads durable storage; the warning keeps the Host alive when that read fails */
    (error: unknown) => { ctx.logger.warn(`robot runtime could not scan queued runs: ${messageOf(error)}`) },
  )
}
