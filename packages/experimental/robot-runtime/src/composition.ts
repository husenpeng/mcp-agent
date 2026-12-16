/**
 * Composition of one robot's Agents: resolves the bound specification against
 * the live deployment, registers the hidden `robot:<id>` preset every
 * conversation mounts, and supplies the same setup to run Agents. Resolution
 * and validation happen before an Agent exists, so a missing skill, plugin, MCP
 * server, model, or permission preset fails loudly instead of silently running
 * a different composition.
 * @module @tomato/experimental-robot-runtime/composition
 */

import type { AgentOptions } from '@tomato/agent'
import { installModelSelection } from '@tomato/agent'
import type { PresetDefinition } from '@tomato/agent-preset-registry'
import type { Config as RobotAgentConfig } from '@tomato/robot-agent'
import type { Context } from '@tomato/cordis'
import { brandString } from '@tomato/branded'
import { MEMORY_READ_TOOLS, MEMORY_WRITE_TOOLS, robotMissionText, withoutBaselineTools } from '@tomato/experimental-robot'
import type { RobotId, RobotSpec } from '@tomato/experimental-robot'
import type { PluginInventorySnapshot } from '@tomato/host-plugin-inventory'
import type { LlmModelInfo } from '@tomato/llm'
import type {} from '@tomato/mcp-resources'
import type {} from '@tomato/permission-presets'
import type { Session } from '@tomato/session'
import type {} from '@tomato/skill'
import type {} from '@tomato/tools'
import type {} from '@tomato/workspace'

/** Agent preset row the runtime registers for each robot. */
const ROBOT_AGENT_ROW = '@tomato/robot-agent'

/**
 * Compaction rows every robot preset mounts beside its capability baseline. The
 * Web composition leaves `compaction-basic`, `command-compact`, and
 * `tool-result-pruner` to agent presets, so a preset that omits them replays one
 * ever-growing history until the routed model refuses it with
 * `CONTEXT_WINDOW_EXCEEDED`; the group isolates the services it publishes, the
 * same way the shipped presets do.
 */
export const ROBOT_COMPACTION_GROUP: PresetDefinition['plugins'][number] = {
  id: 'compaction',
  name: 'cordis:group',
  group: true,
  isolate: { compaction: true, toolResultPruner: true },
  config: [
    { id: 'compaction-basic', name: '@tomato/compaction-basic' },
    { id: 'command-compact', name: '@tomato/command-compact' },
    // Each row keeps its own package defaults, so this composition repeats no
    // deployment tunable.
    { id: 'tool-result-pruner', name: '@tomato/compaction-tool-result-pruner' },
  ],
}

/**
 * Workspace instruction row every robot preset mounts beside its capability
 * baseline. A robot conversation otherwise never sees the workspace
 * `AGENTS.md`: the instruction plugin injects the `workingDirectory` service,
 * which the robot runtime itself does not require, so no earlier row pulled it in.
 */
/**
 * Byte budget for the workspace instruction chain a robot conversation loads.
 * The resident layer (AGENTS.md) is about 11.5 KB, so 32 KB leaves room to grow
 * while still bounding what one robot turn may spend on instructions.
 */
const ROBOT_INSTRUCTION_MAX_BYTES = 32 * 1024

export const ROBOT_INSTRUCTION_ROW: PresetDefinition['plugins'][number] = {
  id: 'agent-instructions',
  name: '@tomato/agent-instructions',
  config: { maxBytes: ROBOT_INSTRUCTION_MAX_BYTES },
}

/** Prefix that namespaces every tool an MCP server registers. */
const MCP_TOOL_PREFIX = 'mcp__'

/** Prefix of every hidden robot preset id. */
const ROBOT_PRESET_PREFIX = 'robot:'

/**
 * Read the robot id a hidden preset id names.
 * @param presetId - agent preset id, or undefined for a Session without one.
 * @returns the robot identity, or undefined for another preset.
 */
export function robotIdOfPreset(presetId: string | undefined): RobotId | undefined {
  if (presetId === undefined || !presetId.startsWith(ROBOT_PRESET_PREFIX)) return undefined
  return brandString<RobotId>(presetId.slice(ROBOT_PRESET_PREFIX.length))
}

/**
 * Stable hidden preset id for one robot.
 * @param robot - robot identity.
 * @returns the preset every conversation of this robot records.
 */
export function robotPresetId(robot: RobotId): string {
  return `${ROBOT_PRESET_PREFIX}${String(robot)}`
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Resolve the directory one robot works in. The specification's first Workspace
 * root wins; an unpinned specification falls back to the deployment's first
 * registered Workspace, then to the Host process directory, so a robot always
 * has an inspectable working directory.
 * @param ctx - runtime context carrying the optional Workspace registry.
 * @param spec - specification of the robot.
 * @returns the absolute working directory the Agent records on its Session.
 */
export function resolveWorkspaceRoot(ctx: Context, spec: RobotSpec): string {
  const declared = spec.capability.workspaceRoots[0]
  if (declared !== undefined) return declared
  const registered = ctx.get('workspaceRegistry')?.list()[0]?.path
  const fallback = registered ?? process.cwd()
  // Compatibility: a specification that declares no root keeps working, but the
  // fallback now names itself in the Host log so a robot whose memory silently
  // moved to another directory is diagnosable instead of invisible.
  ctx.logger.warn(
    `robot specification "${spec.name}" declares no workspace root; using ${fallback}.`
    + ' Republish it with capability.workspaceRoots to pin the directory its memory belongs to.',
  )
  return fallback
}

/**
 * Resolve the model route one robot uses. A specification that names a route is
 * checked against the live deployment, because a removed third-party provider
 * must fail before an Agent exists instead of silently running on another
 * model. A specification that names none keeps the deployment default. The
 * specification's output cap applies to either route, so it also bounds a robot
 * running on the deployment default model.
 * @param ctx - runtime context carrying the LLM registry.
 * @param spec - specification of the robot.
 * @returns the agent route fallback for this robot.
 * @throws when the named provider or model is unavailable, or when the
 *   deployment mounts no LLM registry to verify a named route.
 */
export async function resolveAgentOptions(ctx: Context, spec: RobotSpec): Promise<AgentOptions> {
  const cap = spec.goal.maxOutputTokens
  const limit = cap === undefined ? {} : { maxTokens: cap }
  const selected = spec.goal.model
  if (selected === undefined) return { ...ctx.agentDefaultModel.currentSelection(), ...limit }
  const llm = ctx.get('llm')
  if (llm === undefined) {
    throw new Error('this deployment mounts no LLM registry, so the robot\'s selected model cannot be resolved')
  }
  let models: readonly LlmModelInfo[]
  try {
    models = await llm.listModels(selected.provider)
  } catch (error) {
    throw new Error(`robot model provider "${selected.provider}" is unavailable: ${messageOf(error)}`)
  }
  const model = models.find(entry => entry.id === selected.model)
  if (model === undefined) {
    throw new Error(
      `robot model "${selected.provider}/${selected.model}" is unavailable in this deployment.`
      + ' Republish the robot specification with a model this deployment advertises.',
    )
  }
  if (model.blockedReason !== undefined) {
    throw new Error(`robot model "${selected.provider}/${selected.model}" is blocked: ${model.blockedReason}`)
  }
  return { provider: selected.provider, model: selected.model, ...limit }
}

/** Capability filters one robot's Agents apply. */
interface RobotCapabilities {
  /** Tool allow list; present when the robot must exclude registered MCP tools it did not select. */
  readonly allow?: readonly string[]
  /** Tool names the specification forbids, merged with the memory grants' denials. */
  readonly deny: readonly string[]
}

// The memory tool names come from the robot baseline so a specification filter
// can recognize them without a second list drifting from the first.

/**
 * Whether a robot keeps memory. Memory is on by default so robot Sessions get
 * the same recall, request snapshot, capture, and dreaming as workspace
 * Sessions; only an explicit `memory.enabled: false` turns it off, which also
 * removes the memory tools and disables the robot's namespace.
 * @param spec - specification of the robot.
 * @returns whether memory tools and its namespace stay active.
 */
export function memoryEnabled(spec: RobotSpec): boolean {
  return spec.memory.enabled !== false
}

/**
 * Resolve the specification's skill, plugin, and MCP selections against the
 * live deployment, then merge the memory grants into the tool deny list. A
 * selection that no mounted service or configured server can satisfy fails
 * before an Agent is created, because silently running without a requested
 * capability would misreport what the robot did.
 * @param ctx - runtime context carrying the optional skill, plugin, tool, and MCP services.
 * @param spec - specification of the robot.
 * @param cwd - the robot's working directory, which selects project skills.
 * @returns the restrictions to apply in the preset.
 * @throws when a selected skill, plugin, or MCP server is not available.
 */
async function resolveCapabilities(ctx: Context, spec: RobotSpec, cwd: string): Promise<RobotCapabilities> {
  const skills = spec.capability.skills
  if (skills.length > 0) {
    const registry = ctx.get('skills')
    if (registry === undefined) throw new Error('this deployment mounts no skill registry, so the selected skills cannot load')
    const available = new Set((await registry.list({ cwd })).map(skill => skill.name))
    const missing = skills.filter(name => !available.has(name))
    if (missing.length > 0) throw new Error(`unavailable skill${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}`)
  }

  const plugins = spec.capability.plugins
  if (plugins.length > 0) {
    const inventory = ctx.get('pluginInventory') as { list(): Promise<PluginInventorySnapshot> } | undefined
    if (inventory === undefined) {
      throw new Error('this deployment mounts no plugin inventory, so the selected plugins cannot be verified')
    }
    const active = new Set((await inventory.list()).entries
      .filter(entry => entry.enabled && entry.fiberPhase === 'active')
      .map(entry => entry.moduleName))
    const missing = plugins.filter(name => !active.has(name))
    if (missing.length > 0) throw new Error(`unavailable plugin${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}`)
  }

  const servers = spec.capability.mcpServers
  if (servers.length > 0) {
    const mounted = ctx.get('mcpResources')?.list() ?? []
    const missing = servers.filter(name => !mounted.includes(name))
    if (missing.length > 0) throw new Error(`unavailable MCP server${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}`)
  }

  const definitions = ctx.get('tools')?.definitions() ?? []
  const registered = new Set(definitions.map(tool => tool.name))
  const memory = memoryEnabled(spec)
  const memoryDeny = memory ? [] : [...MEMORY_READ_TOOLS, ...MEMORY_WRITE_TOOLS]
    .filter(name => registered.has(name))
  // A specification's allow list narrows the deployment catalog; memory is a
  // robot-wide capability rather than a filterable one, so the memory tools stay
  // beside whatever the list keeps whenever memory is on.
  const memoryAllow = memory ? [...MEMORY_READ_TOOLS, ...MEMORY_WRITE_TOOLS]
    .filter(name => registered.has(name)) : []
  // The preset supplies the robot baseline itself and inherits the deployment's
  // memory tools, so a baseline name in a filter would name a tool this scope
  // cannot restrict. The baseline therefore stays outside the filter: a
  // specification that lists one of its capabilities keeps the capability and
  // filters only the surrounding catalog. The memory switch is not a filter, so
  // its denial list is applied after that drop.
  const deny = [...withoutBaselineTools(spec.capability.tools.deny), ...memoryDeny]
  const mcpTools = definitions.filter(tool => tool.name.startsWith(MCP_TOOL_PREFIX))
  // A filter that named only baseline capabilities leaves the surrounding
  // catalog unfiltered, because an empty allow list means "no filter".
  const declared = withoutBaselineTools(spec.capability.tools.allow)
  if (mcpTools.length === 0) {
    const allow = [...declared, ...memoryAllow]
    return { ...allow.length > 0 ? { allow } : {}, deny }
  }

  // A robot sees MCP tools only from servers it names; the selection is an
  // allow list over the registered names because the servers are mounted by
  // the deployment, not created per run.
  const selected = new Set(servers)
  const kept = mcpTools
    .filter(tool => [...selected].some(server => tool.name.startsWith(`${MCP_TOOL_PREFIX}${server}__`)))
    .map(tool => tool.name)
  const native = definitions.filter(tool => !tool.name.startsWith(MCP_TOOL_PREFIX)).map(tool => tool.name)
  return {
    allow: [...new Set([...declared.length > 0 ? declared : native, ...kept, ...memoryAllow])],
    deny,
  }
}

/**
 * Validate the permission preset one specification names. A deployment that
 * mounts no permission catalog keeps the composed defaults, matching the run
 * path; a mounted catalog that does not offer the name fails before an Agent
 * exists, because the robot declared a policy this deployment does not have.
 * @param ctx - runtime context that may carry the permission catalog.
 * @param spec - specification being executed.
 * @throws when the named preset is unavailable.
 */
function verifyPermissionPreset(ctx: Context, spec: RobotSpec): void {
  const presets = ctx.get('permissionPresets')
  if (presets === undefined) return
  const name = spec.capability.permissionPreset
  if (name === '') return
  const offered = presets.catalog().options.some(option => option.value === name)
  if (!offered) {
    throw new Error(
      `robot permission preset "${name}" is unavailable in this deployment.`
      + ' Republish the robot specification with a preset this deployment registers.',
    )
  }
}

/**
 * Apply the specification's permission preset to one Session owned by the
 * robot. A preset the deployment does not register throws before the first
 * turn, so the Session ends with the reason instead of running under a policy
 * the specification did not choose.
 * @param ctx - runtime context that may carry the permission catalog.
 * @param session - Session the robot owns.
 * @param spec - specification being executed.
 * @throws when the named preset is unavailable.
 */
export function applyPermissionPreset(ctx: Context, session: Session, spec: RobotSpec): void {
  const presets = ctx.get('permissionPresets')
  if (presets === undefined) return
  const name = spec.capability.permissionPreset
  if (name === '') return
  try {
    presets.set(session, name)
  } catch (error) {
    throw new Error(
      `robot permission preset "${name}" is unavailable in this deployment: ${messageOf(error)}`
      + ' Republish the robot specification with a preset this deployment registers.',
    )
  }
}

/** One robot composition resolved against the live deployment. */
export interface PreparedRobot {
  /** Hidden preset id every Agent of this robot mounts. */
  readonly presetId: string
  /** Absolute working directory conversations and runs record on their Session. */
  readonly cwd: string
  /** Specification revision the robot is bound to at preparation time. */
  readonly spec: RobotSpec
  /** Route fallback for a newly created Agent. */
  readonly agentOptions: AgentOptions
  /** Whether the robot's memory is enabled (all grants present). */
  readonly memoryEnabled: boolean
}

/** One cached preset registration. */
interface Registration {
  readonly fingerprint: string
  readonly unregister: () => Promise<void>
}

/**
 * Owns one robot's hidden preset registration: resolve the composition, keep
 * the registration whose fingerprint still matches, and hand every run and
 * conversation the same mount setup. Shared state lives on this instance.
 */
export class RobotComposition {
  private readonly registrations = new Map<RobotId, Registration>()
  private readonly chains = new Map<RobotId, Promise<PreparedRobot>>()
  /** Whether each resolved robot's memory is enabled. */
  private readonly memoryEnabled = new Map<RobotId, boolean>()
  /** What each resolved robot exists to do, so its dream can weigh what belongs. */
  private readonly purposes = new Map<RobotId, string>()

  /** @param ctx - runtime context carrying robots, presets, and the capability services. */
  constructor(private readonly ctx: Context) {}

  /**
   * Resolve, validate, and register (or reuse) one robot's preset.
   * @param robot - robot identity.
   * @returns the prepared composition.
   * @throws when the robot, its revision, a dependency, its model, or its
   *   permission preset is unavailable, or no preset registry is mounted.
   */
  prepare(robot: RobotId): Promise<PreparedRobot> {
    const pending = this.chains.get(robot)
    if (pending !== undefined) return pending
    const operation = this.resolve(robot).finally(() => {
      if (this.chains.get(robot) === operation) this.chains.delete(robot)
    })
    this.chains.set(robot, operation)
    return operation
  }

  /**
   * Unregister every preset this runtime still holds.
   * @returns settlement after every registration removal.
   */
  async dispose(): Promise<void> {
    const entries = [...this.registrations.values()]
    this.registrations.clear()
    for (const entry of entries) {
      try {
        await entry.unregister()
      } catch (error: unknown) {
        /* v8 ignore next -- unregistering an already-disposed registry entry is the only failure here */
        this.ctx.logger.warn(`robot preset could not be unregistered: ${messageOf(error)}`)
      }
    }
  }

  /**
   * The setup callback every Agent of the robot runs: model selection plus the
   * robot preset mount.
   * @param presetId - hidden preset registered for the robot.
   * @returns the setup callback.
   */
  setup(presetId: string): (agentCtx: Context) => Promise<void> {
    return async (agentCtx) => {
      installModelSelection(agentCtx)
      const presets = this.ctx.get('agentPresets')
      /* v8 ignore next -- prepare() rejected before an Agent existed when no registry was mounted */
      if (presets === undefined) throw new Error('this deployment mounts no agent preset registry')
      await presets.mount(agentCtx, presetId)
    }
  }

  /**
   * Whether the resolved robot's memory is enabled.
   * @param robot - robot identity.
   * @returns whether the robot memory is enabled, or true when unresolved.
   */
  memoryEnabledOf(robot: RobotId): boolean {
    return this.memoryEnabled.get(robot) ?? true
  }

  /**
   * What the resolved robot exists to do.
   * @param robot - robot identity.
   * @returns the mission text, or undefined when the robot is unresolved.
   */
  purposeOf(robot: RobotId): string | undefined {
    return this.purposes.get(robot)
  }

  private async resolve(robot: RobotId): Promise<PreparedRobot> {
    const presets = this.ctx.get('agentPresets')
    if (presets === undefined) {
      throw new Error('this deployment mounts no agent preset registry, so robot conversations cannot compose an Agent')
    }
    const record = await this.ctx.robots.robot(robot)
    if (record === undefined) throw new Error(`robot ${robot} does not exist`)
    const revision = await this.ctx.robots.revision(record.spec)
    if (revision === undefined) throw new Error(`robot ${robot} is bound to a missing specification revision`)
    const spec = revision.spec
    const cwd = resolveWorkspaceRoot(this.ctx, spec)
    const capabilities = await resolveCapabilities(this.ctx, spec, cwd)
    const agentOptions = await resolveAgentOptions(this.ctx, spec)
    verifyPermissionPreset(this.ctx, spec)
    const enabled = memoryEnabled(spec)
    this.memoryEnabled.set(robot, enabled)
    this.purposes.set(robot, spec.goal.mission)

    const config: RobotAgentConfig = {
      robotId: String(robot),
      promptText: robotMissionText(spec),
      ...capabilities.allow === undefined ? {} : { allow: [...capabilities.allow] },
      deny: [...capabilities.deny],
      network: spec.capability.network,
    }
    // The plugin rows are part of the preset identity. A runtime that already
    // holds an earlier registration must re-register when a row is added;
    // otherwise the new row never mounts for an already-running robot.
    const fingerprint = JSON.stringify({
      config,
      rows: [ROBOT_AGENT_ROW, ROBOT_COMPACTION_GROUP, ROBOT_INSTRUCTION_ROW],
    })
    const presetId = robotPresetId(robot)
    const existing = this.registrations.get(robot)
    if (existing !== undefined && existing.fingerprint === fingerprint) {
      return { presetId, cwd, spec, agentOptions, memoryEnabled: enabled }
    }
    if (existing !== undefined) await existing.unregister()
    this.registrations.delete(robot)
    const unregister = await presets.register({
      id: presetId,
      name: `Rbot ${spec.name}`,
      hidden: true,
      plugins: [{ name: ROBOT_AGENT_ROW, config }, ROBOT_COMPACTION_GROUP, ROBOT_INSTRUCTION_ROW],
    })
    const resolved = await presets.resolve(presetId)
    if (resolved.broken !== undefined) {
      await unregister()
      throw new Error(`robot ${robot} preset is unusable: ${resolved.broken}`)
    }
    this.registrations.set(robot, { fingerprint, unregister })
    return { presetId, cwd, spec, agentOptions, memoryEnabled: enabled }
  }
}
