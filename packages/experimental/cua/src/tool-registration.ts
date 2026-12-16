/** Agent-scoped raw CUA and persistent program tool registrations. */
import { extname } from 'node:path'
import type { Context, Fiber } from '@tomato/cordis'
import type { Agent } from '@tomato/agent'
import { createScope, type Scope } from '@tomato/scope'
import NodePtcRuntime from '@tomato/ptc-runtime-node'
import { createRunCodeTool } from '@tomato/tool-executor-ptc/run-code'
import type { ToolDefinition } from '@tomato/tools'
import type { PromptSection } from '@tomato/system-prompt'
import type {} from '@tomato/agent-preset-registry'
import type {} from '@tomato/working-directory'
import type { CuaConfig } from './index.ts'

const programDescription = 'Run a TypeScript program to observe and operate desktop applications. '
  + 'The global cua object is ready to use; retain application and window objects across calls. '
  + 'Only tools.cua is available inside the program. Call other session tools directly. '
  + 'Use inspect(...values) to display selected text and images.'

/** Optional model-facing task tool and its routing guidance. */
export interface CuaTaskToolRegistration {
  readonly tool: ToolDefinition
  readonly guidance: string
}

/**
 * Register raw CUA for its configured PTC preset and a persistent program tool for other presets.
 * @param ctx Provider context owning native calls and registrations.
 * @param config Validated preset selection and dedicated runtime bounds.
 * @param tool Internal native tool; non-PTC Agents can reach it only through the program.
 * @param guidance Raw-tool operation instructions for the configured PTC preset.
 * @param programGuidance Operation instructions available inside cua_run_code.
 * @param task Optional driver task tool registered beside CUA for every composed preset.
 * @returns Exact registration disposer, draining programs before native resources can close.
 */
export function installCuaTools(
  ctx: Context, config: CuaConfig, tool: ToolDefinition, guidance: string, programGuidance: string,
  task?: CuaTaskToolRegistration,
): () => void | Promise<void> {
  // PTC publishes the installed JS entry; automatic CUA initialization follows the Host's code format.
  const ptcBridgeUrl = JSON.stringify(new URL('../lib/bridge.js', import.meta.url).href)
  const programBridgeUrl = JSON.stringify(new URL(`./bridge${extname(new URL(import.meta.url).pathname)}`, import.meta.url).href)
  const prompt = { name: 'computer-use:@tomato/cua', order: ctx.systemPrompt.getSectionOrder('TOOL_COMPUTER_USE') }
  const taskGuidance = task?.guidance ?? ''
  const taskTools = task === undefined ? [] : [task.tool]
  const rawPrompt: PromptSection = { ...prompt, text: () => {
    const runtime = ctx.get('ptcRuntime')
    const raw = !runtime?.retainsState ? guidance : `${guidance}

In persistent PTC, use the host-provided bridge initialization once and retain the returned objects; cua comes from that bridge and is not a preinstalled global.

Persistent PTC initialization:

\`\`\`ts
var { connectCua } = await import(${ptcBridgeUrl});
var cua = connectCua(() => tools.cua);
\`\`\``
    return `${raw}${taskGuidance}`
  } }
  const programPrompt: PromptSection = { ...prompt, text: `${programGuidance}${taskGuidance}` }
  const register = (scope: Context, definitions: readonly ToolDefinition[], instructions: PromptSection): (() => void) => {
    const removals: (() => void)[] = []
    try {
      for (const definition of definitions) removals.push(scope.tools.register(definition))
      const removePrompt = scope.systemPrompt.section(instructions)
      return () => {
        try { removePrompt() } finally { for (const remove of removals.reverse()) remove() }
      }
    } catch (error) {
      for (const remove of removals.reverse()) remove()
      throw error
    }
  }
  if (config.agentPreset === false) return register(ctx, [tool, ...taskTools], rawPrompt)
  return ctx.inject(['agentPresets', 'tools', 'agents', 'systemPrompt'], (base) => {
    const scopes = new Map<Agent, { scope: Scope; current?: { definitions: readonly ToolDefinition[]; remove: () => void } }>()
    let program: ToolDefinition | undefined
    let programs: Fiber | undefined
    let closing = false
    const modeOf = (agent: Agent): 'raw' | 'program' | undefined => {
      const preset = base.agentPresets.composedPreset(agent.ctx)
      return preset === undefined ? undefined : preset === config.agentPreset ? 'raw' : 'program'
    }
    const sync = (agent: Agent): void => {
      const mode = modeOf(agent)
      const base = mode === 'raw' ? tool : mode === 'program' && program !== undefined ? program : undefined
      const definitions = base === undefined ? undefined : [base, ...taskTools]
      const current = scopes.get(agent)?.current
      if (current !== undefined && definitions !== undefined
        && current.definitions.length === definitions.length
        && definitions.every((definition, index) => current.definitions[index] === definition)) return
      let entry = scopes.get(agent)
      if (entry?.current !== undefined) { entry.current.remove(); delete entry.current }
      if (definitions === undefined) return
      if (entry === undefined) {
        const scope = createScope(agent.ctx, agent)
        entry = { scope }
        scopes.set(agent, entry)
        scope.ctx.effect(() => () => { scopes.delete(agent) }, 'cua.agent-tools')
      }
      const remove = register(entry.scope.ctx, definitions, mode === 'raw' ? rawPrompt : programPrompt)
      entry.current = { definitions, remove }
    }
    const syncAll = (): void => { for (const agent of base.agents.list()) sync(agent) }
    base.effect(function* () {
      yield async () => { await Promise.all([...scopes.values()].map(({ scope }) => scope.dispose())) }
      const runtimeCtx = base.isolate('ptcRuntime')
      const runtime = runtimeCtx.plugin(NodePtcRuntime, {
        ...config.standaloneRunCode.runtime, executionMode: 'persistent-in-memory', scriptPersistence: false,
      })
      yield runtime.dispose
      const initializer = runtimeCtx.plugin({
        name: 'cua-program-initializer', inject: ['ptcRuntime'],
        apply(owner: Context) {
          owner.effect(function* () {
            yield owner.ptcRuntime.registerEnvironmentInitializer(
              `globalThis.cua = (await import(${programBridgeUrl})).connectCua(() => tools.cua);`,
            )
            const child = owner.plugin({
              name: 'cua-program-tools', inject: ['ptcRuntime', 'tools', 'workingDirectory'],
              apply(consumer: Context) {
                const definition = createRunCodeTool(consumer, {
                  name: 'cua_run_code', description: programDescription, runtime: consumer.ptcRuntime,
                  tools: [tool], limits: config.standaloneRunCode.executor,
                })
                consumer.effect(function* () {
                  yield () => {
                    if (program !== definition) return
                    program = undefined
                    syncAll()
                  }
                  program = definition
                  syncAll()
                }, 'cua.program-publication')
              },
            })
            programs = child
            yield () => { programs = undefined }
            yield child.dispose
          }, 'cua.environment-initializer')
        },
      })
      yield initializer.dispose
      yield base.on('agent/created', async ({ agent }) => {
        if (closing) return
        if (modeOf(agent) === 'program') {
          if (runtime.uid !== null) await runtime.await()
          await initializer.await()
          await programs?.await()
          // oxlint-disable-next-line typescript/no-unnecessary-condition -- Provider teardown can run while readiness awaits.
          if (closing) return
          if (modeOf(agent) === 'program' && program === undefined) {
            throw new Error('CUA program tool is unavailable; restore its private runtime and workingDirectory services, or reload the provider')
          }
        }
        sync(agent)
      })
      yield base.on('agent-preset/selected', (id) => {
        const agent = base.agents.get(id)
        if (agent === undefined) return
        try { sync(agent) } catch (error) { base.logger.warn(`CUA tool scope update failed: ${String(error)}`) }
      })
      yield () => {
        closing = true
        program = undefined
        for (const entry of scopes.values()) {
          entry.current?.remove()
          delete entry.current
        }
      }
      syncAll()
    }, 'cua.program-runtime')
  }).dispose
}
