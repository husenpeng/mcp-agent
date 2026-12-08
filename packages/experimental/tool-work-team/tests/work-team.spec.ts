import { describe, expect, it } from 'vitest'
import { Context } from '@tomato/cordis'
import AgentRegistry from '@tomato/agent'
import type { Agent, Inbox } from '@tomato/agent'
import { createInboxStub, unsupportedModel } from '@tomato/agent-loop-testkit'
import Robots from '@tomato/experimental-robot'
import type { Robot, RobotId, RobotSpec, RobotSpecRef, RobotSpecRevision, Run } from '@tomato/experimental-robot'
import { Rooms } from '@tomato/experimental-robot-room'
import type { Room, RoomId, RoomMessage, RoomPost, RoomWorkRecord } from '@tomato/experimental-robot-room'
import { createUserMessage, ToolCallId } from '@tomato/llm'
import SessionStore, { SessionId } from '@tomato/session'
import type { Session } from '@tomato/session'
import SessionProjectionRegistry from '@tomato/session-projection'
import SystemPrompt from '@tomato/system-prompt'
import ToolRuntime from '@tomato/tools'
import type { ToolExecutionFailure, ToolExecutionResult, ToolExecutionSuccess } from '@tomato/tools'
import * as NativeToolExecutor from '@tomato/tool-executor-native'
import { executeToolFixture } from '@tomato/tool-testkit'
import * as toolWorkTeam from '../src/index.ts'

const testToolSignal = new AbortController().signal

/** In-memory Rbot registry that records every published specification revision. */
class FakeRobots extends Robots {
  readonly revisions: RobotSpecRevision[] = []
  private nextSpec = 0

  override async publish(spec: RobotSpec, previous?: RobotSpecRef): Promise<RobotSpecRevision> {
    const superseded = previous === undefined
      ? undefined
      : this.revisions.find(revision => revision.ref.spec === previous.spec && revision.ref.revision === previous.revision)
    if (previous !== undefined && superseded === undefined) throw new Error('unknown robot specification revision')
    const ref: RobotSpecRef = previous === undefined
      ? { spec: `rbot-${String(++this.nextSpec)}` as RobotSpecRef['spec'], revision: 1 }
      : { spec: previous.spec, revision: previous.revision + 1 }
    const revision: RobotSpecRevision = {
      ref,
      spec,
      publishedAt: this.revisions.length + 1,
      ...previous === undefined ? {} : { supersedes: previous.revision },
    }
    this.revisions.push(revision)
    return revision
  }

  override async revision(ref: RobotSpecRef): Promise<RobotSpecRevision | undefined> {
    return this.revisions.find(revision => revision.ref.spec === ref.spec && revision.ref.revision === ref.revision)
  }

  override async specs(): Promise<readonly RobotSpecRevision[]> {
    const latest = new Map<string, RobotSpecRevision>()
    for (const revision of this.revisions) latest.set(revision.ref.spec, revision)
    return [...latest.values()]
  }

  override async instantiate(ref: RobotSpecRef): Promise<Robot> {
    return { id: `robot-${ref.spec}` as RobotId, name: '', spec: ref, state: 'idle', createdAt: 0 }
  }

  override async rebind(robot: RobotId, ref: RobotSpecRef): Promise<Robot> {
    return { id: robot, name: '', spec: ref, state: 'idle', createdAt: 0 }
  }

  override async robot(): Promise<Robot | undefined> { return undefined }
  override async robots(): Promise<readonly Robot[]> { return [] }
  override async install(robot: RobotId): Promise<Robot> {
    return { id: robot, name: '', spec: { spec: 'rbot-1' as RobotSpecRef['spec'], revision: 1 }, state: 'idle', createdAt: 0 }
  }

  override async remove(): Promise<void> {}
  override async start(): Promise<Run> { throw new Error('not used') }
  override async cancel(): Promise<void> {}
  override async advance(): Promise<void> {}
  override async finish(): Promise<void> {}
  override async attachSession(): Promise<void> {}
  override async run(): Promise<Run | undefined> { return undefined }
  override async runs(): Promise<readonly Run[]> { return [] }
}

/** In-memory room provider that records every published room revision. */
class FakeRooms extends Rooms {
  readonly rooms: Room[] = []
  private nextRoom = 0

  override async list(): Promise<readonly Room[]> {
    return this.rooms
  }

  override async room(id: RoomId): Promise<Room | undefined> {
    return this.rooms.find(room => room.id === id)
  }

  override async publish(id: RoomId | undefined, spec: Room['spec']): Promise<Room> {
    const current = id === undefined ? undefined : this.rooms.find(room => room.id === id)
    if (id !== undefined && current === undefined) throw new Error(`unknown room: ${String(id)}`)
    const at = Date.now()
    const room: Room = {
      id: current?.id ?? `room-${String(++this.nextRoom)}` as RoomId,
      spec,
      revision: current === undefined ? 1 : current.revision + 1,
      state: current?.state ?? 'active',
      createdAt: current?.createdAt ?? at,
      updatedAt: at,
    }
    if (current === undefined) this.rooms.push(room)
    else this.rooms[this.rooms.indexOf(current)] = room
    return room
  }

  override async post(_input: RoomPost): Promise<RoomMessage> { throw new Error('not used') }
  override async messages(): Promise<readonly RoomMessage[]> { return [] }
  override async work(): Promise<readonly RoomWorkRecord[]> { return [] }
  override async pause(): Promise<Room> { throw new Error('not used') }
  override async resume(): Promise<Room> { throw new Error('not used') }
  override async relaxOnce(): Promise<Room> { throw new Error('not used') }
  override async endEpisode(): Promise<Room> { throw new Error('not used') }
  override async approve(): Promise<Room> { throw new Error('not used') }
  override async remove(): Promise<void> { throw new Error('not used') }
}

interface StubAgent {
  readonly agent: Agent
  readonly session: Session
  readonly inbox: Inbox
}

/** Build one registry-compatible live agent on the harness Context. */
async function stubAgent(ctx: Context, rawId: string): Promise<StubAgent> {
  const session = ctx.sessions.create(SessionId(`session-${rawId}`))
  const inbox = createInboxStub()
  const agent: Agent = {
    id: session.id,
    options: {},
    session,
    model: unsupportedModel(),
    inbox,
    status: 'running',
    ctx,
    send: () => {},
    followup: () => {},
    steer: () => ({ outcome: Promise.resolve({ status: 'rejected' as const }) }),
    inject(input) { this.inbox.append('next-step', input) },
    cancel() {},
    runMaintenance: task => task(new AbortController().signal),
    whenIdle() { return Promise.resolve() },
  }
  await ctx.agents.register(agent)
  return { agent, session, inbox }
}

/** Open a turn and admit one human message into it. */
function openHumanTurn(stub: StubAgent): void {
  const turn = stub.session.snapshotEvents()
    .filter(event => event.type === 'turn/start')
    .reduce((max, event) => Math.max(max, event.data.turn), 0) + 1
  const message = createUserMessage({ content: [{ type: 'text', text: 'build my team' }], source: { kind: 'user' } })
  stub.inbox.append('next-turn', message)
  const claimed = stub.inbox.splice('next-turn', 0, 1, [])
  if (claimed.length === 0) throw new Error('expected queued turn input')
  stub.session.append('turn/start', { turn })
  for (const admitted of claimed) stub.session.append('user/message', admitted, { surfaceOp: 'append' })
}

async function harness(config: toolWorkTeam.ConfigInput = {}) {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolExecutor)
  await ctx.plugin(FakeRobots)
  await ctx.plugin(FakeRooms)
  const fiber = await ctx.plugin(toolWorkTeam, config)
  const root = await stubAgent(ctx, 'work-team-root')
  openHumanTurn(root)
  return { ctx, root, fiber }
}

async function execute(
  ctx: Context,
  name: string,
  args: Record<string, unknown>,
  agent?: Agent,
): Promise<ToolExecutionResult> {
  const run = () => executeToolFixture(ctx, {
    signal: testToolSignal,
    callId: ToolCallId(`call-${name}-${String(Date.now())}`),
    name,
    arguments: args,
    ...agent === undefined ? {} : { agent },
  })
  return agent === undefined ? await run() : await ctx.agents.withInitiator(agent, run)
}

async function success(
  ctx: Context,
  name: string,
  args: Record<string, unknown>,
  agent?: Agent,
): Promise<ToolExecutionSuccess> {
  const result = await execute(ctx, name, args, agent)
  if (result.isError) throw new Error(`expected ${name} to succeed: ${result.error.message}`)
  return result
}

async function failure(
  ctx: Context,
  name: string,
  args: Record<string, unknown>,
  agent?: Agent,
): Promise<ToolExecutionFailure> {
  const result = await execute(ctx, name, args, agent)
  if (!result.isError) throw new Error(`expected ${name} to fail`)
  return result
}

const SUPERVISOR = {
  id: 'supervisor',
  label: 'Supervisor',
  instruction: 'Assign tickets and accept results',
  tools: ['read'],
  plugins: [],
  skills: [],
  mcpServers: [],
  permissionPreset: 'workspace-write' as const,
  sandbox: 'workspace' as const,
  directory: '/workspace/supervisor',
}

const RESEARCHER = {
  id: 'research',
  label: 'Researcher',
  description: 'Researches the market',
  instruction: 'Collect the facts',
  provider: 'acme',
  model: 'acme-large',
  tools: ['read', 'grep', 'read'],
  plugins: ['plugin-a'],
  skills: ['skill-a'],
  mcpServers: ['mcp-a'],
  permissionPreset: 'readonly' as const,
  sandbox: 'none' as const,
  directory: '/workspace/research',
}

const BRIEF_WRITER = {
  id: 'brief',
  label: 'Brief writer',
  description: 'Writes the brief',
  instruction: 'Draft the brief',
  kind: 'reviewer' as const,
  tools: ['read'],
  plugins: [],
  skills: [],
  mcpServers: [],
  permissionPreset: 'workspace-write' as const,
  sandbox: 'workspace' as const,
  directory: '/workspace/brief',
}

const TEAM_ARGS = {
  name: 'Launch team',
  mission: 'Ship the launch',
  description: 'Launch copy',
  directory: '/workspace/team',
  supervisor: SUPERVISOR,
  members: [RESEARCHER, BRIEF_WRITER],
}

const REVIEW_INSTRUCTION = 'Structural checks passed. Compare every agent mission, responsibility, tool, plugin, skill, permission, sandbox, and workspace with the team mission. If anything is missing or unsuitable, call work_team_create again with teamId and the complete corrected roster before declaring the team ready.'

describe('work_team_create registration', () => {
  it('registers both tools and disposes them with the mounting fiber', async () => {
    const { ctx, fiber } = await harness()
    expect(ctx.tools.get('work_team_create')?.name).toBe('work_team_create')
    expect(ctx.tools.get('work_team_agent_list')?.name).toBe('work_team_agent_list')
    await fiber.dispose()
    expect(ctx.tools.get('work_team_create')).toBeUndefined()
    expect(ctx.tools.get('work_team_agent_list')).toBeUndefined()
  })
})

describe('work_team_create', () => {
  it('publishes one robot per member and creates the room with concrete configuration', async () => {
    const { ctx, root } = await harness()
    const robots = ctx.get('robots') as FakeRobots
    const rooms = ctx.get('rooms') as FakeRooms
    const result = await success(ctx, 'work_team_create', TEAM_ARGS, root.agent)

    expect(result.value).toEqual({
      teamId: 'room-1',
      revision: 1,
      name: 'Launch team',
      memberCount: 3,
      agents: [
        {
          id: 'rbot-1',
          label: 'Supervisor',
          revision: 1,
          role: 'coordinator',
          source: 'created',
          mission: 'Assign tickets and accept results',
          successCriteria: ['Assign tickets and accept results'],
          capability: {
            tools: ['read'],
            deniedTools: [],
            plugins: [],
            skills: [],
            mcpServers: [],
            permissionPreset: 'workspace-write',
            sandbox: 'workspace',
            workspaceRoots: ['/workspace/supervisor'],
          },
        },
        {
          id: 'rbot-2',
          label: 'Researcher',
          revision: 1,
          role: 'worker',
          source: 'created',
          mission: 'Researches the market',
          successCriteria: ['Collect the facts'],
          capability: {
            tools: ['read', 'grep'],
            deniedTools: [],
            plugins: ['plugin-a'],
            skills: ['skill-a'],
            mcpServers: ['mcp-a'],
            permissionPreset: 'readonly',
            sandbox: 'none',
            workspaceRoots: ['/workspace/research'],
          },
        },
        {
          id: 'rbot-3',
          label: 'Brief writer',
          revision: 1,
          role: 'reviewer',
          source: 'created',
          mission: 'Writes the brief',
          successCriteria: ['Draft the brief'],
          capability: {
            tools: ['read'],
            deniedTools: [],
            plugins: [],
            skills: [],
            mcpServers: [],
            permissionPreset: 'workspace-write',
            sandbox: 'workspace',
            workspaceRoots: ['/workspace/brief'],
          },
        },
      ],
      audit: {
        status: 'structural-checks-passed',
        directory: '/workspace/team',
        checks: ['team-directory', 'agent-responsibilities', 'agent-capabilities', 'agent-permissions', 'agent-workspaces'],
        reviewInstruction: REVIEW_INSTRUCTION,
      },
      summary: '已创建工作团队「Launch team」（room-1），共 3 个智能体成员，复用 0 个；结构检查已通过，请按团队目标审核实际职责与能力，不满足时用 teamId 和完整名单修正后再交付。',
    })

    expect(robots.revisions).toHaveLength(3)
    expect(robots.revisions.map(revision => revision.ref)).toEqual([
      { spec: 'rbot-1', revision: 1 },
      { spec: 'rbot-2', revision: 1 },
      { spec: 'rbot-3', revision: 1 },
    ])
    expect(robots.revisions.map(revision => revision.spec)).toMatchObject([
      {
        name: 'Supervisor',
        goal: {
          mission: 'Assign tickets and accept results',
          successCriteria: ['Assign tickets and accept results'],
          model: { provider: 'deepseek', model: 'deepseek-v4-flash' },
        },
      },
      {
        name: 'Researcher',
        description: 'Researches the market',
        goal: {
          mission: 'Researches the market',
          successCriteria: ['Collect the facts'],
          model: { provider: 'acme', model: 'acme-large' },
        },
        capability: {
          tools: { allow: ['read', 'grep'], deny: [] },
          plugins: ['plugin-a'],
          skills: ['skill-a'],
          mcpServers: ['mcp-a'],
          permissionPreset: 'readonly',
          sandbox: 'none',
          workspaceRoots: ['/workspace/research'],
        },
      },
      {
        name: 'Brief writer',
        description: 'Writes the brief',
        goal: {
          mission: 'Writes the brief',
          successCriteria: ['Draft the brief'],
          model: { provider: 'deepseek', model: 'deepseek-v4-flash' },
        },
      },
    ])
    for (const revision of robots.revisions) {
      expect(revision.spec.io.acceptance).toEqual([
        'Report the real result, evidence, and blockers to the supervisor in the group.',
      ])
      expect(revision.spec.a2a).toEqual({ intents: ['request', 'delegate'], peers: [] })
    }

    expect(rooms.rooms).toHaveLength(1)
    expect(rooms.rooms[0]?.spec).toMatchObject({
      name: 'Launch team',
      charter: 'Ship the launch\n\nLaunch copy',
      workspaceRoot: '/workspace/team',
      routing: { humanDefault: 'coordinator', coordinator: 'supervisor', maxFanout: 2, floor: 1 },
      review: { selfReview: true, acceptance: true, maxRounds: 3 },
    })
    expect(rooms.rooms[0]?.spec.members).toMatchObject([
      { id: 'supervisor', displayName: 'Supervisor', role: 'coordinator', robot: { spec: 'rbot-1', revision: 1 }, wake: { kind: 'all-human' } },
      { id: 'research', displayName: 'Researcher', role: 'worker', robot: { spec: 'rbot-2', revision: 1 }, wake: { kind: 'mention' } },
      { id: 'brief', displayName: 'Brief writer', role: 'reviewer', robot: { spec: 'rbot-3', revision: 1 }, wake: { kind: 'mention' } },
    ])
  })

  it('applies live model and review defaults to new agents', async () => {
    const { ctx, root } = await harness({
      defaultProvider: 'acme',
      defaultModel: 'acme-pro',
      selfReview: false,
      acceptance: false,
      maxRounds: 5,
    })
    const robots = ctx.get('robots') as FakeRobots
    const rooms = ctx.get('rooms') as FakeRooms
    await success(ctx, 'work_team_create', TEAM_ARGS, root.agent)

    expect(robots.revisions[0]?.spec.goal.model).toEqual({ provider: 'acme', model: 'acme-pro' })
    expect(robots.revisions[1]?.spec.goal.model).toEqual({ provider: 'acme', model: 'acme-large' })
    expect(robots.revisions[2]?.spec.goal.model).toEqual({ provider: 'acme', model: 'acme-pro' })
    expect(rooms.rooms[0]?.spec.review).toEqual({ selfReview: false, acceptance: false, maxRounds: 5 })
  })

  it('reconfigures an existing room without republishing its members', async () => {
    const { ctx, root } = await harness()
    const robots = ctx.get('robots') as FakeRobots
    const rooms = ctx.get('rooms') as FakeRooms
    await success(ctx, 'work_team_create', TEAM_ARGS, root.agent)

    const metadata = await success(ctx, 'work_team_create', {
      teamId: 'room-1',
      name: 'Launch team renamed',
    }, root.agent)
    expect(metadata.value).toMatchObject({
      teamId: 'room-1',
      revision: 2,
      name: 'Launch team renamed',
      memberCount: 3,
      agents: [
        { id: 'rbot-1', label: 'Supervisor', revision: 1, role: 'coordinator', source: 'existing' },
        { id: 'rbot-2', label: 'Researcher', revision: 1, role: 'worker', source: 'existing' },
        { id: 'rbot-3', label: 'Brief writer', revision: 1, role: 'reviewer', source: 'existing' },
      ],
    })
    expect(rooms.rooms[0]?.revision).toBe(2)
    expect(rooms.rooms[0]?.spec.name).toBe('Launch team renamed')
    expect(rooms.rooms[0]?.spec.charter).toBe('Ship the launch\n\nLaunch copy')
    expect(robots.revisions).toHaveLength(3)

    const reused = await success(ctx, 'work_team_create', {
      teamId: 'room-1',
      name: 'Launch team v3',
      mission: 'Ship launch v3',
      description: 'Tight scope',
      supervisor: { ...SUPERVISOR, reuse: true },
      members: [
        { ...RESEARCHER, reuse: true },
        { ...BRIEF_WRITER, reuse: true },
      ],
    }, root.agent)
    expect(reused.value).toMatchObject({
      teamId: 'room-1',
      revision: 3,
      name: 'Launch team v3',
      memberCount: 3,
      agents: [
        { id: 'rbot-1', label: 'Supervisor', revision: 1, role: 'coordinator', source: 'existing', mission: 'Assign tickets and accept results' },
        { id: 'rbot-2', label: 'Researcher', revision: 1, role: 'worker', source: 'existing', mission: 'Researches the market' },
        { id: 'rbot-3', label: 'Brief writer', revision: 1, role: 'reviewer', source: 'existing', mission: 'Writes the brief' },
      ],
      audit: {
        status: 'structural-checks-passed',
        directory: '/workspace/team',
        checks: ['team-directory', 'agent-responsibilities', 'agent-capabilities', 'agent-permissions', 'agent-workspaces'],
        reviewInstruction: REVIEW_INSTRUCTION,
      },
      summary: '已配置工作团队「Launch team v3」（room-1），共 3 个智能体成员，复用 3 个；结构检查已通过，请按团队目标审核实际职责与能力，不满足时用 teamId 和完整名单修正后再交付。',
    })
    expect(rooms.rooms[0]?.revision).toBe(3)
    expect(rooms.rooms[0]?.spec.charter).toBe('Ship launch v3\n\nTight scope')
    expect(robots.revisions).toHaveLength(3)
  })

  it.each([
    [
      'missing supervisor',
      { name: 'Launch team', mission: 'Ship the launch', directory: '/workspace/team', members: [RESEARCHER] },
      'creating a work team requires name, mission, directory, supervisor, and at least one member',
    ],
    [
      'no members',
      { ...TEAM_ARGS, members: [] },
      'creating a work team requires name, mission, directory, supervisor, and at least one member',
    ],
    ['empty name', { ...TEAM_ARGS, name: ' ' }, 'work-team name must not be empty'],
    ['empty mission', { ...TEAM_ARGS, mission: ' ' }, 'work-team mission must not be empty'],
    ['empty directory', { ...TEAM_ARGS, directory: ' ' }, 'work-team directory must not be empty'],
    [
      'duplicate member id',
      { ...TEAM_ARGS, members: [RESEARCHER, { ...RESEARCHER, label: 'Researcher two' }] },
      'agent ids must be unique',
    ],
    [
      'member equal to supervisor',
      { ...TEAM_ARGS, members: [{ ...RESEARCHER, id: 'supervisor' }, BRIEF_WRITER] },
      'agent ids must be unique',
    ],
  ])('rejects %s', async (_label, args, message) => {
    const { ctx, root } = await harness()
    const result = await failure(ctx, 'work_team_create', args, root.agent)
    expect(result.error.message).toBe(message)
  })

  it('requires a complete roster when reconfiguring an existing room', async () => {
    const { ctx, root } = await harness()
    await success(ctx, 'work_team_create', TEAM_ARGS, root.agent)

    const missingSupervisor = await failure(ctx, 'work_team_create', {
      teamId: 'room-1',
      members: [RESEARCHER],
    }, root.agent)
    expect(missingSupervisor.error.message).toBe('a roster replacement requires the supervisor')

    const missingMembers = await failure(ctx, 'work_team_create', {
      teamId: 'room-1',
      supervisor: SUPERVISOR,
    }, root.agent)
    expect(missingMembers.error.message).toBe('a roster replacement requires the supervisor and at least one member')

    const unknown = await failure(ctx, 'work_team_create', { teamId: 'missing' }, root.agent)
    expect(unknown.error.message).toBe('unknown work team: missing')
  })

  it('validates the complete roster before publishing any robot', async () => {
    const { ctx, root } = await harness()
    const robots = ctx.get('robots') as FakeRobots
    const result = await failure(ctx, 'work_team_create', {
      ...TEAM_ARGS,
      members: [{ id: 'research', label: 'Researcher', instruction: 'Collect the facts' }],
    }, root.agent)
    expect(result.error.message).toBe(
      'new agent "Researcher" requires explicit tools, plugins, skills, mcpServers, permissionPreset, sandbox, directory',
    )
    expect(robots.revisions).toEqual([])
  })

  it('rejects reuse when no published agent matches', async () => {
    const { ctx, root } = await harness()
    const robots = ctx.get('robots') as FakeRobots
    const result = await failure(ctx, 'work_team_create', {
      ...TEAM_ARGS,
      members: [{ ...RESEARCHER, reuse: true }],
    }, root.agent)
    expect(result.error.message).toBe('no published agent matches "research"; create it with complete configuration')
    expect(robots.revisions).toEqual([])
  })

  it.each(['work_team_create', 'work_team_agent_list'] as const)(
    'rejects %s without a direct human turn',
    async (name) => {
      const { ctx } = await harness()
      const other = await stubAgent(ctx, 'work-team-nohuman')
      other.session.append('turn/start', { turn: 1 })
      const result = await failure(ctx, name, name === 'work_team_create' ? TEAM_ARGS : {}, other.agent)
      expect(result.error.info?.code).toBe('WORK_TEAM_AUTHORITY_REQUIRED')
      expect(result.error.message).toBe('work-team creation requires a direct human turn')
    },
  )
})

describe('work_team_agent_list', () => {
  it('returns every published agent with its exact revision and capability', async () => {
    const { ctx, root } = await harness()
    await success(ctx, 'work_team_create', TEAM_ARGS, root.agent)

    const result = await success(ctx, 'work_team_agent_list', {}, root.agent)
    expect(result.value).toEqual({
      agents: [
        {
          id: 'rbot-1',
          label: 'Supervisor',
          revision: 1,
          mission: 'Assign tickets and accept results',
          successCriteria: ['Assign tickets and accept results'],
          capability: {
            tools: ['read'],
            deniedTools: [],
            plugins: [],
            skills: [],
            mcpServers: [],
            permissionPreset: 'workspace-write',
            sandbox: 'workspace',
            workspaceRoots: ['/workspace/supervisor'],
          },
        },
        {
          id: 'rbot-2',
          label: 'Researcher',
          revision: 1,
          mission: 'Researches the market',
          successCriteria: ['Collect the facts'],
          capability: {
            tools: ['read', 'grep'],
            deniedTools: [],
            plugins: ['plugin-a'],
            skills: ['skill-a'],
            mcpServers: ['mcp-a'],
            permissionPreset: 'readonly',
            sandbox: 'none',
            workspaceRoots: ['/workspace/research'],
          },
        },
        {
          id: 'rbot-3',
          label: 'Brief writer',
          revision: 1,
          mission: 'Writes the brief',
          successCriteria: ['Draft the brief'],
          capability: {
            tools: ['read'],
            deniedTools: [],
            plugins: [],
            skills: [],
            mcpServers: [],
            permissionPreset: 'workspace-write',
            sandbox: 'workspace',
            workspaceRoots: ['/workspace/brief'],
          },
        },
      ],
      summary: '已找到 3 个已发布智能体。请按团队目标、职责和能力匹配；合适者在 work_team_create 中设置 reuse=true，不合适或缺失者再创建。',
    })
    expect(result.content).toHaveLength(1)
    const [block] = result.content
    expect(block).toMatchObject({ type: 'text' })
    expect(block?.type === 'text' ? block.text : '').toContain('已找到 3 个已发布智能体。')
  })
})
