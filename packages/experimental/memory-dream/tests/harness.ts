/**
 * Shared test harness for the memory-dream specs: a real Context over an
 * in-memory storage medium, the memory service, a scripted model runtime, a
 * scripted session query, and the dream service under test.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, vi } from 'vitest'
import { Context } from '@tomato/cordis'
import LlmRuntime, { LlmAdapter } from '@tomato/llm'
import type { GenerateOptions, StreamChunk } from '@tomato/llm'
import SessionStore, { SessionId, pluginRecordOf } from '@tomato/session'
import type { Session } from '@tomato/session'
import type {
  SessionEventSearchPage,
  SessionLogSnapshot,
  SessionRecord,
  SessionSearchHit,
  SessionSearchPage,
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

/** Dispose every mounted context and remove every temporary workspace. */
export async function cleanup(): Promise<void> {
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true })
}

/** Adapter that answers every call with one fixed text block. */
export class TextAdapter extends LlmAdapter {
  requests: GenerateOptions[] = []
  reply: string

  constructor(reply: string) {
    super()
    this.reply = reply
  }

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: this.reply } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

/** Adapter that keeps the stream open until its request signal aborts. */
export class HangingAdapter extends LlmAdapter {
  requests: GenerateOptions[] = []
  readonly started = Promise.withResolvers<boolean>()

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    this.started.resolve(true)
    await new Promise<never>((_resolve, reject) => {
      const signal = options.signal
      if (signal === undefined) return
      signal.addEventListener('abort', () => { reject(signal.reason as Error) }, { once: true })
    })
  }
}

/** Adapter that keeps the stream open until the test releases it. */
export class GatedAdapter extends LlmAdapter {
  requests: GenerateOptions[] = []
  readonly started = Promise.withResolvers<boolean>()
  readonly release = Promise.withResolvers<boolean>()

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    this.started.resolve(true)
    await this.release.promise
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: '{}' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

/** Session query engine that serves the Sessions and snapshots a test names. */
export class ScriptedQuery extends SessionQueryEngine {
  records: SessionRecord[] = []
  snapshots = new Map<string, SessionLogSnapshot>()

  override async listSessions(): Promise<SessionRecord[]> {
    return this.records
  }

  override async readSession(sessionId: SessionId): Promise<SessionLogSnapshot> {
    const snapshot = this.snapshots.get(String(sessionId))
    if (snapshot === undefined) throw new Error(`no snapshot for ${String(sessionId)}`)
    return snapshot
  }

  /** Dream never searches; the engine contract still requires both members. */
  override async searchSessions(): Promise<SessionSearchPage<SessionSearchHit>> {
    throw new Error('searchSessions is not used by memory-dream')
  }

  /** Dream never searches events; the engine contract still requires both members. */
  override async searchEvents(): Promise<SessionEventSearchPage> {
    throw new Error('searchEvents is not used by memory-dream')
  }
}

export interface HarnessOptions {
  config?: Config
  adapter?: LlmAdapter
}

/** Mount memory, the model runtime, a scripted session query, and the dream service. */
export async function harness(options: HarnessOptions = {}) {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SessionStore)
  await ctx.plugin(Storage)
  const pool = new MemoryMediaPool()
  ctx.effect(() => ctx.storage.backend.register('fixture', new MemoryStorageBackend(pool)))
  const facility = new DomainFacility(ctx, { backend: 'fixture' })
  ctx.effect(() => {
    const unmount = ctx.storage.mount('domain', facility)
    ctx.provide('storageDomain', facility)
    return async () => { await facility.closeAll(); unmount() }
  })
  await ctx.plugin(MemoryService, {})
  await ctx.plugin(LlmRuntime)
  const adapter = options.adapter ?? new TextAdapter('{}')
  ctx.llm.registerAdapter(['test'], adapter)
  await ctx.plugin(ScriptedQuery)
  const directory = await mkdtemp(join(tmpdir(), 'memory-dream-'))
  directories.push(directory)
  const session = ctx.sessions.create(SessionId('dream-session'), { meta: { cwd: directory } })
  const dreamFiber = await ctx.plugin(MemoryDreamService, options.config ?? {})
  const access = await ctx.memory.accessOf(session)
  if (access.kind !== 'available') throw new Error('memory access is unavailable')
  return {
    ctx,
    adapter,
    query: ctx.sessionQuery as ScriptedQuery,
    session,
    directory,
    view: access.view,
    dreamFiber,
    dream: ctx.memoryDream,
    memory: ctx.memory,
    pool,
  }
}

/** Append one turn boundary to a Session; the Session notifies its observers. */
export function turn(session: Session, kind: 'start' | 'end'): void {
  if (kind === 'start') session.append('turn/start', { turn: 1 })
  else session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
}

/** Let the asynchronous idle arm reach its timer. */
export async function settleArm(): Promise<void> {
  for (let tick = 0; tick < 50; tick++) {
    if (vi.getTimerCount() > 0) return
    await new Promise((resolve) => { setImmediate(resolve) })
  }
  expect(vi.getTimerCount()).toBeGreaterThan(0)
}

/** Yield to pending I/O and microtasks without waiting on a fake timer. */
export async function flush(): Promise<void> {
  for (let tick = 0; tick < 20; tick++) await new Promise((resolve) => { setImmediate(resolve) })
}

/** Fake only the timer surface the scheduler uses, leaving I/O on the real loop. */
export function fakeTimers(): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
}

/** Write observation episodes that repeat one fact so the worklist has a target. */
export async function seedRepeatedFact(
  memory: MemoryService,
  view: MemoryView,
  fact: string,
  count = 2,
): Promise<void> {
  const workspace = view.workspace
  if (workspace === undefined) throw new Error('seeded view has no workspace')
  for (let index = 0; index < count; index++) {
    await memory.rememberEpisode({
      owner: view.owner,
      scope: { kind: 'project', workspaceId: workspace.id, path: workspace.path },
      kind: 'observation',
      type: 'command',
      title: `step ${String(index)}`,
      narrative: 'Ran the build.',
      facts: [fact],
      concepts: ['build'],
      fingerprint: `fingerprint-${fact}-${String(index)}`,
      source: { sessionId: SessionId(`seed-${String(index)}`) },
    })
  }
}

/** Run records written to a Session. */
export function runRecords(session: Session): readonly DreamRunRecord[] {
  const records: DreamRunRecord[] = []
  for (const event of session.snapshotEvents()) {
    const record = pluginRecordOf(event)
    if (record?.type !== 'plugin:memory-dream/run') continue
    records.push(record.data as DreamRunRecord)
  }
  return records
}
