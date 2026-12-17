/**
 * Shared test harness for memory-dream specs: real Context, in-memory storage
 * backend, MemoryService, scripted multi-step LlmAdapter, scripted SessionQuery,
 * temporary workspace + lock directory, and MemoryDreamService.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { vi } from 'vitest'
import type { Mock } from 'vitest'
import { Context } from '@tomato/cordis'
import { brandString } from '@tomato/branded'
import LlmRuntime, { LlmAdapter } from '@tomato/llm'
import type { ContentBlock, FinishReason, GenerateOptions, LlmResolvedModelInfo, ReasoningEffortId, StreamChunk, TokenUsage, ToolCallId } from '@tomato/llm'
import SessionStore, { SessionId, pluginRecordOf } from '@tomato/session'
import type { Session } from '@tomato/session'
import type {
  SessionEventSearchPage,
  SessionLogSnapshot,
  SessionRecord,
  SessionSearchHit,
  SessionSearchPage,
  SessionSearchRequest,
} from '@tomato/session-query'
import Storage from '@tomato/storage'
import { DomainFacility } from '@tomato/storage-domain'
import SessionQueryEngine from '@tomato/session-query'
import MemoryService from '@tomato/experimental-memory'
import type { MemoryView } from '@tomato/experimental-memory'
import { MemoryMediaPool, MemoryStorageBackend } from '../../../storage/storage-domain/tests/helpers/memory-backend.ts'
import MemoryDreamService from '../src/index.ts'
import type { Config, DreamRunRecord } from '../src/index.ts'

export const contexts: Context[] = []
const directories: string[] = []

/** Dispose every mounted context and remove every temporary workspace/lock directory. */
export async function cleanup(): Promise<void> {
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true })
}

/** One scripted LLM step returned by {@link ScriptedDreamAdapter}. */
export interface ScriptedStep {
  readonly blocks?: readonly ContentBlock[]
  readonly text?: string
  readonly toolCalls?: readonly { readonly id: string; readonly name: string; readonly arguments: Record<string, unknown> | string }[]
  readonly usage?: TokenUsage
  readonly finish?: FinishReason
  readonly delayMs?: number
  readonly hang?: boolean
}

/** Multi-step adapter that scripts sequential tool-calling turns. */
export class ScriptedDreamAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []
  private readonly steps: ScriptedStep[]
  private cursor = 0
  readonly started = Promise.withResolvers<boolean>()
  /** Model window this route declares; omitted leaves the window unknown to the caller. */
  readonly contextWindow: number | undefined

  constructor(steps: readonly ScriptedStep[], contextWindow?: number) {
    super()
    this.steps = [...steps]
    this.contextWindow = contextWindow
  }

  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return {
      provider,
      id: model,
      name: model,
      reasoning: {
        efforts: [{ id: brandString<ReasoningEffortId>('low'), name: 'Low' }],
      },
      ...this.contextWindow === undefined ? {} : { context: { contextWindow: this.contextWindow } },
    }
  }

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    this.started.resolve(true)
    const step = this.steps[this.cursor] ?? { text: 'Done.' }
    this.cursor += 1

    if (step.hang === true) {
      await new Promise<never>((_resolve, reject) => {
        const signal = options.signal
        if (signal === undefined) return
        if (signal.aborted) {
          reject(signal.reason as Error)
          return
        }
        signal.addEventListener('abort', () => { reject(signal.reason as Error) }, { once: true })
      })
    }

    if (step.delayMs !== undefined && step.delayMs > 0) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, step.delayMs)
        options.signal?.addEventListener('abort', () => {
          clearTimeout(timer)
          reject(options.signal?.reason as Error)
        }, { once: true })
      })
    }

    const blocks: ContentBlock[] = []
    if (step.blocks !== undefined) {
      blocks.push(...step.blocks)
    } else {
      if (step.text !== undefined) blocks.push({ type: 'text', text: step.text })
      for (const call of step.toolCalls ?? []) {
        blocks.push({
          type: 'tool-call',
          id: brandString<ToolCallId>(call.id),
          name: call.name,
          arguments: typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments),
        })
      }
    }

    let index = 0
    for (const block of blocks) {
      yield { type: 'block-start', index, blockType: block.type }
      yield { type: 'block-end', index, block }
      index += 1
    }

    if (step.usage !== undefined) {
      yield { type: 'usage', usage: step.usage }
    }
    yield {
      type: 'finish',
      reason: step.finish ?? (blocks.some(b => b.type === 'tool-call') ? { kind: 'tool-calls' } : { kind: 'stop' }),
    }
  }
}

/** Session query engine serving scripted sessions, snapshots, and search hits. */
export class ScriptedQuery extends SessionQueryEngine {
  records: SessionRecord[] = []
  snapshots = new Map<string, SessionLogSnapshot>()
  searchHits: SessionSearchHit[] = []
  searchRequests: SessionSearchRequest[] = []

  override async listSessions(): Promise<SessionRecord[]> {
    return this.records
  }

  override async readSession(sessionId: SessionId): Promise<SessionLogSnapshot> {
    const snapshot = this.snapshots.get(String(sessionId))
    if (snapshot === undefined) throw new Error(`no snapshot for ${String(sessionId)}`)
    return snapshot
  }

  override async searchSessions(request: SessionSearchRequest): Promise<SessionSearchPage<SessionSearchHit>> {
    this.searchRequests.push(request)
    const query = request.query.toLowerCase()
    const items = this.searchHits
      .filter(hit => hit.bestMatch.snippet.toLowerCase().includes(query))
      .slice(0, request.limit ?? 10)
    return { items }
  }

  override async searchEvents(): Promise<SessionEventSearchPage> {
    throw new Error('searchEvents is not used by memory-dream')
  }
}

export interface HarnessOptions {
  config?: Config
  adapter?: LlmAdapter
  pool?: MemoryMediaPool
  withLockDir?: boolean
  directory?: string
}

/** What one mounted harness exposes to a spec. */
export interface Harness {
  readonly ctx: Context
  readonly adapter: LlmAdapter
  readonly query: ScriptedQuery
  readonly session: Session
  readonly directory: string
  readonly lockDir: string | undefined
  readonly view: MemoryView
  readonly dreamFiber: { dispose(): Promise<void> }
  readonly dream: MemoryDreamService
  readonly memory: MemoryService
  readonly pool: MemoryMediaPool
  /** Records every form presentation the mounted services offer the settings server. */
  readonly settingsConfigure: Mock<(presentation: object, owner: { dispose(): void }) => void>
}

/** Mount memory, LLM runtime, scripted session query, and MemoryDreamService. */
export async function harness(options: HarnessOptions = {}): Promise<Harness> {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SessionStore)
  await ctx.plugin(Storage)
  const pool = options.pool ?? new MemoryMediaPool()
  ctx.effect(() => ctx.storage.backend.register('fixture', new MemoryStorageBackend(pool)))
  const facility = new DomainFacility(ctx, { backend: 'fixture' })
  ctx.effect(() => {
    const unmount = ctx.storage.mount('domain', facility)
    ctx.provide('storageDomain', facility)
    return async () => { await facility.closeAll(); unmount() }
  })
  await ctx.plugin(MemoryService, {})
  await ctx.plugin(LlmRuntime)
  const adapter = options.adapter ?? new ScriptedDreamAdapter([{ text: 'Memory clean.' }])
  ctx.llm.registerAdapter(['test'], adapter)
  await ctx.plugin(ScriptedQuery)
  // A settings stub stands in for the Host settings server the service presents its form to.
  const settingsConfigure = vi.fn()
  ctx.provide('settings' as never, { configure: settingsConfigure } as never)

  const directory = options.directory ?? await mkdtemp(join(tmpdir(), 'memory-dream-ws-'))
  if (options.directory === undefined) directories.push(directory)
  const lockDir = options.withLockDir === false ? undefined : await mkdtemp(join(tmpdir(), 'memory-dream-lock-'))
  if (lockDir !== undefined) directories.push(lockDir)

  const session = ctx.sessions.create(SessionId('dream-session'), { meta: { cwd: directory } })
  const config: Config = Object.assign(
    lockDir === undefined ? {} : { lockDir },
    options.config ?? {},
  )
  const dreamFiber = await ctx.plugin(MemoryDreamService, config)
  const access = await ctx.memory.accessOf(session)
  if (access.kind !== 'available') throw new Error('memory access is unavailable')

  return {
    ctx,
    adapter,
    query: ctx.sessionQuery as ScriptedQuery,
    session,
    directory,
    lockDir,
    view: access.view,
    dreamFiber,
    dream: ctx.memoryDream,
    memory: ctx.memory,
    pool,
    settingsConfigure,
  }
}

/** Create a temporary directory registered for cleanup. */
export async function makeTempDir(prefix = 'memory-dream-tmp-'): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  directories.push(dir)
  return dir
}

/** Append one turn boundary to a Session. */
export function turn(session: Session, kind: 'start' | 'end'): void {
  if (kind === 'start') session.append('turn/start', { turn: 1 })
  else session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
}

/** Yield to pending I/O and microtasks. */
export async function flush(ticks = 25): Promise<void> {
  for (let tick = 0; tick < ticks; tick++) {
    await new Promise((resolve) => { setImmediate(resolve) })
  }
}

/** Write summary or observation episodes in a workspace view. */
export async function seedEpisodes(
  memory: MemoryService,
  view: MemoryView,
  count: number,
  options: { kind?: 'summary' | 'observation'; type?: string; prefix?: string } = {},
): Promise<string[]> {
  const workspace = view.workspace
  if (workspace === undefined) throw new Error('seeded view has no workspace')
  const ids: string[] = []
  for (let index = 0; index < count; index++) {
    const ep = await memory.rememberEpisode({
      owner: view.owner,
      scope: { kind: 'project', workspaceId: workspace.id, path: workspace.path },
      kind: options.kind ?? 'summary',
      type: options.type ?? 'summary',
      title: `${options.prefix ?? 'Summary'} ${String(index)}`,
      narrative: `Completed task ${String(index)}.`,
      facts: [`Project fact ${String(index)}`],
      concepts: ['testing'],
      fingerprint: `fp-${options.prefix ?? 'sum'}-${String(index)}-${String(Date.now())}`,
      source: { sessionId: SessionId(`seed-${String(index)}`) },
    })
    ids.push(ep.id)
  }
  return ids
}

/** Run records logged to a Session. */
export function runRecords(session: Session): readonly DreamRunRecord[] {
  const records: DreamRunRecord[] = []
  for (const event of session.snapshotEvents()) {
    const record = pluginRecordOf(event)
    if (record?.type !== 'plugin:memory-dream/run') continue
    records.push(record.data as DreamRunRecord)
  }
  return records
}
