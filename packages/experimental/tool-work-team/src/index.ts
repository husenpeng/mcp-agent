/**
 * `work_team_create` — create or configure a persistent supervisor-led room.
 * Each published member owns one Rbot specification and one room Session;
 * execution, A2A, tickets, and review stay with the Robot Room / Superagent
 * runtime. No graph or fixed handoff configuration is accepted.
 * @module @tomato/tool-work-team
 */
import type { Context, Volatile } from '@tomato/cordis'
import Schema from '@tomato/schemastery'
import { HarnessError } from '@tomato/llm'
import { defineTool } from '@tomato/tools'
import type { ToolRunContext } from '@tomato/tools'
import { emptyRobotSpec } from '@tomato/experimental-robot'
import type { RobotModel, RobotSpec, RobotSpecRef, RobotSpecRevision } from '@tomato/experimental-robot'
import type {} from '@tomato/experimental-robot-local'
import type {} from '@tomato/experimental-robot-room-local'
import { emptyRoomSpec } from '@tomato/experimental-robot-room'
import type { RoomId, RoomMemberSpec } from '@tomato/experimental-robot-room'

/** Plugin name registered with the Loader. */
export const name = 'tool-work-team'

type PermissionPreset = 'readonly' | 'workspace-write' | 'unrestricted'
type SandboxLevel = 'none' | 'workspace' | 'full'

/** Plain Loader input before settings become live volatile references. */
export interface ConfigInput {
  defaultProvider?: string
  defaultModel?: string
  permissionPreset?: PermissionPreset
  sandbox?: SandboxLevel
  directory?: string
  selfReview?: boolean
  acceptance?: boolean
  maxRounds?: number
}

/** Live Loader references mirrored by the work-team settings plugins. */
export interface Config {
  /** Provider route used by newly published agents. */
  readonly defaultProvider?: string | Volatile<string | undefined>
  /** Model id used by newly published agents. */
  readonly defaultModel?: string | Volatile<string | undefined>
  /** Permission preset applied to every new member. */
  readonly permissionPreset?: PermissionPreset | Volatile<PermissionPreset | undefined>
  /** Filesystem and command confinement applied to every new member. */
  readonly sandbox?: SandboxLevel | Volatile<SandboxLevel | undefined>
  /** Workspace directory for a newly created group. */
  readonly directory?: string | Volatile<string | undefined>
  /** Whether each member reviews its own delivery before reporting. */
  readonly selfReview?: boolean | Volatile<boolean | undefined>
  /** Whether the reviewer or supervisor accepts the completed request. */
  readonly acceptance?: boolean | Volatile<boolean | undefined>
  /** Maximum review rounds before the room asks the operator for help. */
  readonly maxRounds?: number | Volatile<number | undefined>
}

interface Settings {
  readonly defaultProvider: string
  readonly defaultModel: string
  readonly permissionPreset: PermissionPreset
  readonly sandbox: SandboxLevel
  readonly directory: string
  readonly selfReview: boolean
  readonly acceptance: boolean
  readonly maxRounds: number
}

/** Model-facing defaults; every field can change without remounting the tool. */
export const Config: Schema<ConfigInput, Config> = Schema.object({
  defaultProvider: Schema.string().min(1).default('deepseek').volatile(),
  defaultModel: Schema.string().min(1).default('deepseek-v4-flash').volatile(),
  permissionPreset: Schema.union(['readonly', 'workspace-write', 'unrestricted']).default('workspace-write').volatile(),
  sandbox: Schema.union(['none', 'workspace', 'full']).default('workspace').volatile(),
  directory: Schema.string().min(1).default('.').volatile(),
  selfReview: Schema.boolean().default(true).volatile(),
  acceptance: Schema.boolean().default(true).volatile(),
  maxRounds: Schema.number().step(1).min(1).max(5).default(3).volatile(),
})

const DEFAULT_SETTINGS: Settings = {
  defaultProvider: 'deepseek',
  defaultModel: 'deepseek-v4-flash',
  permissionPreset: 'workspace-write',
  sandbox: 'workspace',
  directory: '.',
  selfReview: true,
  acceptance: true,
  maxRounds: 3,
}

function current(value: PermissionPreset | Volatile<PermissionPreset | undefined> | undefined): PermissionPreset | undefined
function current(value: SandboxLevel | Volatile<SandboxLevel | undefined> | undefined): SandboxLevel | undefined
function current(value: string | Volatile<string | undefined> | undefined): string | undefined
function current(value: boolean | Volatile<boolean | undefined> | undefined): boolean | undefined
function current(value: number | Volatile<number | undefined> | undefined): number | undefined
function current(
  value: string | boolean | number | Volatile<string | boolean | number | undefined> | undefined,
): string | boolean | number | undefined {
  return value === undefined || typeof value !== 'object' ? value : value.get()
}

/** Required Host services. */
export const inject = ['agents', 'rooms', 'robots', 'tools']

interface AgentInputValue {
  readonly id: string
  readonly label: string
  readonly instruction: string
  readonly description?: string
  readonly provider?: string
  readonly model?: string
  /** Bind an existing published revision instead of publishing a new one. */
  readonly reuse?: boolean
  /** Explicit tool allowlist; required for a new agent, empty means no extra tools. */
  readonly tools?: readonly string[]
  readonly plugins?: readonly string[]
  readonly skills?: readonly string[]
  readonly mcpServers?: readonly string[]
  readonly permissionPreset?: PermissionPreset
  readonly sandbox?: SandboxLevel
  /** Exact execution root for this agent; required for a new agent. */
  readonly directory?: string
}

interface MemberInputValue extends AgentInputValue {
  readonly kind?: 'worker' | 'reviewer' | 'observer'
}

interface ToolInputValue {
  readonly teamId?: string
  readonly name?: string
  readonly mission?: string
  readonly description?: string
  readonly directory?: string
  readonly supervisor?: AgentInputValue
  readonly members?: readonly MemberInputValue[]
}

interface CapabilityValue {
  readonly tools: string[]
  readonly deniedTools: string[]
  readonly plugins: string[]
  readonly skills: string[]
  readonly mcpServers: string[]
  readonly permissionPreset: string
  readonly sandbox: string
  readonly workspaceRoots: string[]
}

interface AgentCatalogEntry {
  readonly id: string
  readonly label: string
  readonly revision: number
  readonly mission: string
  readonly successCriteria: string[]
  readonly capability: CapabilityValue
}

interface AgentCatalogValue {
  readonly agents: AgentCatalogEntry[]
  readonly summary: string
}

interface WorkTeamAgentValue extends AgentCatalogEntry {
  readonly role: string
  readonly source: 'existing' | 'created'
}

interface WorkTeamSaveValue {
  readonly teamId: string
  readonly revision: number
  readonly name: string
  readonly memberCount: number
  readonly agents: WorkTeamAgentValue[]
  readonly audit: {
    readonly status: 'structural-checks-passed'
    readonly directory: string
    readonly checks: string[]
    readonly reviewInstruction: string
  }
  readonly summary: string
}

interface RosterMember {
  readonly id: string
  readonly name: string
  readonly role: RoomMemberSpec['role']
  readonly robot: string
  readonly revision: number
}

interface PreparedMember {
  readonly id: string
  readonly name: string
  readonly role: RoomMemberSpec['role']
  readonly source: 'existing' | 'created'
  readonly spec: RobotSpec
  readonly previous?: RobotSpecRevision
}

interface PublishedMember {
  readonly roster: RosterMember
  readonly source: 'existing' | 'created'
  readonly spec: RobotSpec
}

function modelOf(settings: Settings, agent: AgentInputValue): RobotModel {
  return {
    provider: agent.provider ?? settings.defaultProvider,
    model: agent.model ?? settings.defaultModel,
  }
}

function dependencyList(values: readonly string[] | undefined): string[] {
  return [...new Set((values ?? []).map(value => value.trim()).filter(value => value !== ''))]
}

function capabilityOf(spec: RobotSpec): CapabilityValue {
  return {
    tools: [...spec.capability.tools.allow],
    deniedTools: [...spec.capability.tools.deny],
    plugins: [...spec.capability.plugins],
    skills: [...spec.capability.skills],
    mcpServers: [...spec.capability.mcpServers],
    permissionPreset: spec.capability.permissionPreset,
    sandbox: spec.capability.sandbox,
    workspaceRoots: [...spec.capability.workspaceRoots],
  }
}

function catalogEntry(revision: RobotSpecRevision): AgentCatalogEntry {
  return {
    id: revision.ref.spec,
    label: revision.spec.name,
    revision: revision.ref.revision,
    mission: revision.spec.goal.mission,
    successCriteria: [...revision.spec.goal.successCriteria],
    capability: capabilityOf(revision.spec),
  }
}

/** Resolve by stable specification id first, then require one unambiguous display-name match. */
function resolveRevision(revisions: readonly RobotSpecRevision[], agent: AgentInputValue): RobotSpecRevision | undefined {
  const byId = revisions.find(revision => revision.ref.spec === agent.id)
  if (byId !== undefined) return byId
  const matches = revisions.filter(revision => revision.spec.name === agent.label || revision.spec.name === agent.id)
  if (matches.length > 1) throw new Error(`agent "${agent.label}" is ambiguous; pass its published specification id`)
  return matches[0]
}

/** Capability fields are optional only for reuse; new agents may not inherit them silently. */
function requireCompleteConfiguration(agent: AgentInputValue): void {
  const fields = ['tools', 'plugins', 'skills', 'mcpServers', 'permissionPreset', 'sandbox', 'directory'] as const
  const missing = fields.filter(field => agent[field] === undefined || (field === 'directory' && agent.directory?.trim() === ''))
  if (missing.length > 0) throw new Error(`new agent "${agent.label}" requires explicit ${missing.join(', ')}`)
}

/** Build the Rbot specification persisted for one newly configured room member. */
function robotSpecFor(agent: AgentInputValue, model: RobotModel, settings: Settings): RobotSpec {
  const mission = agent.description ?? agent.instruction
  return {
    ...emptyRobotSpec({
      name: agent.label,
      ...agent.description === undefined ? {} : { description: agent.description },
      mission,
      successCriteria: [agent.instruction],
    }),
    goal: {
      ...emptyRobotSpec().goal,
      mission,
      successCriteria: [agent.instruction],
      model,
    },
    capability: {
      ...emptyRobotSpec().capability,
      tools: { allow: dependencyList(agent.tools), deny: [] },
      mcpServers: dependencyList(agent.mcpServers),
      plugins: dependencyList(agent.plugins),
      skills: dependencyList(agent.skills),
      sandbox: agent.sandbox ?? settings.sandbox,
      permissionPreset: agent.permissionPreset ?? settings.permissionPreset,
      workspaceRoots: [agent.directory ?? settings.directory],
    },
    io: {
      ...emptyRobotSpec().io,
      acceptance: ['Report the real result, evidence, and blockers to the supervisor in the group.'],
    },
    a2a: { intents: ['request', 'delegate'], peers: [] },
  }
}

function slug(value: string): string {
  const normalized = value.toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '')
  return normalized === '' ? 'agent' : normalized.slice(0, 28)
}

function prepareMember(
  revisions: readonly RobotSpecRevision[],
  agent: AgentInputValue,
  role: RoomMemberSpec['role'],
  id: string,
  settings: Settings,
): PreparedMember {
  const existing = resolveRevision(revisions, agent)
  if (agent.reuse === true) {
    if (existing === undefined) throw new Error(`no published agent matches "${agent.id}"; create it with complete configuration`)
    if (existing.spec.goal.mission.trim() === '' || existing.spec.capability.workspaceRoots.length === 0) {
      throw new Error(`existing agent "${agent.label}" lacks a mission or execution directory; publish a complete revision instead`)
    }
    return { id, name: agent.label, role, source: 'existing', spec: existing.spec, previous: existing }
  }
  requireCompleteConfiguration(agent)
  return {
    id, name: agent.label, role, source: 'created',
    spec: robotSpecFor(agent, modelOf(settings, agent), settings),
    ...existing === undefined ? {} : { previous: existing },
  }
}

/** Validate the complete roster before any publication, then reuse or publish each exact revision. */
async function publishRoster(
  ctx: Context,
  supervisor: AgentInputValue,
  members: readonly MemberInputValue[],
  settings: Settings,
): Promise<readonly PublishedMember[]> {
  const all = [supervisor, ...members]
  if (all.some(agent => agent.id.trim() === '' || agent.label.trim() === '' || agent.instruction.trim() === '')) {
    throw new Error('every agent requires a non-empty id, label, and instruction')
  }
  const ids = all.map(agent => agent.id)
  if (new Set(ids).size !== ids.length) throw new Error('agent ids must be unique')
  const revisions = await ctx.robots.specs()
  const entries: { agent: AgentInputValue; role: RoomMemberSpec['role']; id: string }[] = [
    { agent: supervisor, role: 'coordinator', id: 'supervisor' },
  ]
  const used = new Set(['supervisor'])
  for (const [index, member] of members.entries()) {
    const base = slug(member.id)
    let id = base
    let suffix = index + 1
    while (used.has(id)) { id = `${base}-${String(suffix)}`; suffix += 1 }
    used.add(id)
    entries.push({ agent: member, role: member.kind ?? 'worker', id })
  }
  const prepared = entries.map(entry => prepareMember(revisions, entry.agent, entry.role, entry.id, settings))
  const published: PublishedMember[] = []
  for (const member of prepared) {
    const revision = member.source === 'existing'
      ? member.previous
      : await ctx.robots.publish(member.spec, member.previous?.ref)
    if (revision === undefined) throw new Error(`existing agent "${member.name}" has no readable revision`)
    published.push({
      roster: {
        id: member.id, name: member.name, role: member.role,
        robot: revision.ref.spec, revision: revision.ref.revision,
      },
      source: member.source,
      spec: revision.spec,
    })
  }
  return published
}

function readSettings(config: Config): Settings {
  return {
    defaultProvider: current(config.defaultProvider) ?? DEFAULT_SETTINGS.defaultProvider,
    defaultModel: current(config.defaultModel) ?? DEFAULT_SETTINGS.defaultModel,
    permissionPreset: current(config.permissionPreset) ?? DEFAULT_SETTINGS.permissionPreset,
    sandbox: current(config.sandbox) ?? DEFAULT_SETTINGS.sandbox,
    directory: current(config.directory) ?? DEFAULT_SETTINGS.directory,
    selfReview: current(config.selfReview) ?? DEFAULT_SETTINGS.selfReview,
    acceptance: current(config.acceptance) ?? DEFAULT_SETTINGS.acceptance,
    maxRounds: current(config.maxRounds) ?? DEFAULT_SETTINGS.maxRounds,
  }
}

/** Require an authenticated top-level human turn before publishing persistent agents. */
function requireDirectHuman(ctx: Context, exec: ToolRunContext): void {
  const agent = exec.agent
  if (agent === undefined) throw new HarnessError('work-team creation requires a calling agent', 'WORK_TEAM_AGENT_REQUIRED')
  if (ctx.agents.get(agent.id) !== agent || agent.status !== 'running' || ctx.agents.currentInitiator() !== agent) {
    throw new HarnessError('work-team creation requires the exact live calling agent', 'WORK_TEAM_DRIVER_REQUIRED')
  }
  const boundary = ctx.agents.turnBoundaryOf(agent.session)
  if (boundary.openTurnStartSeq === null || !ctx.agents.roots().includes(agent)) {
    throw new HarnessError('work-team creation requires an open top-level human turn', 'WORK_TEAM_AUTHORITY_REQUIRED')
  }
  // oxlint-disable-next-line typescript/no-deprecated -- Existing Session history read; migration deferred.
  const events = agent.session.snapshotEvents()
  for (let seq = boundary.openTurnStartSeq + 1; seq < events.length; seq += 1) {
    const event = events[seq]
    if (event?.type === 'user/message' && event.data.source.kind === 'user') return
  }
  throw new HarnessError('work-team creation requires a direct human turn', 'WORK_TEAM_AUTHORITY_REQUIRED')
}

const REVIEW_INSTRUCTION = 'Structural checks passed. Compare every agent mission, responsibility, tool, plugin, skill, permission, sandbox, and workspace with the team mission. If anything is missing or unsuitable, call work_team_create again with teamId and the complete corrected roster before declaring the team ready.'

function workTeamAgentValue(member: PublishedMember): WorkTeamAgentValue {
  return {
    id: member.roster.robot,
    label: member.roster.name,
    revision: member.roster.revision,
    role: member.roster.role,
    source: member.source,
    mission: member.spec.goal.mission,
    successCriteria: [...member.spec.goal.successCriteria],
    capability: capabilityOf(member.spec),
  }
}

async function readRoster(ctx: Context, members: readonly RoomMemberSpec[]): Promise<readonly PublishedMember[]> {
  const result: PublishedMember[] = []
  for (const member of members) {
    const revision = await ctx.robots.revision({ spec: member.robot.spec as RobotSpecRef['spec'], revision: member.robot.revision })
    if (revision === undefined) throw new Error(`room member "${member.id}" has no readable robot revision`)
    result.push({
      roster: {
        id: member.id, name: member.displayName ?? member.id, role: member.role,
        robot: member.robot.spec, revision: member.robot.revision,
      },
      source: 'existing',
      spec: revision.spec,
    })
  }
  return result
}

const STRING_LIST_SCHEMA = { type: 'array', items: { type: 'string' } } as const
const AGENT_CAPABILITY_INPUT_PROPERTIES = {
  tools: { ...STRING_LIST_SCHEMA, description: 'Complete tool allowlist; required for a new agent. Use [] only when no tools are needed.' },
  plugins: { ...STRING_LIST_SCHEMA, description: 'Complete plugin dependency list; required for a new agent, [] when none.' },
  skills: { ...STRING_LIST_SCHEMA, description: 'Complete skill list; required for a new agent, [] when none.' },
  mcpServers: { ...STRING_LIST_SCHEMA, description: 'Complete MCP server list; required for a new agent, [] when none.' },
  permissionPreset: {
    type: 'string', enum: ['readonly', 'workspace-write', 'unrestricted'],
    description: 'Explicit execution permission; required for a new agent.',
  },
  sandbox: {
    type: 'string', enum: ['none', 'workspace', 'full'],
    description: 'Explicit filesystem and command confinement; required for a new agent.',
  },
  directory: { type: 'string', description: 'Exact agent execution directory; required for a new agent.' },
} as const

const CAPABILITY_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    tools: { ...STRING_LIST_SCHEMA, required: true },
    deniedTools: { ...STRING_LIST_SCHEMA, required: true },
    plugins: { ...STRING_LIST_SCHEMA, required: true },
    skills: { ...STRING_LIST_SCHEMA, required: true },
    mcpServers: { ...STRING_LIST_SCHEMA, required: true },
    permissionPreset: { type: 'string', required: true },
    sandbox: { type: 'string', required: true },
    workspaceRoots: { ...STRING_LIST_SCHEMA, required: true },
  },
} as const

const AGENT_BASE_OUTPUT_PROPERTIES = {
  id: { type: 'string', required: true },
  label: { type: 'string', required: true },
  revision: { type: 'integer', required: true },
  mission: { type: 'string', required: true },
  successCriteria: { ...STRING_LIST_SCHEMA, required: true },
  capability: { ...CAPABILITY_OUTPUT_SCHEMA, required: true },
} as const

/**
 * Install the conversation tool.
 * @param ctx - Host root context.
 * @param config - live team defaults edited in the work-team settings page.
 */
export function apply(ctx: Context, config: Config = {}): void {
  ctx.effect(() => {
    const disposeCatalog = ctx.tools.register(defineTool({
      name: 'work_team_agent_list',
      description: 'List published agents with their exact revision, mission, success criteria, tools, plugins, skills, MCP servers, permissions, sandbox, and workspace roots. Call this before designing a work team and reuse suitable agents by setting reuse=true in work_team_create.',
      parameters: {},
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            agents: {
              type: 'array', required: true,
              items: { type: 'object', additionalProperties: false, properties: AGENT_BASE_OUTPUT_PROPERTIES },
            },
            summary: { type: 'string', required: true },
          },
        },
        render: (_args, value: AgentCatalogValue) => [{ type: 'text' as const, text: `${value.summary}\n\n${JSON.stringify(value.agents, null, 2)}` }],
      },
      execute: async (_input: Record<string, never>, exec): Promise<AgentCatalogValue> => {
        requireDirectHuman(ctx, exec)
        const agents = (await ctx.robots.specs()).map(catalogEntry)
        return {
          agents,
          summary: `已找到 ${String(agents.length)} 个已发布智能体。请按团队目标、职责和能力匹配；合适者在 work_team_create 中设置 reuse=true，不合适或缺失者再创建。`,
        }
      },
    }))
    const disposeCreate = ctx.tools.register(defineTool({
      name: 'work_team_create',
      description: 'Create or configure a persistent work-team group chat. First confirm the team mission, acceptance criteria, team directory, and permission expectations, then call work_team_agent_list and prefer suitable published agents with reuse=true. For every new agent, explicitly collect its responsibility, tools, plugins, skills, MCP servers, permissionPreset, sandbox, and directory. After creation, review the returned actual configuration against the team mission; call again with teamId and the complete corrected roster until it fits. The supervisor assigns tickets through @ mentions, follows progress, and accepts results. Do not create workflow nodes, edges, fixed handoffs, or an execution canvas. To configure an existing team pass teamId; roster changes require the complete supervisor and members lists.',
      parameters: {
        teamId: { type: 'string', description: 'Existing room id to configure; omit to create a new group.' },
        name: { type: 'string', description: 'Group name; required when creating.' },
        mission: { type: 'string', description: 'Team goal and acceptance criteria; required when creating.' },
        description: { type: 'string', description: 'Optional extra context; fold it into mission.' },
        directory: { type: 'string', description: 'Explicit team workspace directory; required when creating.' },
        supervisor: {
          type: 'object',
          additionalProperties: false,
          description: 'Supervisor agent; required for a new group or roster replacement. Set reuse=true to bind an existing published agent without changing it.',
          properties: {
            id: { type: 'string', required: true, description: 'New agent id, or existing specification id when reuse=true.' },
            label: { type: 'string', required: true },
            instruction: { type: 'string', required: true, description: 'Specific responsibility and observable completion expectation for this role.' },
            description: { type: 'string' },
            provider: { type: 'string' },
            model: { type: 'string' },
            reuse: { type: 'boolean', description: 'True binds an existing published revision unchanged; false publishes the explicit new configuration.' },
            ...AGENT_CAPABILITY_INPUT_PROPERTIES,
          },
        },
        members: {
          type: 'array',
          description: 'Complete agent roster when replacing members; at least one for a new group.',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              id: { type: 'string', required: true, description: 'New agent id, or existing specification id when reuse=true.' },
              label: { type: 'string', required: true },
              instruction: { type: 'string', required: true, description: 'Specific responsibility and observable completion expectation for this role.' },
              description: { type: 'string' },
              provider: { type: 'string' },
              model: { type: 'string' },
              kind: { type: 'string', enum: ['worker', 'reviewer', 'observer'] },
              reuse: { type: 'boolean', description: 'True binds an existing published revision unchanged; false publishes the explicit new configuration.' },
              ...AGENT_CAPABILITY_INPUT_PROPERTIES,
            },
          },
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            teamId: { type: 'string', required: true },
            revision: { type: 'integer', required: true },
            name: { type: 'string', required: true },
            memberCount: { type: 'integer', required: true },
            agents: {
              type: 'array',
              required: true,
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  ...AGENT_BASE_OUTPUT_PROPERTIES,
                  role: { type: 'string', required: true },
                  source: { type: 'string', enum: ['existing', 'created'], required: true },
                },
              },
            },
            audit: {
              type: 'object', required: true, additionalProperties: false,
              properties: {
                status: { type: 'string', enum: ['structural-checks-passed'], required: true },
                directory: { type: 'string', required: true },
                checks: { ...STRING_LIST_SCHEMA, required: true },
                reviewInstruction: { type: 'string', required: true },
              },
            },
            summary: { type: 'string', required: true },
          },
        },
        render: (_args, value: WorkTeamSaveValue) => [{
          type: 'text' as const,
          text: `${value.summary}\n\n${JSON.stringify({ teamId: value.teamId, revision: value.revision, agents: value.agents, audit: value.audit }, null, 2)}`,
        }],
      },
      execute: async (input: ToolInputValue, exec): Promise<WorkTeamSaveValue> => {
        requireDirectHuman(ctx, exec)
        const settings = readSettings(config)
        const existing = input.teamId === undefined ? undefined : await ctx.rooms.room(input.teamId as RoomId)
        if (input.teamId !== undefined && existing === undefined) throw new Error(`unknown work team: ${input.teamId}`)
        if (existing === undefined && (
          input.name === undefined || input.mission === undefined || input.directory === undefined
          || input.supervisor === undefined || input.members === undefined || input.members.length === 0
        )) {
          throw new Error('creating a work team requires name, mission, directory, supervisor, and at least one member')
        }
        if (input.members !== undefined && input.supervisor === undefined) throw new Error('a roster replacement requires the supervisor')
        if (input.supervisor !== undefined && (input.members === undefined || input.members.length === 0)) {
          throw new Error('a roster replacement requires the supervisor and at least one member')
        }
        if (input.name !== undefined && input.name.trim() === '') throw new Error('work-team name must not be empty')
        if (input.mission !== undefined && input.mission.trim() === '') throw new Error('work-team mission must not be empty')
        if (input.directory !== undefined && input.directory.trim() === '') throw new Error('work-team directory must not be empty')
        const base = existing?.spec
        if (base !== undefined && input.directory === undefined && (base.workspaceRoot ?? '').trim() === '') {
          throw new Error('this work team has no stored directory; pass directory before publishing its roster')
        }
        const published = input.supervisor === undefined
          ? await readRoster(ctx, base?.members ?? [])
          : await publishRoster(ctx, input.supervisor, input.members ?? [], settings)
        const charter = input.description === undefined
          ? input.mission ?? base?.charter ?? ''
          : `${input.mission ?? base?.charter ?? ''}\n\n${input.description}`.trim()
        const next = input.supervisor === undefined && base !== undefined
          ? {
            ...base,
            name: input.name ?? base.name,
            charter,
            ...input.directory === undefined ? {} : { workspaceRoot: input.directory },
          }
          : emptyRoomSpec({
            name: input.name ?? base?.name ?? '',
            charter,
            members: published.map(member => member.roster),
            workspaceRoot: input.directory ?? base?.workspaceRoot ?? settings.directory,
          })
        const room = await ctx.rooms.publish(existing?.id, {
          ...next,
          review: {
            selfReview: settings.selfReview,
            acceptance: settings.acceptance,
            maxRounds: settings.maxRounds,
          },
        })
        const reused = published.filter(member => member.source === 'existing').length
        return {
          teamId: room.id,
          revision: room.revision,
          name: room.spec.name,
          memberCount: room.spec.members.length,
          agents: published.map(workTeamAgentValue),
          audit: {
            status: 'structural-checks-passed',
            directory: room.spec.workspaceRoot ?? '',
            checks: ['team-directory', 'agent-responsibilities', 'agent-capabilities', 'agent-permissions', 'agent-workspaces'],
            reviewInstruction: REVIEW_INSTRUCTION,
          },
          summary: `已${existing === undefined ? '创建' : '配置'}工作团队「${room.spec.name}」（${room.id}），共 ${String(room.spec.members.length)} 个智能体成员，复用 ${String(reused)} 个；结构检查已通过，请按团队目标审核实际职责与能力，不满足时用 teamId 和完整名单修正后再交付。`,
        }
      },
    }))
    return () => { disposeCreate(); disposeCatalog() }
  })
}
