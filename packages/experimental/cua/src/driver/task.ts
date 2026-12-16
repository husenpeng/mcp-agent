/**
 * `cua_task` model tool: runs one natural-language desktop task through the
 * shared HTTP CUA driver on an authorized application window. Model-visible
 * input is the task and an app selector; model-visible output is the terminal
 * status, summary, action list, optional pending confirmation, and token usage.
 * @module @tomato/cua/driver/task
 */
import { Buffer } from 'node:buffer'
import { z } from 'zod'
import type { Context } from '@tomato/cordis'
import type { ToolDefinition, ToolRunContext } from '@tomato/tools'
import type { JsonValue } from '@tomato/util-values'
import { createCuaApi } from '../api.ts'
import { NativeScreenshotResult } from '../protocol.ts'
import type { CuaApp, CuaOperation, CuaWindow, CuaWindowInfo } from '../types.ts'
import type { CuaConfig } from '../index.ts'
import { gridToRelative } from './parser.ts'
import { screenDriverAction, type DriverSafetyInput } from './safety.ts'
import { runCuaDriver } from './loop.ts'
import type { DriverAction, DriverActionOutcome, DriverBackend, DriverRawFrame, DriverRunResult } from './types.ts'

/** Registered routing rule appended to the CUA system guidance when `cua_task` is available. */
export const CUA_TASK_GUIDANCE = `

Desktop task routing: when the user asks you to operate their computer or desktop, for example "你来操作我的电脑执行……", "operate my computer", or another request to click and type in visible applications, call cua_task instead of driving cua_run_code step by step. Pass the complete task in task and the target app selector in app (application name, bundle id, absolute path, or running pid; use cua.listApps() directly in PTC or through cua_run_code otherwise if you need to discover apps). Pass windowId when the app has several windows. cua_task runs an autonomous visual driver and returns a summary. Use cua_run_code for custom programs, accessibility-tree inspection, or when cua_task reports it cannot proceed.`

/** Tool description exposed to the main model. */
export const CUA_TASK_DESCRIPTION = 'Run a desktop task end-to-end with an autonomous visual driver. '
  + 'Use this when the user asks you to operate their computer or desktop. '
  + 'The driver observes one window at a time, chooses actions from screenshots, applies application authorization and safety checks, and returns a summary. '
  + 'Prefer this over writing cua_run_code programs for ordinary "click and type in this app" tasks.'

const TaskArguments = z.object({
  task: z.string().min(1).describe('Complete natural-language task for the driver, including any details the user supplied.'),
  app: z.string().min(1).describe('Application selector accepted by cua.getApp: application name, bundle id, absolute path, or running pid string.'),
  windowId: z.string().min(1).optional().describe('Target window id when the app has several windows; omit when only one visible window exists.'),
}).strict()

/** Internal nested execution extension understood by the CUA screenshot branch. */
type NestedExecution = ToolRunContext & { transientFrame?: boolean }

/** Dependencies shared by the `cua_task` tool factory. */
export interface CuaTaskRuntime {
  readonly ctx: Context
  readonly config: CuaConfig
  readonly tool: ToolDefinition
}

/**
 * Decide whether a partial driver route is configured; fail loud on half a route.
 * @param config - Validated CUA configuration.
 * @returns Provider/model strings when both are configured, otherwise undefined.
 */
function driverRoute(config: CuaConfig): { provider: string; model: string } | undefined {
  const provider = config.driverProvider?.trim() ?? ''
  const model = config.driverModel?.trim() ?? ''
  if (provider === '' && model === '') return undefined
  if (provider === '' || model === '') {
    throw new Error('@tomato/cua: set both driverProvider and driverModel to enable cua_task, or leave both unset')
  }
  return { provider, model }
}

/** Human-readable error text with stack detail stripped. */
function describeError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  return text.replace(/\s+/gu, ' ').trim().slice(0, 400) || 'unknown error'
}

/** Convert one CUA action result into a driver outcome. */
function dispatched(outcome: { dispatched: boolean }): DriverActionOutcome {
  return outcome.dispatched
    ? { status: 'ok', detail: 'dispatched' }
    : { status: 'error', reason: 'The application did not dispatch the action; read a fresh state before retrying.' }
}

/** Poll interval while waiting for a launched application's first window. */
const WINDOW_POLL_MS = 200

/** Sleep briefly or resolve early when cancelled. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) { resolve(); return }
    const timer = setTimeout(done, ms)
    function done(): void {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    signal.addEventListener('abort', done, { once: true })
  })
}

/**
 * Wait for a capturable window after application launch, then choose the target window.
 * @param app - Authorized application selected for the task.
 * @param requestedId - Explicit window id supplied by the caller, if any.
 * @param appLabel - Application name or selector used in diagnostics.
 * @param waitMs - Maximum time to wait for the first usable or requested window.
 * @param signal - Cancellation for the wait.
 * @returns The selected window description.
 */
async function resolveWindow(
  app: CuaApp,
  requestedId: string | undefined,
  appLabel: string,
  waitMs: number,
  signal: AbortSignal,
): Promise<CuaWindowInfo> {
  const deadline = Date.now() + waitMs
  let windows = await app.getWindows()
  for (;;) {
    if (requestedId !== undefined) {
      const requested = windows.find(window => window.windowId === requestedId)
      if (requested !== undefined) return requested
    } else {
      const usable = windows.filter(window => window.bounds.width > 0 && window.bounds.height > 0)
      if (usable.length === 1) return usable[0] as CuaWindowInfo
      if (usable.length > 1) {
        const visible = usable.filter(window => window.isOnScreen)
        if (visible.length === 1) return visible[0] as CuaWindowInfo
        const listed = usable.map(window => `${JSON.stringify(window.title || '(untitled)')}=${window.windowId}`).join(', ')
        throw new Error(`Application ${appLabel} has several windows (${listed}); call cua_task again with windowId.`)
      }
    }
    if (signal.aborted) throw new Error('Window lookup was cancelled.')
    if (Date.now() >= deadline) {
      if (requestedId !== undefined) {
        throw new Error(`Window ${JSON.stringify(requestedId)} was not found for application ${JSON.stringify(appLabel)}.`)
      }
      throw new Error(`Application ${appLabel} exposed no capturable window within ${waitMs} ms. Open a document window in the app first or retry.`)
    }
    await pause(Math.min(WINDOW_POLL_MS, Math.max(0, deadline - Date.now())), signal)
    windows = await app.getWindows()
  }
}

/**
 * Create the `cua_task` tool when a driver route is configured.
 * @param runtime - CUA plugin context, validated configuration, and internal native tool.
 * @returns The tool definition, or undefined when no driver route is configured.
 */
export function createCuaTaskTool(runtime: CuaTaskRuntime): ToolDefinition | undefined {
  const route = driverRoute(runtime.config)
  if (route === undefined) return undefined
  const { ctx, config, tool } = runtime
  const nested = (execution: ToolRunContext, signal: AbortSignal, operation: CuaOperation, transientFrame = false): NestedExecution => {
    const args = { method: operation.method, params: operation.params }
    if (transientFrame) {
      return { ...execution, signal, name: 'cua', arguments: args, transientFrame: true }
    }
    return { ...execution, signal, name: 'cua', arguments: args }
  }
  const dispatchCua = (execution: ToolRunContext): ((operation: CuaOperation) => Promise<JsonValue>) =>
    async (operation) => {
      const raw = await tool.execute(
        { method: operation.method, params: operation.params },
        nested(execution, execution.signal, operation),
      )
      return raw as JsonValue
    }

  return {
    name: 'cua_task',
    description: CUA_TASK_DESCRIPTION,
    parameters: { ...z.toJSONSchema(TaskArguments), type: 'object' },
    output: { schema: {}, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    timeoutMs: config.driverMaxDurationMs + 15_000,
    async execute(rawArgs, execution): Promise<JsonValue> {
      const args = TaskArguments.parse(rawArgs)
      const llm = ctx.get('llm')
      const attachments = ctx.get('attachments')
      if (llm === undefined) throw new Error('cua_task requires the llm service')
      if (attachments === undefined) throw new Error('cua_task requires the attachment service')
      const signal = execution.signal
      const api = createCuaApi(dispatchCua(execution))
      const capabilities = await api.getCapabilities()
      const app: CuaApp = await api.getApp(args.app)
      const chosen = await resolveWindow(app, args.windowId, args.app, config.driverWindowWaitMs, signal)
      const appLabel = chosen.appName.trim() !== '' ? chosen.appName : args.app
      const title = chosen.title.trim() !== '' ? chosen.title : '(untitled)'
      const window = await app.getWindow(chosen.windowId)
      const keyboard: Pick<CuaApp | CuaWindow, 'typeText' | 'pressKey'> = capabilities.keyboard.includes('app') ? app : window

      const screenshot = async (executionSignal: AbortSignal): Promise<DriverRawFrame> => {
        const operation = { method: 'screenshot', params: { appHandle: app.appHandle, windowId: window.windowId } } as const
        try {
          const raw = await tool.execute(
            { method: operation.method, params: operation.params },
            nested(execution, executionSignal, operation, true),
          )
          const parsed = NativeScreenshotResult.parse(raw)
          if (parsed.windowId !== window.windowId) throw new Error('screenshot belongs to another window')
          return {
            data: Buffer.from(parsed.data, 'base64'),
            mediaType: parsed.mimeType,
            width: parsed.pixelWidth,
            height: parsed.pixelHeight,
          }
        } catch (error) {
          throw new Error(`Could not capture window ${window.windowId}: ${describeError(error)}`)
        }
      }

      const backend: DriverBackend = {
        observe: screenshot,
        authorize(action) {
          const verdict = screenDriverAction(describeSafety(action, appLabel, `${appLabel} — ${title}`))
          return { decision: verdict.decision, reason: verdict.reason }
        },
        async execute(action, executionSignal) {
          const x = 'x' in action ? gridToRelative(action.x) : 0
          const y = 'y' in action ? gridToRelative(action.y) : 0
          try {
            switch (action.kind) {
              case 'move':
                return dispatched(await window.mouseMove([x, y], { relative: true }))
              case 'click':
                return dispatched(await window.click([x, y], { relative: true }))
              case 'double':
                return dispatched(await window.click([x, y], { clickCount: 2, relative: true }))
              case 'right':
                return dispatched(await window.click([x, y], { mouseButton: 'right', relative: true }))
              case 'drag':
                return dispatched(await window.drag(
                  [gridToRelative(action.fromX), gridToRelative(action.fromY)],
                  [gridToRelative(action.toX), gridToRelative(action.toY)],
                  { relative: true },
                ))
              case 'scroll':
                return dispatched(await window.scroll({
                  x, y, deltaLinesX: action.dx, deltaLinesY: action.dy, relative: true,
                }))
              case 'type':
                return dispatched(await keyboard.typeText(action.text))
              case 'press':
                return dispatched(await keyboard.pressKey(action.key, [...action.modifiers]))
              case 'wait':
                return { status: 'error', reason: 'wait is handled by the driver loop' }
            }
          } catch (error) {
            if (executionSignal.aborted) return { status: 'error', reason: 'The action was cancelled.' }
            return { status: 'error', reason: describeError(error) }
          }
        },
      }

      const result: DriverRunResult = await runCuaDriver({
        llm,
        attachments,
        route,
        backend,
        task: args.task,
        environment: `${appLabel} — window ${JSON.stringify(title)} (windowId ${window.windowId}); coordinates are relative to this window screenshot.`,
        config: {
          maxTurns: config.driverMaxTurns,
          maxDurationMs: config.driverMaxDurationMs,
          maxTokens: config.driverMaxTokens,
          maxOutputTokens: config.driverMaxOutputTokens,
        },
        signal,
      })
      return taskJson(result)
    },
  }
}

/** Describe one parsed driver action for local Stage-1 safety rules. */
function describeSafety(action: DriverAction, appName: string, targetSummary: string): DriverSafetyInput {
  const actionKind = (() => {
    switch (action.kind) {
      case 'double':
      case 'right':
        return 'click' as const
      case 'type':
        return 'typeText' as const
      case 'press':
        return 'pressKey' as const
      case 'wait':
        return 'other' as const
      default:
        return action.kind
    }
  })()
  if (action.kind === 'press') {
    return { action: actionKind, key: action.key, modifiers: action.modifiers, appName, inspected: true, targetSummary }
  }
  if (action.kind === 'type') {
    return { action: actionKind, text: action.text, appName, inspected: true, targetSummary }
  }
  return { action: actionKind, appName, inspected: true, targetSummary }
}

/** Canonical lossless-JSON value returned to the main model. */
function taskJson(result: DriverRunResult): JsonValue {
  return {
    status: result.status,
    summary: result.summary,
    turns: result.turns,
    actions: [...result.actions],
    ...result.messages.length > 0 ? { messages: [...result.messages] } : {},
    ...result.pending === undefined ? {} : {
      pendingConfirmation: { action: result.pending.action, reason: result.pending.reason },
    },
    usage: { ...result.usage },
    ...result.error === undefined ? {} : { error: result.error },
  }
}
