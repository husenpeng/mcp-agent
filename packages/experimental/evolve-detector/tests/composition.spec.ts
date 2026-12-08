/** Real-registry composition: calls flow through post-execute, a turn leaves records, rows persist, `/evolve` reads them. */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, it } from 'vitest'
import { Context } from '@tomato/cordis'
import AgentRegistry from '@tomato/agent'
import type { Agent, AgentStatus } from '@tomato/agent'
import { createInboxStub, unsupportedModel } from '@tomato/agent-loop-testkit'
import CommandRuntime from '@tomato/commands'
import { HarnessError, LlmAdapter, ToolCallId } from '@tomato/llm'
import type { GenerateOptions, StreamChunk } from '@tomato/llm'
import LlmRuntime from '@tomato/llm'
import SessionStore, { SessionId, pluginRecordOf } from '@tomato/session'
import type { Session } from '@tomato/session'
import SessionProjectionRegistry from '@tomato/session-projection'
import Storage from '@tomato/storage'
import * as StorageDomain from '@tomato/storage-domain'
import * as StorageJson from '@tomato/storage-json'
import SystemPrompt from '@tomato/system-prompt'
import ToolRuntime, { defineTool } from '@tomato/tools'
import * as NativeToolExecutor from '@tomato/tool-executor-native'
import { executeToolFixture } from '@tomato/tool-testkit'
import * as detector from '@tomato/evolve-detector'
import Curator from '@tomato/evolve-curator'
import type { IssueSummary, SkillTurnOutcome, UnresolvedFailure } from '@tomato/evolve-detector'

const contexts: Context[] = []

const homes: string[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const home of homes.splice(0)) await rm(home, { recursive: true, force: true })
})

interface Harness {
  readonly ctx: Context
  readonly agent: Agent
  readonly session: Session
}

function stubAgent(ctx: Context, cwd: string): { agent: Agent; session: Session } {
  const session = ctx.sessions.create(SessionId(`evolve-${Math.random()}`), { meta: { cwd } })
  let status: AgentStatus = 'running'
  const agent: Agent = {
    id: session.id,
    options: {},
    session,
    model: unsupportedModel(),
    inbox: createInboxStub(),
    get status() { return status },
    ctx: new Context(),
    send: () => {},
    followup: () => {},
    steer: () => ({ outcome: Promise.resolve({ status: 'rejected' as const }) }),
    inject: () => {},
    cancel() { status = 'idle' },
    runMaintenance: task => task(new AbortController().signal),
    whenIdle: () => Promise.resolve(),
  }
  return { agent, session }
}

async function harness(): Promise<Harness> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(NativeToolExecutor)
  await ctx.plugin(CommandRuntime)
  await ctx.plugin(Storage)
  // The production storage stack: the JSON backend plugin provides the
  // service key `StorageDomain` injects, so the detector resolves
  // `ctx.storageDomain` exactly as a deployed Host does.
  const home = await mkdtemp(join(tmpdir(), 'evolve-detector-'))
  homes.push(home)
  await ctx.plugin(StorageJson, { root: join(home, 'storages') })
  await ctx.plugin(StorageDomain, { backend: 'json' })
  await ctx.plugin(detector, { unresolvedThreshold: 2, maxUnresolvedPerSession: 5 })
  // `/evolve` belongs to the curator; the detector only stores rows. A curator
  // with a never-called adapter exposes the command over the same rows.
  await ctx.plugin(LlmRuntime)
  ctx.llm.registerAdapter(['test'], new (class extends LlmAdapter {
    override async *stream(_options: GenerateOptions): AsyncIterable<StreamChunk> {
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  })())
  ctx.provide('sessionQuery', { readSession: async () => ({ events: [] }), listSessions: async () => [] } as never)
  await ctx.plugin(Curator, { provider: 'test', model: 'm', idleDelayMs: 600000 })
  ctx.tools.register(defineTool({
    name: 'fill',
    description: 'test tool that fails while `fail` is true',
    parameters: { id: { type: 'string', required: true }, fail: { type: 'boolean' } },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    execute(args) {
      if (args.fail === true) return Promise.reject(new HarnessError(`uid ${args.id} is stale`, 'STALE_UID'))
      return Promise.resolve('filled')
    },
  }))
  ctx.tools.register(defineTool({
    name: 'skill',
    description: 'test stand-in for the skill loader that records the skill name',
    parameters: { name: { type: 'string', required: true } },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    execute: args => Promise.resolve(`loaded ${args.name}`),
  }))
  const { agent, session } = stubAgent(ctx, '/workspace/fixture')
  await ctx.agents.register(agent)
  return { ctx, agent, session }
}

const call = (ctx: Context, agent: Agent, name: string, args: Record<string, unknown>) =>
  executeToolFixture(ctx, { callId: ToolCallId(`call-${Math.random()}`), name, arguments: args, agent, signal: new AbortController().signal })

async function settle(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 60))
}

function recordsOf<T>(session: Session, type: string): T[] {
  const found: T[] = []
  for (const event of session.snapshotEvents()) {
    const record = pluginRecordOf(event)
    if (record?.type === type) found.push(record.data as T)
  }
  return found
}

describe('evolve-detector composition', () => {
  it('records unresolved signatures and skill outcomes for a finished turn and persists both', async () => {
    const { ctx, agent, session } = await harness()
    session.append('turn/start', { turn: 1 })
    await call(ctx, agent, 'skill', { name: 'alpha' })
    await call(ctx, agent, 'fill', { id: 'a', fail: true })
    await call(ctx, agent, 'fill', { id: 'b', fail: true })
    await call(ctx, agent, 'fill', { id: 'c', fail: false })
    session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    await settle()

    const unresolved = recordsOf<{ unresolved: readonly UnresolvedFailure[] }>(session, detector.PLUGIN_RECORD_UNRESOLVED)
    assert.equal(unresolved.length, 1)
    assert.equal(unresolved[0]?.unresolved.length, 1)
    const group: UnresolvedFailure | undefined = unresolved[0]?.unresolved[0]
    assert.equal(group?.tool, 'fill')
    assert.equal(group?.count, 2)

    const outcomes = recordsOf<{ outcomes: readonly SkillTurnOutcome[] }>(session, detector.PLUGIN_RECORD_SKILL_OUTCOMES)
    assert.deepEqual(outcomes[0]?.outcomes, [{ skill: 'alpha', sessionId: session.id, turn: 1, toolCalls: 3, failures: 2, aborted: false }])

    // Persistence is read back through the command — the production path.
    // (`DomainFacility.get()` is unreliable through the Cordis traceable
    // proxy; no other integration spec reads a domain that way.)
    const scan = await ctx.commands.execute(agent, '/evolve scan', [], new AbortController().signal)
    assert.match(scan?.result.text ?? '', /工作区 \/workspace\/fixture 的重复失败（会话数 · 失败次数）：/u)
    assert.match(scan?.result.text ?? '', /- fill · code:STALE_UID · 1 个会话 · 2 次失败/u)
    assert.match(scan?.result.text ?? '', /  最近：uid b is stale/u)
    const skills = await ctx.commands.execute(agent, '/evolve skills', [], new AbortController().signal)
    assert.match(skills?.result.text ?? '', /skill 效果总计（加载次数 · 工具调用数 · 失败次数 · 中断轮次数）：/u)
    assert.match(skills?.result.text ?? '', /- alpha: 1 · 3 · 2 · 0/u)
  })

  it('opens an issue for a turn-ending anomaly even before any tool ran', async () => {
    const { session } = await harness()
    session.append('turn/start', { turn: 1 })
    session.append('turn/end', {
      turn: 1,
      reason: { kind: 'error', error: { code: 'MALFORMED_RESPONSE', message: 'Tool call "figma_node_create": truncated arguments' } },
    })
    await settle()
    const records = recordsOf<{ issues: readonly IssueSummary[] }>(session, detector.PLUGIN_RECORD_ISSUES)
    assert.equal(records.length, 1)
    assert.equal(records[0]?.issues[0]?.source, 'turn')
    assert.equal(records[0]?.issues[0]?.state, 'open')
  })

  it('ignores a turn the person cancelled', async () => {
    const { ctx: _ctx, agent: _agent, session } = await harness()
    session.append('turn/start', { turn: 1 })
    session.append('turn/end', { turn: 1, reason: { kind: 'aborted', reason: { kind: 'user' } } })
    await settle()
    assert.equal(recordsOf(session, detector.PLUGIN_RECORD_ISSUES).length, 0)
  })

  it('opens one issue from single failures in two Sessions and keeps counting them', async () => {
    const { ctx, agent, session } = await harness()
    session.append('turn/start', { turn: 1 })
    await call(ctx, agent, 'fill', { id: 'a', fail: true })
    session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    await settle()
    assert.equal(recordsOf(session, detector.PLUGIN_RECORD_ISSUES).length, 0, 'one failure stays below the recurrence rule')

    const second = stubAgent(ctx, '/workspace/fixture')
    await ctx.agents.register(second.agent)
    second.session.append('turn/start', { turn: 1 })
    // The identical failure text keeps one signature across Sessions; a target
    // that changes the wording would be a different issue.
    await call(ctx, second.agent, 'fill', { id: 'a', fail: true })
    second.session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    await settle()

    const records = recordsOf<{ issues: readonly IssueSummary[] }>(second.session, detector.PLUGIN_RECORD_ISSUES)
    assert.equal(records.length, 1)
    assert.equal(records[0]?.issues.length, 1)
    assert.equal(records[0]?.issues[0]?.state, 'open')
    assert.equal(records[0]?.issues[0]?.count, 2)
    assert.equal(records[0]?.issues[0]?.tool, 'fill')
  })

  it('writes nothing for a turn whose failures all found a success on their targets', async () => {
    const { ctx, agent, session } = await harness()
    session.append('turn/start', { turn: 1 })
    await call(ctx, agent, 'fill', { id: 'a', fail: true })
    await call(ctx, agent, 'fill', { id: 'a', fail: true })
    await call(ctx, agent, 'fill', { id: 'a', fail: false })
    session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    await settle()
    assert.equal(recordsOf(session, detector.PLUGIN_RECORD_UNRESOLVED).length, 0)
    const scan = await ctx.commands.execute(agent, '/evolve scan', [], new AbortController().signal)
    assert.match(scan?.result.text ?? '', /该工作区暂无重复失败记录。/u)
  })

  it('does not count an aborted call as a failure', async () => {
    const { ctx, agent, session } = await harness()
    session.append('turn/start', { turn: 1 })
    await call(ctx, agent, 'fill', { id: 'a', fail: true })
    const controller = new AbortController()
    controller.abort()
    await executeToolFixture(ctx, { callId: ToolCallId('aborted-call'), name: 'fill', arguments: { id: 'b', fail: true }, agent, signal: controller.signal })
    session.append('turn/end', { turn: 1, reason: { kind: 'aborted', reason: { kind: 'user' } } })
    await settle()
    const outcomes = recordsOf<{ outcomes: readonly SkillTurnOutcome[] }>(session, detector.PLUGIN_RECORD_SKILL_OUTCOMES)
    assert.equal(outcomes.length, 0, 'no skill loaded')
    const scan = await ctx.commands.execute(agent, '/evolve scan', [], new AbortController().signal)
    assert.match(scan?.result.text ?? '', /该工作区暂无重复失败记录。/u, 'one failure at most, below the threshold')
  })

  it('renders /evolve scan from the stored rows of the calling workspace only', async () => {
    const { ctx, agent, session } = await harness()
    session.append('turn/start', { turn: 1 })
    await call(ctx, agent, 'fill', { id: 'a', fail: true })
    await call(ctx, agent, 'fill', { id: 'b', fail: true })
    session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    await settle()
    const mine = await ctx.commands.execute(agent, '/evolve scan', [], new AbortController().signal)
    assert.equal(mine?.result.kind, 'success')
    assert.match(mine?.result.text ?? '', /code:STALE_UID/u)
    assert.match(mine?.result.text ?? '', /1 个会话 · 2 次失败/u)
    const other = stubAgent(ctx, '/workspace/other')
    await ctx.agents.register(other.agent)
    const theirs = await ctx.commands.execute(other.agent, '/evolve scan', [], new AbortController().signal)
    assert.match(theirs?.result.text ?? '', /该工作区暂无重复失败记录。/u)
    const skills = await ctx.commands.execute(agent, '/evolve skills', [], new AbortController().signal)
    assert.match(skills?.result.text ?? '', /暂无 skill 加载记录。/u)
  })
})
