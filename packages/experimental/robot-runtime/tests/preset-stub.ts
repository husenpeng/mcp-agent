/**
 * Test stand-in for the agent-preset registry. It records the composition the
 * runtime registers and applies that composition to the Agent scope, so an
 * integration test can exercise the production loop without loading the
 * `@tomato/robot-agent` package through the Loader. The real package and its
 * Loader mount are covered by the robot app composition test.
 */
import type { Context } from '@tomato/cordis'
import type {} from '@tomato/system-prompt'
import type {} from '@tomato/tools'

/** Composition fields the runtime registers for one robot. */
interface StubConfig {
  readonly promptText: string
  readonly allow?: readonly string[]
  readonly deny?: readonly string[]
  readonly skills?: readonly string[]
}

/**
 * Provide a recording preset registry on one Host context.
 * @param ctx - context the runtime and Agent loop run on.
 * @returns the recorded compositions by preset id.
 */
export function installPresetStub(ctx: Context): Map<string, StubConfig> {
  const configs = new Map<string, StubConfig>()
  ctx.provide('agentPresets', {
    register: async (definition: { id: string; plugins: readonly { config: StubConfig }[] }) => {
      configs.set(definition.id, definition.plugins[0]?.config as StubConfig)
      return async () => { configs.delete(definition.id) }
    },
    resolve: async (id: string) => ({ id }),
    mount: async (agentCtx: Context, id: string) => {
      const config = configs.get(id)
      if (config !== undefined) {
        agentCtx.systemPrompt.section({ name: 'robot:mission', order: -500, text: config.promptText })
        if (config.allow !== undefined) agentCtx.tools.restrict({ allow: [...config.allow], deny: [...config.deny ?? []] })
        else if ((config.deny ?? []).length > 0) agentCtx.tools.restrict({ deny: [...config.deny ?? []] })
        if ((config.skills ?? []).length > 0) {
          agentCtx.get('skills')?.restrict({ allow: [...config.skills ?? []] })
        }
      }
      return { id }
    },
    list: async () => [],
  } as never)
  return configs
}
