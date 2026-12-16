/**
 * Experimental cross-session memory. `ctx.memory` stores records in the
 * `tomato_memory` storage domain. Each record belongs to one owner — the
 * account `ctx.tomatoAccount` names, or one local owner on a Host without
 * accounts — and applies either to the owner's profile in every workspace or
 * to one canonical original project directory. Records never enter a Session
 * log. The `@tomato/experimental-tool-memory` plugin is the model-facing and
 * command consumer. Each of the deployment limits admits an automatic page on
 * the Settings server when that server is composed.
 * @module @tomato/experimental-memory
 */

import { createHash, randomUUID } from 'node:crypto'
import { appendFile, mkdir, readdir, realpath, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { brandString } from '@tomato/branded'
import z from '@tomato/schemastery'
import { Service } from '@tomato/cordis'
import type { Context, Volatile } from '@tomato/cordis'
import type {} from '@tomato/gateway'
import type {} from '@tomato/settings'
import type { Session, SessionId } from '@tomato/session'
import type { SessionHeader } from '@tomato/session/types'
import type { Domain, KvTable } from '@tomato/storage-domain'
import type {} from '@tomato/experimental-embeddings'
import { PROVISIONAL_PREFIX, resolveMemoryWorkspace, scopeProjectId } from './project.ts'
import { MemoryIndex } from './search-index.ts'
import { resolveVecExtensionPath } from './sqlite-vec.ts'
import type { EmbeddingJob } from './search-index.ts'
import { decodeVector, encodeVector } from './vector.ts'
import {
  RRF_K, cosineSimilarity, episodeEmbeddingText, memoryEmbeddingText, memoryTokens, reciprocalRankFusion,
  scoreEpisodes, scoreMemories, tokenContainment,
} from './retrieval.ts'
import { boundStatement, normalizeIdentifier, normalizeStatement } from './normalize.ts'
import { WriteLockTimeoutError, withWriteLock } from './write-lock.ts'
import { directoryEntries, orderDirectory, renderDirectoryMarkdown } from './directory.ts'
import type { DirectoryEntry } from './directory.ts'
import { MIN_ACTIVE_EVICTION_VALUE, RELATED_COUNT_CAP, episodeValue, recordValue } from './value.ts'
import {
  EPISODE_BOUNDS, EpisodeId, LOCAL_MEMORY_OWNER, MAX_EPISODE_TYPE_LENGTH, MemoryId, VectorId, accountMemoryOwner,
  episodeDomain, isMemoryIdentifier, memoryDomain, vectorDomain,
} from './storage.ts'
import type { EpisodeRecord, MemoryRecord, VectorRecord } from './storage.ts'
import type {
  EpisodeId as EpisodeIdType, EpisodeScope, EpisodeSearchRequest, EpisodeTimelineRequest,
  VectorId as VectorIdType, VectorTarget,
  MemoryAccess,
  MemoryEdge,
  MemoryId as MemoryIdType,
  MemoryKind,
  MemoryNamespace,
  MemoryNamespaceResolver,
  MemoryNamespaceSubject,
  MemoryOwner,
  MemoryWorkspace,
  ProjectId as ProjectIdType,
  PromotionOutcome,
  MemoryScope,
  MemoryView,
  RecallRequest,
  RememberEpisodeRequest,
  RememberRequest,
  SemanticEdgeKind,
} from './types.ts'

export type * from './types.ts'
export { ProjectId, provisionalProjectId, repositoryRootOf, resolveMemoryWorkspace, scopeProjectId } from './project.ts'
export type { ProjectScope } from './project.ts'
export { INDEX_VERSION, MemoryIndex } from './search-index.ts'
export { bytesToVector, decodeVector, encodeVector, vectorToBytes } from './vector.ts'
export { resolveVecExtensionPath, unpackedExtensionPath } from './sqlite-vec.ts'
export type { EpisodeIndexSearch, RecordIndexSearch } from './search-index.ts'
export {
  EPISODE_BOUNDS,
  EPISODE_KINDS,
  EpisodeId,
  LOCAL_MEMORY_OWNER,
  MEMORY_KINDS,
  MEMORY_STATUSES,
  MemoryId,
  MemoryOwner,
  accountMemoryOwner,
  isMemoryIdentifier,
  MAX_VECTOR_BASE64,
  VectorId,
  episodeDomain,
  episodeRecordSchema,
  memoryDomain,
  memoryRecordSchema,
  vectorDomain,
  vectorRecordSchema,
} from './storage.ts'
export type { EpisodeRecord, MemoryRecord, VectorRecord } from './storage.ts'
export {
  ALTERNATIVE_WEIGHT, RRF_K, cosineSimilarity, episodeEmbeddingText, memoryEmbeddingText, memoryTokens, rankMemories,
  reciprocalRankFusion, scoreEpisodes, scoreMemories, tokenContainment,
} from './retrieval.ts'
export type { ScoredEpisode, ScoredMemory } from './retrieval.ts'
export { boundStatement, normalizeIdentifier, normalizeStatement } from './normalize.ts'
export {
  DEFAULT_EPISODE_TYPE_WEIGHT,
  EPISODE_TYPE_WEIGHTS,
  EPISODE_VALUE_WEIGHTS,
  EVIDENCE_CAP,
  FACT_COUNT_CAP,
  MIN_ACTIVE_EVICTION_VALUE,
  RECORD_KIND_WEIGHTS,
  RECORD_VALUE_WEIGHTS,
  RELATED_COUNT_CAP,
  USAGE_HIT_CAP,
  USAGE_RECENT_DAYS,
  episodeValue,
  isDerivedKey,
  recordValue,
} from './value.ts'
export type { EpisodeValueInput, RecordValueInput } from './value.ts'
export { DIRECTORY_SUMMARY_CHARS, directoryEntries, orderDirectory, renderDirectoryLine, renderDirectoryMarkdown } from './directory.ts'
export type { DirectoryEntry, DirectorySection } from './directory.ts'
export { WriteLockTimeoutError, withWriteLock } from './write-lock.ts'
export type { WriteLockOptions } from './write-lock.ts'

declare module '@tomato/cordis' {
  interface Context {
    /** Host-wide cross-session memory records scoped by owner, then by profile or canonical workspace. */
    memory: MemoryService
    /** Resolve one path below the harness home; provided by application boot. */
    tomatoHomePath?: (...segments: string[]) => string
  }
}

/** Deployment limits for stored and recalled memory; Loader publishes each as a live reference. */
export interface Config {
  /** Maximum records one recall returns. */
  maxRecallResults?: number | Volatile<number>
  /** Maximum pinned records one workspace exposes. */
  maxPinnedRecords?: number | Volatile<number>
  /** Maximum UTF-8 bytes of one record value. */
  maxValueBytes?: number | Volatile<number>
  /** Maximum stored records, including candidates, per owner and workspace. */
  maxRecordsPerWorkspace?: number | Volatile<number>
  /** Maximum active records per owner and workspace; the lowest-value unpinned active record is demoted past it. */
  maxActivePerWorkspace?: number | Volatile<number>
  /** Maximum candidates per owner and workspace; the lowest-value candidate is deleted past it. */
  maxCandidatesPerWorkspace?: number | Volatile<number>
  /** Maximum stored profile records, including candidates, per owner. */
  maxProfileRecords?: number | Volatile<number>
  /** Weight of vector similarity in a blended search score; `0` disables semantic ranking. */
  semanticWeight?: number | Volatile<number>
  /** Candidates one semantic search embeds and reranks. */
  maxSemanticCandidates?: number | Volatile<number>
  /** Minimum cosine similarity for a record the lexical query does not match. */
  semanticFloor?: number | Volatile<number>
  /** Stored episodes per owner and project, including summaries. */
  maxEpisodesPerWorkspace?: number | Volatile<number>
  /** UTF-8 characters one episode may carry across its text fields. */
  maxEpisodeChars?: number | Volatile<number>
  /** Days an episode is retained before pruning. */
  episodeRetentionDays?: number | Volatile<number>
  /** Summaries one history injection considers. */
  historySummaries?: number | Volatile<number>
  /** Episodes one history injection considers. */
  historyEpisodes?: number | Volatile<number>
  /** Cached embedding vectors retained across owners and projects; `0` disables persistence. */
  maxEmbeddingVectors?: number | Volatile<number>
  /** Days a superseded record version is retained; `0` keeps every version. */
  versionRetentionDays?: number | Volatile<number>
  /** Most superseded versions retained per identity; the current version does not count. */
  maxVersionsPerRecord?: number | Volatile<number>
  /** Days a summary episode is retained; observations use `episodeRetentionDays`. */
  summaryRetentionDays?: number | Volatile<number>
  /** Value below which a candidate is pruned once it is older than `candidateGraceHours`. */
  candidateMinValue?: number | Volatile<number>
  /** Hours a candidate keeps its slot before a value below `candidateMinValue` may prune it. */
  candidateGraceHours?: number | Volatile<number>
  /** Days an unconfirmed candidate is kept before it is deleted. */
  candidateRetentionDays?: number | Volatile<number>
  /** Days without use or update before an unpinned active record is demoted to a candidate. */
  idleDemoteDays?: number | Volatile<number>
  /** Minimum milliseconds between medium change checks; `0` never re-reads another process's writes. */
  refreshIntervalMs?: number | Volatile<number>
  /** Milliseconds a write waits for another Host process's memory write lock. */
  writeLockTimeoutMs?: number | Volatile<number>
  /** Milliseconds after which an abandoned write lock file is stolen. */
  writeLockStaleMs?: number | Volatile<number>
  /** SQLite sidecar path for FTS5 retrieval; absent keeps the in-memory scan. */
  indexPath?: string
  /** Embeddings one outbox drain submits; defaults to 32. */
  indexEmbedBatch?: number
  /** Delay before retrying a failed outbox batch; defaults to 5000 ms. */
  indexEmbedRetryMs?: number
  /** Optional sqlite-vec extension path, without the platform suffix. */
  vecExtensionPath?: string
  /** Directory that receives pruned records as monthly JSONL; absent deletes them. */
  coldArchivePath?: string
  /** Months of monthly cold-archive files retained; defaults to 6. */
  coldArchiveRetentionMonths?: number
}

/** Fully resolved deployment limits. */
export interface MemoryLimits {
  /** Maximum records one recall returns. */
  readonly maxRecallResults: number
  /** Maximum pinned records one workspace exposes. */
  readonly maxPinnedRecords: number
  /** Maximum UTF-8 bytes of one record value. */
  readonly maxValueBytes: number
  /** Maximum stored records, including candidates, per owner and workspace. */
  readonly maxRecordsPerWorkspace: number
  /** Maximum active records per owner and workspace; the lowest-value unpinned active record is demoted past it. */
  readonly maxActivePerWorkspace: number
  /** Maximum candidates per owner and workspace; the lowest-value candidate is deleted past it. */
  readonly maxCandidatesPerWorkspace: number
  /** Maximum stored profile records, including candidates, per owner. */
  readonly maxProfileRecords: number
  /** Weight of vector similarity in a blended search score; `0` disables semantic ranking. */
  readonly semanticWeight: number
  /** Candidates one semantic search embeds and reranks. */
  readonly maxSemanticCandidates: number
  /** Minimum cosine similarity for a record the lexical query does not match. */
  readonly semanticFloor: number
  /** Stored episodes per owner and project, including summaries. */
  readonly maxEpisodesPerWorkspace: number
  /** UTF-8 characters one episode may carry across its text fields. */
  readonly maxEpisodeChars: number
  /** Days an episode is retained before pruning. */
  readonly episodeRetentionDays: number
  /** Summaries one history injection considers. */
  readonly historySummaries: number
  /** Episodes one history injection considers. */
  readonly historyEpisodes: number
  /** Cached embedding vectors retained across owners and projects; `0` disables persistence. */
  readonly maxEmbeddingVectors: number
  /** Days a superseded record version is retained; `0` keeps every version. */
  readonly versionRetentionDays: number
  /** Most superseded versions retained per identity; the current version does not count. */
  readonly maxVersionsPerRecord: number
  /** Days a summary episode is retained; observations use `episodeRetentionDays`. */
  readonly summaryRetentionDays: number
  /** Value below which a candidate is pruned once it is older than `candidateGraceHours`. */
  readonly candidateMinValue: number
  /** Hours a candidate keeps its slot before a value below `candidateMinValue` may prune it. */
  readonly candidateGraceHours: number
  /** Days an unconfirmed candidate is kept before it is deleted. */
  readonly candidateRetentionDays: number
  /** Days without use or update before an unpinned active record is demoted to a candidate. */
  readonly idleDemoteDays: number
  /** Minimum milliseconds between medium change checks; `0` never re-reads another process's writes. */
  readonly refreshIntervalMs: number
  /** Milliseconds a write waits for another Host process's memory write lock. */
  readonly writeLockTimeoutMs: number
  /** Milliseconds after which an abandoned write lock file is stolen. */
  readonly writeLockStaleMs: number
}


/** Deepest relation walk one lookup follows; each hop reads the whole view. */
export const MAX_RELATION_DEPTH = 2

/** One lower-kebab-case episode type, such as `bugfix`. */
const EPISODE_TYPE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u

/**
 * Normalize one list field to its stored form: every entry normalized, empty
 * entries dropped, each entry bounded, then the entry count bounded.
 * @param values - caller entries, or `undefined` for none.
 * @param maxEntry - per-entry limit in UTF-16 units.
 * @param maxEntries - stored entry count limit.
 * @returns the normalized entries, at most `maxEntries` long.
 */
function fieldList(values: readonly string[] | undefined, maxEntry: number, maxEntries: number): string[] {
  return (values ?? [])
    .map(value => boundStatement(normalizeStatement(value), maxEntry))
    .filter(value => value !== '')
    .slice(0, maxEntries)
}

/** How a related record connects to the record one hop before it. */
export type MemoryRelation = 'same-entity' | 'same-session' | 'same-key' | SemanticEdgeKind

/** Every structural edge a relation walk follows, in traversal order. */
export const MEMORY_RELATIONS: readonly ('same-entity' | 'same-session' | 'same-key')[] = ['same-entity', 'same-session', 'same-key']

/** Every typed semantic edge kind stored between memory records. */
export const SEMANTIC_EDGE_KINDS: readonly SemanticEdgeKind[] = ['supersedes', 'contradicts', 'supports', 'depends_on']

/** Whether another record of the view connects to the node the walk expands. */
const RELATION_EDGES: Readonly<Record<'same-entity' | 'same-session' | 'same-key', (node: MemoryRecord, other: MemoryRecord) => boolean>> = {
  'same-entity': (node, other) => other.entity === node.entity,
  'same-session': (node, other) => other.source.sessionId === node.source.sessionId,
  'same-key': (node, other) => other.key === node.key,
}

/** One record reached by {@link MemoryService.related}. */
export interface RelatedMemory {
  /** Reached record. */
  readonly record: MemoryRecord
  /** Hops from the starting record; direct neighbors are 1. */
  readonly depth: number
  /** Edge followed from the record at `depth - 1`. */
  readonly via: MemoryRelation
}

/** Minimum word segments in each value before a duplicate comparison is meaningful. */
export const MIN_DUPLICATE_TOKENS = 3

/** Containment at or above which two values state the same thing; precision over recall. */
export const DUPLICATE_COVERAGE = 0.8

/** The fields of a pending write that duplicate detection compares. */
export interface DuplicateQuery {
  /** Owner the write belongs to. */
  readonly owner: MemoryOwner
  /** Scope the write targets. */
  readonly scope: MemoryScope
  /** Statement category the write claims. */
  readonly kind: MemoryKind
  /** Normalized subject of the write. */
  readonly entity: string
  /** Normalized attribute of the write. */
  readonly key: string
  /** Statement the write would store. */
  readonly value: string
}

/** A stored record that states what a pending write states. */
export interface DuplicateMatch {
  /** The stored record; it keeps its own entity, key, and identity. */
  readonly record: MemoryRecord
  /** Shared-word containment of the two values, from {@link DUPLICATE_COVERAGE} to 1. */
  readonly coverage: number
}

/** What one lifecycle pass changed in a view; it is logged, never shown to a model. */
export interface SettleReport {
  /** Candidates stated at least twice that became active. */
  readonly activated: number
  /** Unconfirmed candidates older than `candidateRetentionDays` that were deleted. */
  readonly archived: number
  /** Unpinned active records idle longer than `idleDemoteDays` that became candidates. */
  readonly demoted: number
}

/** Stored counts and capacity of one view, for human inspection. */
export interface MemoryStats {
  /** Every current record version the view sees, active and candidates. */
  readonly total: number
  /** Records whose contents reach search and the snapshot. */
  readonly active: number
  /** Records waiting for a person to confirm them. */
  readonly candidates: number
  /** Pinned workspace records. */
  readonly pinned: number
  /** Every stored version the view sees, current and superseded. */
  readonly versions: number
  /** Profile records of this owner and the owner's profile limit. */
  readonly profile: { readonly stored: number; readonly limit: number }
  /** Workspace records of the view's directory and the workspace limit; `null` without a project directory. */
  readonly workspace: { readonly stored: number; readonly limit: number } | null
  /** Update time of the least recently updated active record, or `null` when none is active. */
  readonly oldestActiveUpdate: number | null
  /** Stored embedding vectors across owners and projects. */
  readonly vectors: number
  /** Pending embedding jobs in the sidecar outbox; `0` when no sidecar is open. */
  readonly outboxPending: number
  /** Mounted embedding provider status, or `null` when no provider is mounted. */
  readonly embeddings: {
    readonly enabled: boolean
    readonly model: string
    readonly dimensions: number
    readonly baseUrl?: string
    readonly failures: number
    readonly lastError?: string
    readonly retryInMs?: number
  } | null
}

/** Stable failure classes of {@link MemoryError}. */
export type MemoryErrorCode = 'value-too-large' | 'workspace-full' | 'profile-full' | 'episode-too-large' | 'episodes-full' | 'write-busy'
  | 'invalid-identifier' | 'invalid-scope' | 'empty-value'

/** Expected rejection of a memory write; `code` is stable for callers. */
export class MemoryError extends Error {
  /**
   * @param message - actionable explanation.
   * @param code - stable failure class.
   */
  constructor(message: string, readonly code: MemoryErrorCode) {
    super(message)
    this.name = 'MemoryError'
  }
}

/** The active form of a current record: confirmed now, and no longer marked as an idle demotion. */
function activate(current: MemoryRecord, now: number): MemoryRecord {
  const { demotedAt: _demotedAt, ...rest } = current
  return { ...rest, status: 'active', updatedAt: now }
}

/** Newest first, then by identity, for a total order. */
function newestFirst(left: MemoryRecord, right: MemoryRecord): number {
  return right.updatedAt - left.updatedAt || left.id.localeCompare(right.id)
}

/** By entity, then by key. */
function byEntityAndKey(left: MemoryRecord, right: MemoryRecord): number {
  return left.entity.localeCompare(right.entity) || left.key.localeCompare(right.key)
}

/** Deterministic attribute of a promoted fact: first concept plus a fact digest. */
function promotionKey(fact: string, episode: EpisodeRecord): string {
  const concept = (episode.concepts[0] ?? episode.type).toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, 40)
  return `${concept === '' ? 'fact' : concept}-${createHash('sha256').update(fact).digest('hex').slice(0, 8)}`
}

/**
 * First fact of an observation that may become a saved record. A failed call
 * only reports its error text, a lesson states how a tool behaves rather than
 * what the project is, and a successful shell call often reports its exit
 * code; none is a durable statement about the project.
 * @param episode - stored observation.
 * @returns the promotable fact, or `undefined` for session noise.
 */
function promotableFact(episode: EpisodeRecord): string | undefined {
  const fact = episode.facts[0]?.trim()
  if (fact === undefined || fact === '' || /^exit \d+$/u.test(fact) || /^failed\b/iu.test(fact)
    || episode.type === 'failure' || episode.type === 'lesson') return undefined
  return fact
}

/** An episode scope after resolution: identity and canonical path are both present. */
type ResolvedEpisodeScope = EpisodeScope & { readonly workspaceId: ProjectIdType; readonly path: string }

/** Whether two scopes name the same profile or the same project identity. */
function sameScope(left: MemoryScope, right: MemoryScope): boolean {
  if (left.kind === 'profile' && right.kind === 'profile') return true
  if (left.kind === 'profile' || right.kind === 'profile') return false
  return scopeProjectId(left) === scopeProjectId(right)
}

/** Whether a view sees a record. */
function visibleIn(view: MemoryView, record: MemoryRecord): boolean {
  if (record.owner !== view.owner) return false
  if (record.scope.kind === 'profile') return view.profile !== false
  return inWorkspace(view, record)
}

/**
 * Whether one workspace record belongs to the view's project directory.
 *
 * A record written before path-scoped identities carries no path and stays
 * visible, so existing memory survives the tightening (compatibility
 * conversion); a record with a path reaches only the directory it names.
 * @param view - owner and optional project.
 * @param record - record to place in the project.
 * @returns whether the record is visible in this workspace.
 */
function inWorkspace(view: MemoryView, record: MemoryRecord): boolean {
  const workspace = view.workspace
  if (workspace === undefined || record.scope.kind !== 'workspace') return false
  if (scopeProjectId(record.scope) !== workspace.id) return false
  if (view.pathScoped !== true) return true
  return record.scope.path === undefined || record.scope.path === workspace.path
}

/**
 * Whether a candidate is worth putting in front of a person now.
 *
 * A candidate is due when it carries a replacement proposal, when it was stated
 * more than once, and it is not due while a person already dismissed it at the
 * same evidence count: dismissing silences that statement until another session
 * or turn states it again.
 * @param record - current record version.
 * @returns whether the person should be asked to confirm or drop it.
 */
export function isDue(record: MemoryRecord): boolean {
  if (record.status !== 'candidate') return false
  if (record.proposalFor !== undefined) return true
  const evidence = record.evidence ?? 1
  if (evidence < 2) return false
  return record.dismissedEvidence === undefined || evidence > record.dismissedEvidence
}

/** Whether one record version is the current one. */
/** Whether `recall()` may return a current record: an active one, or a candidate an idle demotion produced. */
function searchable(record: MemoryRecord): boolean {
  return record.status === 'active' || record.demotedAt !== undefined
}

function isCurrent(record: MemoryRecord): boolean {
  return record.validTo === undefined
}

/** Whether a record version was valid at `asOf` (epoch milliseconds). */
function isValidAt(record: MemoryRecord, asOf: number): boolean {
  const start = record.validFrom ?? record.occurredAt ?? record.createdAt
  return start <= asOf && (record.validTo === undefined || record.validTo > asOf)
}

/** The account owner in force, or the reason no owner may be used. */
type OwnerResolution =
  | { readonly kind: 'available'; readonly owner: MemoryOwner }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'loading' }

/**
 * Map an unavailable owner to the public access result.
 * @param resolved - a resolution that is not `available`.
 * @returns `account-loading` before verification, otherwise `sign-in-required`.
 */
function unavailableAccess(resolved: Exclude<OwnerResolution, { readonly kind: 'available' }>): MemoryAccess {
  return { kind: resolved.kind === 'loading' ? 'account-loading' : 'sign-in-required' }
}

/** Map the cache's record family to the sidecar's object family. */
function indexTargetOf(target: VectorTarget): 'record' | 'episode' {
  return target === 'fact' ? 'record' : 'episode'
}

/** Stable identity of one record across its versions. */
function identityKey(record: MemoryRecord): string {
  const scope = record.scope.kind === 'profile' ? 'profile' : `workspace:${scopeProjectId(record.scope)}`
  return `${record.owner}\u0000${scope}\u0000${record.entity}\u0000${record.key}`
}

/**
 * Resolve deployment limits; direct construction outside Loader normalization is validated here.
 * @param config - partially specified limits.
 * @returns every limit, defaulted.
 */
export function resolveMemoryLimits(config: Config): MemoryLimits {
  const current = (value: number | Volatile<number> | undefined): number | undefined =>
    value === undefined || typeof value === 'number' ? value : value.get()
  const limits: MemoryLimits = {
    maxRecallResults: current(config.maxRecallResults) ?? 10,
    maxPinnedRecords: current(config.maxPinnedRecords) ?? 20,
    maxValueBytes: current(config.maxValueBytes) ?? 1024,
    maxRecordsPerWorkspace: current(config.maxRecordsPerWorkspace) ?? 300,
    maxActivePerWorkspace: current(config.maxActivePerWorkspace) ?? 200,
    maxCandidatesPerWorkspace: current(config.maxCandidatesPerWorkspace) ?? 100,
    maxProfileRecords: current(config.maxProfileRecords) ?? 100,
    semanticWeight: current(config.semanticWeight) ?? 0.35,
    maxSemanticCandidates: current(config.maxSemanticCandidates) ?? 50,
    semanticFloor: current(config.semanticFloor) ?? 0.35,
    maxEpisodesPerWorkspace: current(config.maxEpisodesPerWorkspace) ?? 1000,
    maxEpisodeChars: current(config.maxEpisodeChars) ?? 8000,
    episodeRetentionDays: current(config.episodeRetentionDays) ?? 90,
    historySummaries: current(config.historySummaries) ?? 1,
    historyEpisodes: current(config.historyEpisodes) ?? 5,
    maxEmbeddingVectors: current(config.maxEmbeddingVectors) ?? 2000,
    versionRetentionDays: current(config.versionRetentionDays) ?? 90,
    maxVersionsPerRecord: current(config.maxVersionsPerRecord) ?? 10,
    summaryRetentionDays: current(config.summaryRetentionDays) ?? 365,
    candidateMinValue: current(config.candidateMinValue) ?? 20,
    candidateGraceHours: current(config.candidateGraceHours) ?? 72,
    candidateRetentionDays: current(config.candidateRetentionDays) ?? 30,
    idleDemoteDays: current(config.idleDemoteDays) ?? 90,
    refreshIntervalMs: current(config.refreshIntervalMs) ?? 1000,
    writeLockTimeoutMs: current(config.writeLockTimeoutMs) ?? 2000,
    writeLockStaleMs: current(config.writeLockStaleMs) ?? 30_000,
  }
  for (const field of ['maxRecallResults', 'maxPinnedRecords', 'maxValueBytes', 'maxRecordsPerWorkspace', 'maxActivePerWorkspace', 'maxCandidatesPerWorkspace', 'maxProfileRecords', 'maxSemanticCandidates', 'maxEpisodesPerWorkspace', 'maxEpisodeChars', 'episodeRetentionDays', 'maxVersionsPerRecord', 'summaryRetentionDays', 'candidateGraceHours', 'candidateRetentionDays', 'idleDemoteDays', 'writeLockTimeoutMs', 'writeLockStaleMs'] as const) {
    const value = limits[field]
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new TypeError(`experimental-memory: ${field} must be a positive safe integer`)
    }
  }
  for (const field of ['historySummaries', 'historyEpisodes', 'maxEmbeddingVectors', 'versionRetentionDays', 'refreshIntervalMs'] as const) {
    const value = limits[field]
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new TypeError(`experimental-memory: ${field} must be a non-negative safe integer`)
    }
  }
  for (const field of ['semanticWeight', 'semanticFloor'] as const) {
    const value = limits[field]
    if (!Number.isFinite(value) || value < 0 || value > 1) {
      throw new TypeError(`experimental-memory: ${field} must be a number from 0 to 1`)
    }
  }
  if (!Number.isFinite(limits.candidateMinValue) || limits.candidateMinValue < 0 || limits.candidateMinValue > 100) {
    throw new TypeError('experimental-memory: candidateMinValue must be a number from 0 to 100')
  }
  return limits
}

/**
 * Host-wide memory service. Every operation names the owner or view it acts
 * on, and records of other owners and other workspaces are invisible to it.
 * Writes are serialized by the storage domain and durable before they resolve.
 */
export class MemoryService extends Service {
  static inject = ['storageDomain']

  static Config = z.object({
    maxRecallResults: z.number().step(1).min(1).max(50).default(10).volatile(),
    maxPinnedRecords: z.number().step(1).min(1).max(100).default(20).volatile(),
    maxValueBytes: z.number().step(1).min(16).max(16_384).default(1024).volatile(),
    maxRecordsPerWorkspace: z.number().step(1).min(1).max(100_000).default(300).volatile(),
    maxActivePerWorkspace: z.number().step(1).min(1).max(100_000).default(200).volatile(),
    maxCandidatesPerWorkspace: z.number().step(1).min(1).max(100_000).default(100).volatile(),
    maxProfileRecords: z.number().step(1).min(1).max(10_000).default(100).volatile(),
    semanticWeight: z.number().min(0).max(1).default(0.35).volatile(),
    maxSemanticCandidates: z.number().step(1).min(1).max(500).default(50).volatile(),
    semanticFloor: z.number().min(0).max(1).default(0.35).volatile(),
    maxEpisodesPerWorkspace: z.number().step(1).min(1).max(10_000).default(1000).volatile(),
    maxEpisodeChars: z.number().step(1).min(1).max(65_536).default(8000).volatile(),
    episodeRetentionDays: z.number().step(1).min(1).max(3650).default(90).volatile(),
    historySummaries: z.number().step(1).min(0).max(10).default(1).volatile(),
    historyEpisodes: z.number().step(1).min(0).max(50).default(5).volatile(),
    maxEmbeddingVectors: z.number().step(1).min(0).max(100_000).default(2000).volatile(),
    versionRetentionDays: z.number().step(1).min(0).max(3650).default(90).volatile(),
    maxVersionsPerRecord: z.number().step(1).min(1).max(1000).default(10).volatile(),
    summaryRetentionDays: z.number().step(1).min(1).max(36_500).default(365).volatile(),
    candidateMinValue: z.number().min(0).max(100).default(20).volatile(),
    candidateGraceHours: z.number().step(1).min(1).max(720).default(72).volatile(),
    candidateRetentionDays: z.number().step(1).min(1).max(3650).default(30).volatile(),
    idleDemoteDays: z.number().step(1).min(1).max(3650).default(90).volatile(),
    refreshIntervalMs: z.number().step(1).min(0).max(3_600_000).default(1000).volatile(),
    writeLockTimeoutMs: z.number().step(1).min(1).max(600_000).default(2000).volatile(),
    writeLockStaleMs: z.number().step(1).min(1000).max(3_600_000).default(30_000).volatile(),
    indexPath: z.string(),
    indexEmbedBatch: z.number().step(1).min(1).max(256).default(32),
    indexEmbedRetryMs: z.number().step(1).min(1000).max(300_000).default(5000),
    vecExtensionPath: z.string(),
    coldArchivePath: z.string(),
    coldArchiveRetentionMonths: z.number().step(1).min(1).max(120).default(6),
  })

  /** Deployment limits read from the live configuration. */
  get limits(): MemoryLimits { return resolveMemoryLimits(this.config) }

  private domain: Domain<typeof memoryDomain> | undefined
  private episodeDomain: Domain<typeof episodeDomain> | undefined
  private vectorDomain: Domain<typeof vectorDomain> | undefined
  private index: MemoryIndex | undefined
  /** Orders this process's read-modify-write memory writes; the domain chain orders single calls only. */
  private writeChain: Promise<unknown> = Promise.resolve()
  /** When this process last asked the medium whether another process wrote. */
  private lastRefreshAt = 0
  /** Change tokens read at the last refresh, one per domain; `undefined` before the first read. */
  private changeStamps: readonly (number | undefined)[] | undefined
  private embeddingTimer: NodeJS.Timeout | undefined
  private embeddingAbort: AbortController | undefined
  private embeddingDraining = false
  private embedBatchSize = 32
  private embedRetryMs = 5_000
  private readonly workspaces = new WeakMap<Session, Promise<string | undefined>>()
  /** Namespace resolvers in registration order; the first defined answer wins. */
  private readonly namespaceResolvers: MemoryNamespaceResolver[] = []
  /** Views this process already settled once after activation, keyed by owner and project identity. */
  private readonly settledViews = new Set<string>()
  /** In-memory semantic edges used when no SQLite sidecar is open. */
  private readonly memoryEdges = new Map<string, MemoryEdge>()

  /**
   * @param ctx - Host context owning the storage domain.
   * @param config - validated deployment limits.
   */
  constructor(ctx: Context, private readonly config: Config = {}) {
    super(ctx, 'memory')
    // Fail loud before the domain opens; every later read resolves the live references again.
    resolveMemoryLimits(config)
  }

  protected async [Service.init](): Promise<void> {
    // This class is the Loader entry whose id also names the form, so the
    // page it admits carries the limits resolved above.
    this.ctx.inject(['settings'], (ctx) => {
      ctx.settings.configure({}, this.ctx.fiber)
    })
    const domain = await this.ctx.storageDomain.open(memoryDomain)
    for (const [key, record] of domain.table('records').entries()) {
      if (key === record.id) continue
      // The mismatch is the actionable failure; a rejecting close must not replace it.
      try {
        await domain.close()
      } catch (error: unknown) {
        this.ctx.logger.warn(`experimental-memory: closing the domain after a key mismatch failed: ${String(error)}`)
      }
      throw new Error(`experimental-memory: stored key "${key}" differs from record id "${record.id}"`)
    }
    const episodes = await this.ctx.storageDomain.open(episodeDomain)
    for (const [key, record] of episodes.table('records').entries()) {
      if (key === record.id) continue
      try {
        await episodes.close()
      } catch (error: unknown) {
        this.ctx.logger.warn(`experimental-memory: closing the episode domain after a key mismatch failed: ${String(error)}`)
      }
      throw new Error(`experimental-memory: stored episode key "${key}" differs from record id "${record.id}"`)
    }
    const vectors = await this.ctx.storageDomain.open(vectorDomain)
    for (const [key, record] of vectors.table('vectors').entries()) {
      if (key === record.id) continue
      try {
        await vectors.close()
      } catch (error: unknown) {
        this.ctx.logger.warn(`experimental-memory: closing the vector domain after a key mismatch failed: ${String(error)}`)
      }
      throw new Error(`experimental-memory: stored vector key "${key}" differs from record id "${record.id}"`)
    }
    this.domain = domain
    this.episodeDomain = episodes
    this.vectorDomain = vectors
    const migrated = await this.migrateProjectScopes(domain.table('records'), episodes.table('records'))
    const repaired = await this.repairCurrentVersions(domain.table('records'))
    const homePath = this.ctx.get('tomatoHomePath')
    const indexPath = this.config.indexPath
      ?? (homePath === undefined ? undefined : homePath('memory', 'index-v1.sqlite'))
    if (indexPath !== undefined) {
      if (indexPath.trim() === '') throw new TypeError('experimental-memory: indexPath must not be empty')
      const vecExtensionPath = this.config.vecExtensionPath ?? await resolveVecExtensionPath()
      try {
        /* v8 ignore next -- hosts without a platform binary have no extension path. */
        this.index = new MemoryIndex(indexPath, vecExtensionPath === undefined ? {} : { vecExtensionPath })
        const currentRecords = this.currentRecords()
        if (migrated > 0 || repaired > 0 || this.index.needsRebuild()) {
          this.index.rebuild(currentRecords, this.allEpisodes())
        }
      } catch (error: unknown) {
        // A path the operator named explicitly is a configuration error and
        // fails loud. Otherwise the sidecar is derived data: another Host
        // process may hold it, or it may be damaged, so recall keeps scanning
        // the domains instead of failing the whole service.
        if (this.config.vecExtensionPath !== undefined) throw error
        this.index = undefined
        this.ctx.logger.warn(`experimental-memory: opening the search index failed; recall scans the domains: ${String(error)}`)
      }
      /* v8 ignore next -- the Loader schema fills the default. */
      const batch = this.config.indexEmbedBatch ?? 32
      /* v8 ignore next -- the Loader schema fills the default. */
      const retry = this.config.indexEmbedRetryMs ?? 5_000
      /* v8 ignore next -- the Loader schema rejects a non-positive batch before activation. */
      if (!Number.isSafeInteger(batch) || batch < 1) throw new TypeError('experimental-memory: indexEmbedBatch must be a positive safe integer')
      /* v8 ignore next -- the Loader schema rejects a non-positive retry before activation. */
      if (!Number.isSafeInteger(retry) || retry < 1) throw new TypeError('experimental-memory: indexEmbedRetryMs must be a positive safe integer')
      this.embedBatchSize = batch
      this.embedRetryMs = retry
      this.ctx.inject(['embeddings'], () => { this.scheduleEmbedding(0) })
    }
    this.ctx.inject(['workspaceRegistry'], () => {
      // A registry mounted after this service turns provisional ids into its stable ids.
      void this.reconcileProjectIds().catch((error: unknown) => {
        this.ctx.logger.warn(`experimental-memory: reconciling project identities failed: ${String(error)}`)
      })
    })
    this.ctx.effect(() => async () => {
      /* v8 ignore next -- a live worker timer on disposal is covered by the lifecycle test set. */
      if (this.embeddingTimer !== undefined) clearTimeout(this.embeddingTimer)
      this.embeddingTimer = undefined
      this.embeddingAbort?.abort()
      this.index?.close()
      this.index = undefined
      await domain.close()
      await episodes.close()
      await vectors.close()
    }, 'experimental-memory: close storage domains')
  }

  /** The open domain; every public method runs only after activation. */
  /** The open episode domain; every public episode method runs only after activation. */
  private get episodes() {
    /* v8 ignore next -- Cordis publishes the service only after initialization resolves */
    if (this.episodeDomain === undefined) throw new Error('experimental-memory: service used before activation')
    return this.episodeDomain.table('records')
  }

  /** The open vector domain; every cache operation runs only after activation. */
  private get vectors() {
    /* v8 ignore next -- Cordis publishes the service only after initialization resolves */
    if (this.vectorDomain === undefined) throw new Error('experimental-memory: service used before activation')
    return this.vectorDomain.table('vectors')
  }

  /** Every cached vector, in storage order. */
  private allVectors(): VectorRecord[] {
    return [...this.vectors.entries()].map(([, record]) => record)
  }

  /** Every current record version, in storage order. */
  private currentRecords(): MemoryRecord[] {
    return this.all().filter(isCurrent)
  }

  /** Every stored episode, in storage order. */
  private allEpisodes(): EpisodeRecord[] {
    return [...this.episodes.entries()].map(([, record]) => record)
  }

  /**
   * Mirror one record into the sidecar. A failed mirror marks the file stale
   * and falls back to the in-memory scan for this process.
   * @param record - the durable record.
   */
  private indexRecord(record: MemoryRecord): void {
    if (this.index === undefined) return
    try {
      this.index.putRecord(record)
      this.scheduleEmbedding(0)
    } catch (error: unknown) {
      /* v8 ignore next -- contained by disableIndex */
      this.disableIndex(error)
    }
  }

  /**
   * Remove one record from the sidecar and drop its in-memory semantic edges.
   * @param id - stored record identity.
   */
  private unindexRecord(id: MemoryIdType): void {
    for (const [edgeKey, edge] of this.memoryEdges) {
      if (edge.fromId === id || edge.toId === id) this.memoryEdges.delete(edgeKey)
    }
    if (this.index === undefined) return
    try {
      this.index.deleteRecord(id)
    } catch (error: unknown) {
      /* v8 ignore next -- contained by disableIndex */
      this.disableIndex(error)
    }
  }

  /** Store one typed semantic edge in the sidecar when open, otherwise in memory. */
  private storeEdge(edge: MemoryEdge): void {
    const key = `${edge.fromId}\u0000${edge.toId}\u0000${edge.kind}`
    this.memoryEdges.set(key, edge)
    if (this.index === undefined) return
    try {
      this.index.putEdge(edge)
    } catch (error: unknown) {
      /* v8 ignore next -- contained by disableIndex */
      this.disableIndex(error)
    }
  }

  /** Read every semantic edge incident on one record from the sidecar or in-memory map. */
  private incidentEdges(id: MemoryIdType): readonly MemoryEdge[] {
    if (this.index !== undefined) {
      try {
        return this.index.edgesOf(id)
      } catch (error: unknown) {
        /* v8 ignore next -- contained by disableIndex */
        this.disableIndex(error)
      }
    }
    const list: MemoryEdge[] = []
    for (const edge of this.memoryEdges.values()) {
      if (edge.fromId === id || edge.toId === id) list.push(edge)
    }
    list.sort((left, right) => right.createdAt - left.createdAt
      || left.fromId.localeCompare(right.fromId)
      || left.toId.localeCompare(right.toId)
      || left.kind.localeCompare(right.kind))
    return list
  }

  /**
   * Mirror one episode into the sidecar.
   * @param episode - the durable episode.
   */
  private indexEpisode(episode: EpisodeRecord): void {
    if (this.index === undefined) return
    try {
      this.index.putEpisode(episode)
      this.scheduleEmbedding(0)
    } catch (error: unknown) {
      /* v8 ignore next -- contained by disableIndex */
      this.disableIndex(error)
    }
  }

  /**
   * Remove one episode from the sidecar.
   * @param id - stored episode identity.
   */
  private unindexEpisode(id: EpisodeIdType): void {
    if (this.index === undefined) return
    try {
      this.index.deleteEpisode(id)
    } catch (error: unknown) {
      /* v8 ignore next -- contained by disableIndex */
      this.disableIndex(error)
    }
  }

  /* v8 ignore start -- a failed sidecar write falls back to the in-memory scan. */
  /**
   * Mark the sidecar stale, close it, and continue with the in-memory scan.
   * @param error - the failed index operation.
   */
  private disableIndex(error: unknown): void {
    this.ctx.logger.warn(`experimental-memory: search index unavailable: ${String(error)}`)
    try {
      this.index?.markDirty()
    } catch (markError: unknown) {
      this.ctx.logger.warn(`experimental-memory: marking the search index stale failed: ${String(markError)}`)
    }
    try {
      this.index?.close()
    } catch (closeError: unknown) {
      this.ctx.logger.warn(`experimental-memory: closing the search index failed: ${String(closeError)}`)
    }
    this.index = undefined
  }
  /* v8 ignore stop */

  /**
   * Schedule one outbox drain. A disabled sidecar, a missing provider, or a
   * disabled vector cache leaves the queue untouched.
   * @param delay - milliseconds before the drain.
   */
  private scheduleEmbedding(delay: number): void {
    if (this.index === undefined || this.embeddingTimer !== undefined) return
    if (this.limits.maxEmbeddingVectors === 0) return
    const embeddings = this.ctx.get('embeddings')
    if (embeddings === undefined || !embeddings.enabled) return
    this.embeddingTimer = setTimeout(() => {
      this.embeddingTimer = undefined
      void this.drainEmbeddings()
    }, delay)
    this.embeddingTimer.unref()
  }

  /**
   * Drain one batch of the embedding outbox and store its vectors. Provider
   * failures delay the batch; a sidecar failure closes the derived index and
   * leaves lexical search reading the authoritative domains.
   */
  private async drainEmbeddings(): Promise<void> {
    const index = this.index
    const embeddings = this.ctx.get('embeddings')
    /* v8 ignore next -- the worker runs only with an open index and a mounted provider; disposal aborts it. */
    if (index === undefined || embeddings === undefined || !embeddings.enabled || this.embeddingDraining) return
    this.embeddingDraining = true
    const jobs: { job: EmbeddingJob; text: string }[] = []
    try {
      index.syncEmbeddingModel(embeddings.model)
      index.ensureEmbeddings()
      const pending = index.pendingEmbeddings(Date.now(), this.embedBatchSize)
      /* v8 ignore next -- the inject callback may drain an empty queue before the first write. */
      if (pending.length === 0) return
      for (const job of pending) {
        const record = job.target === 'record' ? this.records.get(MemoryId(job.objectId)) : undefined
        const episode = job.target === 'episode' ? this.episodes.get(EpisodeId(job.objectId)) : undefined
        /* v8 ignore next 5 -- a queued object removed before its drain needs storage fault injection. */
        if (record === undefined && episode === undefined) {
          if (job.target === 'record') index.deleteRecord(job.objectId)
          else index.deleteEpisode(job.objectId)
          continue
        }
        jobs.push({
          job,
          text: record === undefined ? episodeEmbeddingText(episode as EpisodeRecord) : memoryEmbeddingText(record),
        })
      }
      /* v8 ignore next 4 -- every queued object was removed before its drain. */
      if (jobs.length === 0) {
        if (index.outboxCount() > 0) this.scheduleEmbedding(0)
        return
      }
      const controller = new AbortController()
      this.embeddingAbort = controller
      const vectors = await embeddings.embed({ texts: jobs.map(entry => entry.text), signal: controller.signal })
      /* v8 ignore next -- only disposal closes the index, and it aborts the provider first. */
      if (this.index !== index) return
      /* v8 ignore start -- a malformed provider reply is covered by the provider contract tests. */
      if (vectors.length !== jobs.length) {
        throw new Error(`the embedding provider returned ${vectors.length} vectors for ${jobs.length} inputs`)
      }
      /* v8 ignore stop */
      for (const [position, entry] of jobs.entries()) {
        const vector = vectors[position]
        /* v8 ignore next -- the count check above rejects a short reply first. */
        if (vector === undefined) throw new Error('the embedding provider returned no vector for one object')
        index.putVector(entry.job.target, entry.job.objectId, embeddings.model, vector.length, vector, entry.job.contentUpdatedAt)
        index.completeEmbedding(entry.job.seq)
      }
      if (index.outboxCount() > 0) this.scheduleEmbedding(0)
    } catch (error: unknown) {
      /* v8 ignore next -- disposal aborts the provider; a closed index is the same path. */
      if (this.embeddingAbort?.signal.aborted === true || this.index !== index) return
      this.ctx.logger.warn(`experimental-memory: embedding the search index failed: ${String(error)}`)
      try {
        index.retryEmbeddings(jobs.map(entry => entry.job.seq), Date.now() + this.embedRetryMs)
      } catch (retryError: unknown) {
        this.disableIndex(retryError)
        return
      }
      this.scheduleEmbedding(this.embedRetryMs)
    } finally {
      this.embeddingDraining = false
      this.embeddingAbort = undefined
    }
  }

  /** Episodes of the view's owner and project, newest first. */
  private visibleEpisodes(view: MemoryView): EpisodeRecord[] {
    const workspace = view.workspace
    if (workspace === undefined) return []
    return this.allEpisodes()
      .filter(record => record.owner === view.owner
        && scopeProjectId(record.scope) === workspace.id
        && (view.pathScoped !== true || record.scope.path === undefined || record.scope.path === workspace.path))
      .sort((left, right) => right.createdAt - left.createdAt || left.id.localeCompare(right.id))
  }

  /**
   * Candidate records for one recall. With a sidecar open, FTS5 returns the
   * strongest active matches; without one, every visible active record is a
   * candidate and the ranking stage owns the scan.
   * @param view - owner and optional project.
   * @param text - query text.
   * @param alternatives - additional wordings of the query.
   * @param kind - optional kind filter.
   * @returns candidate records in sidecar order.
   */
  private async recallCandidates(
    view: MemoryView,
    text: string,
    alternatives: readonly string[] | undefined,
    kind: MemoryKind | undefined,
    asOf: number | undefined,
  ): Promise<{
    readonly records: MemoryRecord[]
    readonly ftsIds: readonly string[]
    readonly vecIds: readonly string[]
    readonly queryVector?: Float32Array
  }> {
    const index = this.index
    // Point-in-time queries read historical versions that the live sidecar does not hold.
    if (index === undefined || asOf !== undefined) {
      const records = this.all().filter(record => visibleIn(view, record)
        && (asOf === undefined ? isCurrent(record) : isValidAt(record, asOf))
        && searchable(record)
        && (kind === undefined || record.kind === kind))
      return { records, ftsIds: [], vecIds: [] }
    }
    const embeddings = this.ctx.get('embeddings')
    const semantic = embeddings !== undefined && embeddings.enabled
      && this.limits.semanticWeight > 0 && memoryTokens(text).length > 0
    const lexicalLimit = semantic
      ? Math.max(this.limits.maxRecallResults * 2, this.limits.maxSemanticCandidates)
      : this.limits.maxSemanticCandidates
    const ftsIds = index.searchRecordIds({
      view,
      text,
      limit: lexicalLimit,
      ...alternatives === undefined ? {} : { alternatives },
      ...kind === undefined ? {} : { kind },
    })
    const ids = new Set(ftsIds)
    let vecIds: string[] = []
    let queryVector: Float32Array | undefined
    if (embeddings !== undefined && semantic) {
      try {
        const [query] = await embeddings.embed({ texts: [text] })
        /* v8 ignore next 6 -- a provider returning no query vector leaves lexical candidates. */
        if (query !== undefined) {
          queryVector = query
          vecIds = index.nearestRecordIds(
            view, query, this.limits.maxSemanticCandidates, embeddings.model,
          )
          for (const id of vecIds) ids.add(id)
        }
      /* v8 ignore next 3 -- a failed query embedding leaves lexical candidates. */
      } catch (error: unknown) {
        /* v8 ignore next -- a failed query embedding leaves lexical candidates. */
        this.ctx.logger.warn(`experimental-memory: semantic candidates unavailable: ${String(error)}`)
      }
    }
    // The sidecar index lists active rows only; a demoted candidate joins the
    // candidates when the query matches its words lexically.
    for (const record of this.all()) {
      if (!visibleIn(view, record) || !isCurrent(record) || record.demotedAt === undefined) continue
      if (kind !== undefined && record.kind !== kind) continue
      if (scoreMemories([record], text, alternatives)[0]?.score === 0) continue
      ids.add(record.id)
    }
    const records = [...ids].flatMap((id) => {
      const record = this.records.get(MemoryId(id))
      /* v8 ignore next 2 -- a stale sidecar row resolves to no record */
      if (record === undefined) return []
      return [record]
    })
    return { records, ftsIds, vecIds, ...queryVector === undefined ? {} : { queryVector } }
  }

  /**
   * Candidate episodes for one search, from the sidecar when it is open and
   * from the visible episodes otherwise.
   * @param request - view, text, alternatives, kind/time filters, session exclusion, and limit.
   * @returns candidate episodes plus independent FTS5 and vector rank lists when the sidecar ran.
   */
  private async episodeCandidates(
    request: EpisodeSearchRequest,
  ): Promise<{
    readonly records: EpisodeRecord[]
    readonly ftsIds: readonly string[]
    readonly vecIds: readonly string[]
    readonly queryVector?: Float32Array
  }> {
    const view = request.view
    if (view.workspace === undefined) return { records: [], ftsIds: [], vecIds: [] }
    const { kinds, since, until } = request
    if (this.index === undefined) {
      const records = this.visibleEpisodes(view).filter(record =>
        (kinds === undefined || kinds.includes(record.kind))
        && (since === undefined || record.createdAt >= since)
        && (until === undefined || record.createdAt <= until))
      return { records, ftsIds: [], vecIds: [] }
    }
    const index = this.index
    const embeddings = this.ctx.get('embeddings')
    const requested = request.limit ?? this.limits.maxRecallResults
    // Excluding a Session removes candidates after the index returns them, so ask
    // for a wider pool than the visible result needs.
    const resultLimit = request.excludeSession === undefined
      ? requested
      : Math.min(requested * 2, this.limits.maxSemanticCandidates)
    const semantic = embeddings !== undefined && embeddings.enabled
      && this.limits.semanticWeight > 0 && memoryTokens(request.text).length > 0
    const lexicalLimit = semantic ? Math.max(resultLimit * 2, this.limits.maxSemanticCandidates) : this.limits.maxSemanticCandidates
    const ftsIds = index.searchEpisodeIds({
      view,
      text: request.text,
      limit: lexicalLimit,
      ...request.alternatives === undefined ? {} : { alternatives: request.alternatives },
      ...kinds === undefined ? {} : { kinds },
      ...since === undefined ? {} : { since },
      ...until === undefined ? {} : { until },
    })
    const ids = new Set(ftsIds)
    let vecIds: string[] = []
    let queryVector: Float32Array | undefined
    if (embeddings !== undefined && semantic) {
      try {
        const [query] = await embeddings.embed({ texts: [request.text] })
        /* v8 ignore next 6 -- a provider returning no query vector leaves lexical candidates. */
        if (query !== undefined) {
          queryVector = query
          vecIds = index.nearestEpisodeIds(
            view, query, this.limits.maxSemanticCandidates, embeddings.model,
          )
          for (const id of vecIds) ids.add(id)
        }
      /* v8 ignore next 3 -- a failed query embedding leaves lexical candidates. */
      } catch (error: unknown) {
        /* v8 ignore next -- a failed query embedding leaves lexical candidates. */
        this.ctx.logger.warn(`experimental-memory: semantic episode candidates unavailable: ${String(error)}`)
      }
    }
    const records = [...ids].flatMap((id) => {
      const record = this.episodes.get(EpisodeId(id))
      /* v8 ignore next 2 -- a stale sidecar row resolves to no episode */
      if (record === undefined) return []
      return [record]
    })
    return { records, ftsIds, vecIds, ...queryVector === undefined ? {} : { queryVector } }
  }

  private get records() {
    /* v8 ignore next -- Cordis publishes the service only after initialization resolves */
    if (this.domain === undefined) throw new Error('experimental-memory: service used before activation')
    return this.domain.table('records')
  }

  /** Every stored record, in storage order. */
  private all(): MemoryRecord[] {
    return [...this.records.entries()].map(([, record]) => record)
  }

  /**
   * Resolve the canonical workspace of a Session from its immutable header
   * directory, once per Session.
   */
  private workspaceOf(session: Session): Promise<string | undefined> {
    let workspace = this.workspaces.get(session)
    if (workspace === undefined) {
      const cwd = session.header.cwd
      workspace = cwd === undefined ? Promise.resolve(undefined) : realpath(cwd).then(
        path => path,
        (error: unknown) => {
          // A missing project directory leaves the Session with profile records only instead of failing its turn.
          this.ctx.logger.warn(`experimental-memory: directory of Session "${session.id}" is unavailable: ${String(error)}`)
          return undefined
        },
      )
      this.workspaces.set(session, workspace)
    }
    return workspace
  }

  /**
   * The owner this Host serves now, read at each call because sign-in can
   * change between turns: the signed-in account where the gateway names
   * accounts, the local owner where it does not, and whether a Host that names
   * accounts is signed out or has not verified a session yet.
   * @returns the resolved owner, or the reason it is unavailable.
   */
  private owner(): OwnerResolution {
    const account = this.ctx.get('tomatoAccount')
    if (account === undefined) return { kind: 'available', owner: LOCAL_MEMORY_OWNER }
    const current = account.current()
    switch (current.status) {
      case 'signed-in':
        return { kind: 'available', owner: accountMemoryOwner(current.user.id) }
      case 'signed-out':
        return { kind: 'signed-out' }
      case 'unknown':
        return { kind: 'loading' }
      /* v8 ignore next 2 -- CurrentAccount is closed and every member is handled above */
      default:
        throw new TypeError(`unknown account state: ${String(current)}`)
    }
  }

  /**
   * Register a Session namespace resolver. The first resolver that answers
   * defines the Session's isolated memory identity; a resolver that returns
   * `undefined` leaves the question to the next registration.
   * @param resolver - namespace decision for one Session subject.
   * @returns exact disposer that removes this registration.
   */
  registerNamespaceResolver(resolver: MemoryNamespaceResolver): () => void {
    this.namespaceResolvers.push(resolver)
    let active = true
    return () => {
      if (!active) return
      active = false
      const index = this.namespaceResolvers.indexOf(resolver)
      if (index >= 0) this.namespaceResolvers.splice(index, 1)
    }
  }

  /** The first namespace a registered resolver assigns to one Session subject. */
  private namespaceOf(subject: MemoryNamespaceSubject): MemoryNamespace | undefined {
    for (const resolver of this.namespaceResolvers) {
      const namespace = resolver(subject)
      if (namespace !== undefined) return namespace
    }
    return undefined
  }

  /**
   * Resolve which records a Session can use now.
   * @param session - Session whose original project directory scopes workspace records.
   * @returns the current owner's view, `sign-in-required` after a confirmed sign-out, or `account-loading`
   *   before the gateway has verified who is signed in.
   */
  async accessOf(session: Session): Promise<MemoryAccess> {
    return await this.accessSubject({ session, header: session.header })
  }

  /**
   * Resolve the view of a closed Session from its persisted header, without
   * waking it. Namespace resolvers see the same header facts a live access does.
   * @param header - persisted creation header of the addressed Session.
   * @returns the current owner's view, or the account state that blocks it.
   */
  async accessOfHeader(header: SessionHeader): Promise<MemoryAccess> {
    return await this.accessSubject({ header })
  }

  private async accessSubject(subject: MemoryNamespaceSubject): Promise<MemoryAccess> {
    const resolved = this.owner()
    if (resolved.kind !== 'available') return unavailableAccess(resolved)
    const { owner } = resolved
    const namespace = this.namespaceOf(subject)
    const path = subject.session === undefined
      ? await this.canonicalPath(subject.header.cwd)
      : await this.workspaceOf(subject.session)
    let view: MemoryView
    if (namespace !== undefined) {
      const base = {
        owner,
        ...(namespace.includeProfile ? {} : { profile: false }),
        ...(namespace.disabled ? { disabled: true } : {}),
        ...(namespace.pathScoped ? { pathScoped: true } : {}),
        ...(namespace.purpose === undefined ? {} : { purpose: namespace.purpose }),
      } satisfies MemoryView
      view = path === undefined
        ? base
        : { ...base, workspace: { id: brandString<ProjectIdType>(namespace.namespace), path } }
    } else {
      view = path === undefined ? { owner } : { owner, workspace: await this.workspaceFor(path) }
    }
    this.settleOnce(view)
    return { kind: 'available', view }
  }

  /** Canonical directory of one persisted header, or undefined when it is absent or unavailable. */
  private async canonicalPath(path: string | undefined): Promise<string | undefined> {
    if (path === undefined) return undefined
    return await realpath(path).then(value => value, () => undefined)
  }

  /**
   * Build the view a caller with no Session uses: the signed-in owner's profile
   * records, with no workspace. The phone's memory page reads through this when
   * the Session it follows has no project directory.
   * @returns the owner's profile-only access, `sign-in-required` after a confirmed sign-out, or `account-loading`
   *   before the gateway has verified who is signed in.
   */
  accessProfile(): MemoryAccess {
    const resolved = this.owner()
    return resolved.kind === 'available'
      ? { kind: 'available', view: { owner: resolved.owner } }
      : unavailableAccess(resolved)
  }

  /**
   * Resolve which records work in one project directory can use now.
   *
   * A run without a Session asks by directory instead of by Session. An
   * unavailable directory leaves the owner's profile records only, the same
   * fallback a Session without one gets.
   * @param path - project directory the work happens in.
   * @returns the current owner's view, `sign-in-required` after a confirmed sign-out, or `account-loading`
   *   before the gateway has verified who is signed in.
   */
  async accessFor(path: string): Promise<MemoryAccess> {
    const resolved = this.owner()
    if (resolved.kind !== 'available') return unavailableAccess(resolved)
    const canonical = await realpath(path).then(resolved => resolved, () => undefined)
    const view: MemoryView = canonical === undefined
      ? { owner: resolved.owner }
      : { owner: resolved.owner, workspace: await this.workspaceFor(canonical) }
    this.settleOnce(view)
    return { kind: 'available', view }
  }

  /**
   * Resolve one canonical directory to the workspace identity a view carries.
   * @param path - canonical project directory.
   * @returns the registry id, or the deterministic provisional id without a registry.
   */
  private async workspaceFor(path: string): Promise<MemoryWorkspace> {
    return await resolveMemoryWorkspace(this.ctx, path)
  }

  /**
   * Map records and episodes written before domain v2 to a project identity,
   * and records written before v3 to a version start. Idempotent: entries that
   * already carry both are skipped.
   * @param records - authoritative record table.
   * @param episodes - project-history table.
   * @returns how many entries were rewritten.
   */
  private async migrateProjectScopes(
    records: KvTable<MemoryIdType, MemoryRecord>,
    episodes: KvTable<EpisodeIdType, EpisodeRecord>,
  ): Promise<number> {
    let migrated = 0
    for (const [key, record] of records.entries()) {
      let scope: MemoryScope = record.scope
      if (record.scope.kind === 'workspace' && record.scope.workspaceId === undefined && record.scope.path !== undefined) {
        const workspace = await this.workspaceFor(record.scope.path)
        scope = { kind: 'workspace', workspaceId: workspace.id, path: workspace.path }
      }
      if (scope === record.scope && record.validFrom !== undefined) continue
      await records.put(key, { ...record, scope, validFrom: record.validFrom ?? record.createdAt })
      migrated += 1
    }
    for (const [key, record] of episodes.entries()) {
      if (record.scope.workspaceId !== undefined || record.scope.path === undefined) continue
      const workspace = await this.workspaceFor(record.scope.path)
      const scope: EpisodeScope = { kind: 'project', workspaceId: workspace.id, path: workspace.path }
      await episodes.put(key, { ...record, scope })
      migrated += 1
    }
    if (migrated > 0) this.ctx.logger.info(`experimental-memory: mapped ${migrated} stored scope(s) to project identities`)
    return migrated
  }

  /**
   * Close every extra current version of one identity, keeping the newest.
   * A crash between the two writes of a replacement can leave duplicates.
   * @param records - authoritative record table.
   * @returns how many versions were closed.
   */
  private async repairCurrentVersions(records: KvTable<MemoryIdType, MemoryRecord>): Promise<number> {
    const groups = new Map<string, MemoryRecord[]>()
    for (const [, record] of records.entries()) {
      /* v8 ignore next -- a superseded row in the table is skipped by the repair sweep. */
      if (!isCurrent(record)) continue
      const key = identityKey(record)
      const group = groups.get(key)
      if (group === undefined) groups.set(key, [record])
      else group.push(record)
    }
    let repaired = 0
    for (const versions of groups.values()) {
      if (versions.length < 2) continue
      versions.sort((left, right) => (right.validFrom ?? right.createdAt) - (left.validFrom ?? left.createdAt)
        || right.createdAt - left.createdAt || left.id.localeCompare(right.id))
      const newest = versions[0]
      /* v8 ignore next -- the group has at least two entries. */
      if (newest === undefined) continue
      for (const record of versions.slice(1)) {
        const closed: MemoryRecord = {
          ...record,
          /* v8 ignore next -- migration fills validFrom before the repair sweep. */
          validTo: newest.validFrom ?? newest.createdAt,
          supersededBy: newest.id,
          updatedAt: Date.now(),
        }
        await records.put(record.id, closed)
        repaired += 1
      }
    }
    if (repaired > 0) this.ctx.logger.info(`experimental-memory: closed ${repaired} duplicate current version(s)`)
    return repaired
  }

  /**
   * Re-resolve provisional identities once the workspace registry arrives, so
   * records written before it mounted join the registry's stable identity.
   */
  private async reconcileProjectIds(): Promise<void> {
    /* v8 ignore next -- the inject callback runs only after activation assigns both domains */
    if (this.domain === undefined || this.episodeDomain === undefined) return
    let changed = 0
    for (const [key, record] of this.domain.table('records').entries()) {
      if (record.scope.kind !== 'workspace' || record.scope.path === undefined) continue
      const current = scopeProjectId(record.scope)
      if (!String(current).startsWith(PROVISIONAL_PREFIX)) continue
      const workspace = await this.workspaceFor(record.scope.path)
      if (String(workspace.id) === String(current)) continue
      const scope: MemoryScope = { kind: 'workspace', workspaceId: workspace.id, path: workspace.path }
      await this.domain.table('records').put(key, { ...record, scope })
      changed += 1
    }
    for (const [key, record] of this.episodeDomain.table('records').entries()) {
      if (record.scope.path === undefined) continue
      const current = scopeProjectId(record.scope)
      if (!String(current).startsWith(PROVISIONAL_PREFIX)) continue
      const workspace = await this.workspaceFor(record.scope.path)
      if (String(workspace.id) === String(current)) continue
      const scope: EpisodeScope = { kind: 'project', workspaceId: workspace.id, path: workspace.path }
      await this.episodeDomain.table('records').put(key, { ...record, scope })
      changed += 1
    }
    if (changed > 0) {
      this.ctx.logger.info(`experimental-memory: re-mapped ${changed} scope(s) to registry identities`)
      /* v8 ignore start -- a rebuild failure is contained by the in-memory fallback */
      if (this.index !== undefined) {
        try {
          this.index.rebuild(this.currentRecords(), this.allEpisodes())
          this.scheduleEmbedding(0)
        } catch (error: unknown) {
          this.disableIndex(error)
        }
      }
      /* v8 ignore stop */
    }
  }

  /** The view's record with this id. */
  private visible(view: MemoryView, id: MemoryIdType): MemoryRecord | undefined {
    const record = this.records.get(id)
    return record !== undefined && visibleIn(view, record) ? record : undefined
  }

  /**
   * Resolve a caller scope to a form that carries a project identity. A
   * path-only scope resolves through the workspace registry or the
   * deterministic provisional id.
   * @param scope - caller scope.
   * @returns the scope with a resolved workspace identity.
   * @throws {@link MemoryError} `invalid-scope` when the scope names neither an identity nor a path.
   */
  private async scopeWithIdentity(scope: MemoryScope): Promise<MemoryScope> {
    if (scope.kind === 'profile' || scope.workspaceId !== undefined) return scope
    if (scope.path === undefined) {
      throw new MemoryError('a workspace scope needs a project identity or a canonical path', 'invalid-scope')
    }
    const workspace = await this.workspaceFor(scope.path)
    return { kind: 'workspace', workspaceId: workspace.id, path: workspace.path }
  }

  /**
   * Resolve an episode scope to one with a project identity and the canonical
   * path its pruning, duplicate, and promotion queries need.
   * @param scope - caller episode scope.
   * @returns the scope with an identity and a definite path.
   * @throws {@link MemoryError} `invalid-scope` when neither the path nor a registry record supplies one.
   */
  private async episodeScopeWithIdentity(scope: EpisodeScope): Promise<ResolvedEpisodeScope> {
    if (scope.workspaceId !== undefined) {
      if (scope.path === undefined) {
        throw new MemoryError('a project episode needs its canonical path', 'invalid-scope')
      }
      return { kind: 'project', workspaceId: scope.workspaceId, path: scope.path }
    }
    if (scope.path === undefined) {
      throw new MemoryError('a project episode needs a project identity or a canonical path', 'invalid-scope')
    }
    const workspace = await this.workspaceFor(scope.path)
    return { kind: 'project', workspaceId: workspace.id, path: workspace.path }
  }

  /**
   * Store one record version, closing the current version of the same owner,
   * scope, entity, and key.
   * Entity, key, and value are normalized before the identity lookup.
   * @param request - owner, scope, statement, lifecycle state, and the write that justified it.
   * @returns the newly stored version; the superseded version keeps its id and gains `validTo` and `supersededBy`.
   * @throws {@link MemoryError} `invalid-identifier`, `empty-value`, `value-too-large`, `workspace-full`, `profile-full`, or `write-busy`.
   */
  async remember(request: RememberRequest): Promise<MemoryRecord> {
    return this.serializeWrite(async () => {
      const path = this.writeLockPath()
      if (path === undefined) return this.rememberNow(request)
      const limits = this.limits
      try {
        return await withWriteLock(
          path,
          { timeoutMs: limits.writeLockTimeoutMs, staleMs: limits.writeLockStaleMs },
          async () => {
            // Another Host process may have written this identity since this
            // process opened the domain; the lock makes the re-read safe.
            await this.domain?.reload()
            return this.rememberNow(request)
          },
        )
      } catch (error: unknown) {
        if (error instanceof WriteLockTimeoutError) throw new MemoryError(error.message, 'write-busy')
        throw error
      }
    })
  }

  /** Absolute lock file excluding another Host process from this home's writes. */
  private writeLockPath(): string | undefined {
    const homePath = this.ctx.get('tomatoHomePath')
    return homePath === undefined ? undefined : homePath('memory', 'write.lock')
  }

  /**
   * Re-read the stored domains when another Host process may have written
   * since the last check. A backend that reports a change token makes this a
   * few `stat` calls per interval; one without a token is never re-read.
   * @returns resolution after this process's mirror matches the medium.
   */
  async refresh(): Promise<void> {
    const domain = this.domain
    /* v8 ignore next -- reads reach the service only after activation opened the domains */
    if (domain === undefined) return
    const interval = this.limits.refreshIntervalMs
    if (interval === 0) return
    const now = Date.now()
    if (now - this.lastRefreshAt < interval) return
    this.lastRefreshAt = now
    const stamps = await Promise.all([domain.changeStamp(), this.episodeDomain?.changeStamp()])
    const previous = this.changeStamps
    this.changeStamps = stamps
    if (stamps.every(stamp => stamp === undefined)) return
    if (previous !== undefined && stamps.every((stamp, index) => stamp === undefined || stamp === previous[index])) return
    await Promise.all([domain.reload(), this.episodeDomain?.reload()])
  }

  /**
   * Run one operation at the head of this service's write chain. A failed
   * operation rejects its own caller and leaves the chain running.
   * @param operation - the write sequence to run exclusively.
   * @returns the operation's result.
   */
  private serializeWrite<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.writeChain.then(operation, operation)
    this.writeChain = run.then(() => undefined, () => undefined)
    return run
  }

  /**
   * Write one memory after this process has seen every earlier write of the
   * same identity, so two Sessions cannot both store a current version.
   */
  private async rememberNow(request: RememberRequest): Promise<MemoryRecord> {
    const entity = normalizeIdentifier(request.entity)
    const key = normalizeIdentifier(request.key)
    if (!isMemoryIdentifier(entity) || !isMemoryIdentifier(key)) {
      throw new MemoryError(
        `entity and key must be lower-kebab-case identifiers of at most 64 characters, got "${request.entity}" and "${request.key}"`,
        'invalid-identifier',
      )
    }
    const value = normalizeStatement(request.value)
    if (value === '') throw new MemoryError('a memory value must not be empty', 'empty-value')
    const valueBytes = Buffer.byteLength(value, 'utf8')
    if (valueBytes > this.limits.maxValueBytes) {
      throw new MemoryError(
        `a memory value is limited to ${this.limits.maxValueBytes} UTF-8 bytes; this one is ${valueBytes} bytes. `
        + 'Shorten it, or split the statement into several memories with distinct keys.',
        'value-too-large',
      )
    }
    const scope = await this.scopeWithIdentity(request.scope)
    const now = Date.now()
    // A candidate nobody confirmed inside its grace window is stale evidence, not a
    // slot worth keeping; pruning it here frees room for the write that follows.
    await this.pruneLowValueCandidates(request.owner, scope, now, entity, key)
    const records = this.all().filter(record => record.owner === request.owner && sameScope(record.scope, scope) && isCurrent(record))
    const previous = records.find(record => record.entity === entity && record.key === key)
    // A person stating the same candidate again strengthens it instead of adding a second copy:
    // repetition is the strongest evidence that a pending statement is worth confirming.
    // Restating an active record's own statement as a candidate changes nothing:
    // the repetition already carried it past the activation rule.
    if (previous !== undefined && previous.status === 'active' && request.status === 'candidate'
      && normalizeStatement(previous.value) === value) return previous
    if (previous !== undefined && previous.status === 'candidate' && request.status === 'candidate'
      && normalizeStatement(previous.value) === value) {
      const bumped = await this.records.update(previous.id, current => ({
        ...current,
        evidence: (current.evidence ?? 1) + 1,
        updatedAt: Date.now(),
      }))
      this.indexRecord(bumped)
      // A second statement may have satisfied the activation rule.
      await this.settleNow(this.viewOfScope(request.owner, scope))
      return this.visible(this.viewOfScope(request.owner, scope), bumped.id) ?? bumped
    }
    if (previous === undefined) {
      if (scope.kind === 'profile') {
        const limit = this.limits.maxProfileRecords
        if (records.length >= limit && !(await this.evictLowestValueRecord(request.owner, scope, records, now))) {
          throw new MemoryError(`the profile already stores ${limit} memories; delete unused ones first`, 'profile-full')
        }
      } else {
        await this.makeWorkspaceRoom(request, scope, now)
      }
    }
    const effectiveFrom = request.validFrom ?? request.occurredAt ?? now
    const record: MemoryRecord = {
      id: MemoryId(`memory-${randomUUID()}`),
      owner: request.owner,
      scope,
      kind: request.kind,
      entity,
      key,
      value,
      status: request.status,
      pinned: request.status === 'active' && scope.kind === 'workspace' && request.pinned,
      validFrom: effectiveFrom,
      ...request.occurredAt === undefined ? {} : { occurredAt: request.occurredAt },
      createdAt: now,
      updatedAt: now,
      hits: 0,
      ...request.proposalFor === undefined ? {} : { proposalFor: request.proposalFor },
      source: request.source,
    }
    await this.records.put(record.id, record)
    this.indexRecord(record)
    if (previous !== undefined) {
      const closed: MemoryRecord = { ...previous, validTo: effectiveFrom, supersededBy: record.id, updatedAt: now }
      await this.records.put(closed.id, closed)
      this.unindexRecord(closed.id)
      this.storeEdge({ fromId: record.id, toId: closed.id, kind: 'supersedes', createdAt: now })
      await this.dropVector('fact', closed.id)
      await this.pruneVersions(request.owner, scope, entity, key, now)
    }
    await this.settleNow(this.viewOfScope(request.owner, scope))
    return this.visible(this.viewOfScope(request.owner, scope), record.id) ?? record
  }


  /** Storage key of one cached vector. */
  private vectorKey(target: VectorTarget, recordId: string): VectorIdType {
    return VectorId(`${target}:${recordId}`)
  }

  /** Read a current vector for one record, or `undefined` when it is absent or stale. */
  private cachedVector(target: VectorTarget, recordId: string, model: string, updatedAt: number): Float32Array | undefined {
    if (this.index !== undefined) {
      const indexed = this.index.getVector(indexTargetOf(target), recordId, model, updatedAt)
      if (indexed !== undefined) return indexed
    }
    const stored = this.vectors.get(this.vectorKey(target, recordId))
    if (stored === undefined || stored.model !== model || stored.contentUpdatedAt !== updatedAt) return undefined
    const vector = decodeVector(stored.vector, stored.dimensions)
    if (vector === undefined) {
      this.ctx.logger.warn(`experimental-memory: dropping a malformed cached vector for "${recordId}"`)
      void this.dropVector(target, recordId)
      return undefined
    }
    return vector
  }

  /** Store one vector and keep the cache under its cap. */
  private async putVector(
    target: VectorTarget,
    owner: MemoryOwner,
    recordId: string,
    contentUpdatedAt: number,
    model: string,
    vector: Float32Array,
  ): Promise<void> {
    if (this.limits.maxEmbeddingVectors === 0) return
    if (this.index !== undefined) {
      try {
        this.index.putVector(indexTargetOf(target), recordId, model, vector.length, vector, contentUpdatedAt)
        return
      } catch (error: unknown) {
        /* v8 ignore next -- a failed sidecar vector write is contained by the in-memory fallback. */
        this.disableIndex(error)
      }
    }
    const record: VectorRecord = {
      id: this.vectorKey(target, recordId),
      owner,
      target,
      recordId,
      model,
      dimensions: vector.length,
      contentUpdatedAt,
      vector: encodeVector(vector),
      updatedAt: Date.now(),
    }
    try {
      await this.vectors.put(record.id, record)
      await this.pruneVectors()
    } catch (error: unknown) {
      /* v8 ignore next -- a write failure leaves the vector uncached; search still has the fresh value */
      this.ctx.logger.warn(`experimental-memory: caching one embedding vector failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /** Drop the oldest cached vectors above the configured cap. */
  private async pruneVectors(): Promise<void> {
    const max = this.limits.maxEmbeddingVectors
    const stored = this.allVectors()
    if (stored.length <= max) return
    stored.sort((left, right) => left.updatedAt - right.updatedAt || left.id.localeCompare(right.id))
    for (const record of stored.slice(0, stored.length - max)) await this.vectors.delete(record.id)
  }

  /** Drop one cached vector; a failure leaves a stale entry that the next search replaces. */
  private async dropVector(target: VectorTarget, recordId: string): Promise<void> {
    try {
      this.index?.deleteVector(indexTargetOf(target), recordId)
    } catch (error: unknown) {
      /* v8 ignore next -- a failed sidecar delete leaves an entry the next rebuild removes */
      this.ctx.logger.warn(`experimental-memory: dropping a sidecar vector failed: ${String(error)}`)
    }
    try {
      await this.vectors.delete(this.vectorKey(target, recordId))
    } catch (error: unknown) {
      /* v8 ignore next -- a failed delete leaves a stale entry that the next search replaces */
      this.ctx.logger.warn(`experimental-memory: dropping a cached vector failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /**
   * Rank the view's active records against free text. A mounted embedding
   * provider blends vector similarity into the lexical score for the strongest
   * candidates; without one, or when the provider fails, ranking stays lexical.
   * Returned records are marked used ({@link markUsed}), which raises their value score.
   * @param request - view, query text, optional alternative wordings, kind filter, and cancellation.
   * @returns at most `maxRecallResults` records, best match first.
   */
  async recall(request: RecallRequest): Promise<readonly MemoryRecord[]> {
    const records = await this.rankRecall(request)
    if (request.recordUsage !== false) {
      await this.markUsed(request.view, records.map(record => record.id))
    }
    return records
  }

  /**
   * Rank the view's active records against free text without recording usage.
   * @param request - view, query text, optional alternative wordings, kind filter, and cancellation.
   * @returns at most `maxRecallResults` records, best match first.
   */
  private async rankRecall(request: RecallRequest): Promise<readonly MemoryRecord[]> {
    await this.refresh()
    const {
      records: candidates,
      ftsIds,
      vecIds,
      queryVector,
    } = await this.recallCandidates(request.view, request.text, request.alternatives, request.kind, request.asOf)
    const ranked = scoreMemories(candidates, request.text, request.alternatives)
    const limit = this.limits.maxRecallResults
    const lexical = (): MemoryRecord[] => ranked.slice(0, limit).map(entry => entry.record)
    const embeddings = this.ctx.get('embeddings')
    const { semanticWeight, semanticFloor, maxSemanticCandidates } = this.limits
    if (embeddings === undefined || !embeddings.enabled
      || semanticWeight === 0 || memoryTokens(request.text).length === 0) return lexical()
    // An empty lexical result still offers recency-ordered candidates, so a
    // paraphrase with no shared words can reach the semantic comparison. When
    // lexical hits exist, unmatched records fill the rest of the pool.
    const pool: { record: MemoryRecord; score: number }[] = ranked.slice(0, maxSemanticCandidates)
    if (pool.length < maxSemanticCandidates) {
      const seen = new Set(pool.map(entry => entry.record.id))
      for (const entry of scoreMemories(candidates, '')) {
        if (pool.length >= maxSemanticCandidates) break
        if (!seen.has(entry.record.id)) pool.push(entry)
      }
    }
    if (pool.length === 0) return lexical()
    const model = embeddings.model
    try {
      const cached = pool.map(entry => this.cachedVector('fact', entry.record.id, model, entry.record.updatedAt))
      const missing = cached.flatMap((vector, index) => vector === undefined ? [index] : [])
      let query = queryVector
      let computed: readonly Float32Array[] = []
      if (query === undefined || missing.length > 0) {
        const textsToEmbed = [
          ...query === undefined ? [request.text] : [],
          ...missing.map((index) => {
            const record = pool[index]?.record
            /* v8 ignore next 2 -- every missing index comes from the same pool */
            if (record === undefined) throw new Error('semantic candidate disappeared')
            return memoryEmbeddingText(record)
          }),
        ]
        const vectors = await embeddings.embed({
          texts: textsToEmbed,
          ...request.signal === undefined ? {} : { signal: request.signal },
        })
        if (vectors.length !== textsToEmbed.length) {
          throw new Error(`the embedding provider returned ${vectors.length} vectors for ${textsToEmbed.length} inputs`)
        }
        if (query === undefined) {
          query = vectors[0]
          computed = vectors.slice(1)
        } else {
          computed = vectors
        }
      }
      /* v8 ignore next -- length check above guarantees query is defined */
      if (query === undefined) throw new Error('the embedding provider returned no query vector')
      const recordVectors = [...cached]
      for (const [position, index] of missing.entries()) recordVectors[index] = computed[position]
      const scored = pool.map((entry, index) => {
        const recordVector = recordVectors[index]
        /* v8 ignore next -- every pool entry has a cached or freshly computed vector */
        if (recordVector === undefined) throw new Error('the embedding provider returned no vector for one record')
        const similarity = cosineSimilarity(query, recordVector)
        return { record: entry.record, lexical: entry.score, similarity }
      }).filter(entry => entry.lexical > 0 || entry.similarity >= semanticFloor)
      const lexicalOrder = ftsIds.length > 0
        ? ftsIds
        : [...scored].filter(entry => entry.lexical > 0)
          .sort((left, right) => right.lexical - left.lexical
            || right.record.updatedAt - left.record.updatedAt
            || left.record.id.localeCompare(right.record.id))
          .map(entry => entry.record.id)
      const semanticOrder = vecIds.length > 0
        ? vecIds
        : [...scored].filter(entry => entry.similarity >= semanticFloor)
          .sort((left, right) => right.similarity - left.similarity
            || right.record.updatedAt - left.record.updatedAt
            || left.record.id.localeCompare(right.record.id))
          .map(entry => entry.record.id)
      const rrf = reciprocalRankFusion([
        { ids: lexicalOrder, weight: 1 - semanticWeight },
        { ids: semanticOrder, weight: semanticWeight },
      ])
      const blended = scored.map((entry) => {
        // Combine RRF rank fusion with raw lexical/semantic signal and a mild usage tie-breaker.
        const rrfScore = rrf.get(entry.record.id) ?? 0
        const directScore = (1 - semanticWeight) * entry.lexical + semanticWeight * Math.max(0, entry.similarity)
        const usageBoost = Math.min(entry.record.hits, 10) * 0.0005
        return { ...entry, score: rrfScore * RRF_K + directScore + usageBoost }
      })
      blended.sort((left, right) => right.score - left.score
        || right.record.updatedAt - left.record.updatedAt
        || left.record.id.localeCompare(right.record.id))
      const persisted = missing.flatMap((index, position) => {
        const record = pool[index]?.record
        const vector = computed[position]
        /* v8 ignore next -- every missing pool entry has both a record and a fresh vector */
        return record === undefined || vector === undefined ? [] : [{ record, vector }]
      })
      await Promise.all(persisted.map(entry => this.putVector('fact', entry.record.owner, entry.record.id, entry.record.updatedAt, model, entry.vector)))
      return blended.slice(0, limit).map(entry => entry.record)
    } catch (error) {
      if (request.signal?.aborted === true) throw error
      this.ctx.logger.warn(`experimental-memory: semantic ranking unavailable: ${error instanceof Error ? error.message : String(error)}`)
      return lexical()
    }
  }

  /**
   * Link two visible memory records with a typed semantic edge (`supersedes`,
   * `contradicts`, `supports`, `depends_on`). Both endpoints must exist in the
   * view and differ; a missing or cross-view endpoint returns `undefined`.
   * @param view - owner and optional workspace that must see both records.
   * @param fromId - source record identity.
   * @param toId - target record identity.
   * @param kind - semantic relationship from `fromId` to `toId`.
   * @param note - optional short explanation.
   * @returns the stored edge, or `undefined` when either endpoint is outside the view or equal.
   */
  link(
    view: MemoryView,
    fromId: MemoryIdType,
    toId: MemoryIdType,
    kind: SemanticEdgeKind,
    note?: string,
  ): MemoryEdge | undefined {
    if (fromId === toId) return undefined
    const source = this.visible(view, fromId)
    const target = this.visible(view, toId)
    if (source === undefined || target === undefined) return undefined
    const trimmed = note === undefined ? undefined : normalizeStatement(note)
    const edge: MemoryEdge = {
      fromId,
      toId,
      kind,
      ...trimmed === undefined || trimmed === '' ? {} : { note: boundStatement(trimmed, 200) },
      createdAt: Date.now(),
    }
    this.storeEdge(edge)
    return edge
  }

  /**
   * Remove one typed semantic edge between two visible memory records.
   * @param view - owner and optional workspace that must see both records.
   * @param fromId - source record identity.
   * @param toId - target record identity.
   * @param kind - edge kind to remove; omitted removes every kind between the pair.
   * @returns whether at least one edge was removed.
   */
  unlink(view: MemoryView, fromId: MemoryIdType, toId: MemoryIdType, kind?: SemanticEdgeKind): boolean {
    if (this.visible(view, fromId) === undefined || this.visible(view, toId) === undefined) return false
    let removed = 0
    for (const [edgeKey, edge] of this.memoryEdges) {
      if (edge.fromId === fromId && edge.toId === toId && (kind === undefined || edge.kind === kind)) {
        this.memoryEdges.delete(edgeKey)
        removed += 1
      }
    }
    if (this.index !== undefined) {
      try {
        removed = Math.max(removed, this.index.deleteEdge(fromId, toId, kind))
      } catch (error: unknown) {
        /* v8 ignore next -- contained by disableIndex */
        this.disableIndex(error)
      }
    }
    return removed > 0
  }

  /**
   * Read every semantic edge incident on one visible record whose opposite
   * endpoint is also visible in the view.
   * @param view - owner and optional workspace that bound visibility.
   * @param id - record identity.
   * @returns incident edges, newest first; empty when the record is outside the view.
   */
  edges(view: MemoryView, id: MemoryIdType): readonly MemoryEdge[] {
    if (this.visible(view, id) === undefined) return []
    return this.incidentEdges(id).filter(edge =>
      this.visible(view, edge.fromId) !== undefined && this.visible(view, edge.toId) !== undefined)
  }

  /**
   * Walk the relations of one active record: explicit typed semantic edges
   * first (`supersedes`, `contradicts`, `supports`, `depends_on`), then
   * structural links (same subject, same Session, same attribute).
   * Every hop reads only the view, so nothing of another owner or workspace is
   * reached. A candidate, or a record outside the view, reaches nothing.
   * @param view - owner and optional workspace that bound the walk.
   * @param id - starting record.
   * @param depth - hops to follow, from 1 to {@link MAX_RELATION_DEPTH}; defaults to one.
   * @returns reached records in discovery order, at most `maxRecallResults`.
   * @throws TypeError when `depth` is not an integer in range.
   */
  related(view: MemoryView, id: MemoryIdType, depth: number = 1): readonly RelatedMemory[] {
    if (!Number.isSafeInteger(depth) || depth < 1 || depth > MAX_RELATION_DEPTH) {
      throw new TypeError(`experimental-memory: depth must be an integer from 1 to ${MAX_RELATION_DEPTH}`)
    }
    const seed = this.visible(view, id)
    if (seed?.status !== 'active') return []
    const active = this.all().filter(record => visibleIn(view, record) && isCurrent(record) && record.status === 'active')
    const activeById = new Map(active.map(record => [record.id, record]))
    const visited = new Set<MemoryIdType>([seed.id])
    const reached: RelatedMemory[] = []
    let frontier: readonly MemoryRecord[] = [seed]
    for (let hop = 1; hop <= depth && reached.length < this.limits.maxRecallResults; hop += 1) {
      const next: MemoryRecord[] = []
      for (const node of frontier) {
        // Explicit typed semantic edges take priority over structural matches.
        for (const edge of this.incidentEdges(node.id)) {
          if (reached.length >= this.limits.maxRecallResults) break
          const neighbourId = edge.fromId === node.id ? edge.toId : edge.fromId
          if (visited.has(neighbourId)) continue
          const neighbour = activeById.get(neighbourId)
          if (neighbour === undefined) continue
          visited.add(neighbour.id)
          reached.push({ record: neighbour, depth: hop, via: edge.kind })
          next.push(neighbour)
        }
        for (const via of MEMORY_RELATIONS) {
          const connects = RELATION_EDGES[via]
          for (const record of active.filter(other => !visited.has(other.id) && connects(node, other)).sort(newestFirst)) {
            if (reached.length >= this.limits.maxRecallResults) break
            visited.add(record.id)
            reached.push({ record, depth: hop, via })
            next.push(record)
          }
        }
      }
      frontier = next
    }
    return reached
  }

  /**
   * Structural neighbours of one record inside the view, which is the
   * relatedness term {@link recordValue} scores. Only active records are
   * reachable, exactly as in {@link related}, so a candidate counts zero.
   * @param view - owner and optional workspace that bound the count.
   * @param record - active record to count neighbours of.
   * @returns the neighbour count, capped at {@link RELATED_COUNT_CAP}.
   */
  private relatedCount(view: MemoryView, record: MemoryRecord): number {
    return Math.min(this.related(view, record.id, 1).length, RELATED_COUNT_CAP)
  }

  /**
   * Count the records one search returned as used, so the next value score
   * favors what this person actually reaches for. The count is durable: it
   * survives a restart and reaches every Host process sharing the home. At
   * most `maxRecallResults` records are written per call, and records the
   * view does not see are skipped.
   * @param view - owner and optional workspace the search ran in.
   * @param ids - identities of the returned records.
   */
  async markUsed(view: MemoryView, ids: readonly MemoryIdType[]): Promise<void> {
    if (ids.length === 0) return
    await this.serializeWrite(async () => {
      const now = Date.now()
      for (const id of ids.slice(0, this.limits.maxRecallResults)) {
        const record = this.visible(view, id)
        if (record === undefined || !isCurrent(record)) continue
        const used = await this.records.update(id, current => ({ ...current, hits: current.hits + 1, lastUsedAt: now }))
        this.indexRecord(used)
      }
    })
  }

  /**
   * Score one record of the view against this run's usage signals.
   * @param view - owner and optional workspace the record is scored in.
   * @param record - the stored version.
   * @param now - computation time, shared with every record of one ranking.
   * @returns the record's value from 0 to 100.
   */
  private scoreRecord(view: MemoryView, record: MemoryRecord, now: number): number {
    return recordValue({
      record,
      relatedCount: record.status === 'active' ? this.relatedCount(view, record) : 0,
      now,
    })
  }

  /** Score one episode; episodes keep no usage, so only their stored fields count. */
  private scoreEpisode(episode: EpisodeRecord, now: number): number {
    return episodeValue({ episode, hits: 0, lastUsedAt: 0, now })
  }

  /** The view one owner and scope resolve to, for scoring a write's own neighbours. */
  private viewOfScope(owner: MemoryOwner, scope: MemoryScope): MemoryView {
    if (scope.kind === 'profile') return { owner }
    return { owner, workspace: { id: scopeProjectId(scope), path: scope.path ?? '' } }
  }

  /**
   * Rank the view's candidates by descending value, newest first on a tie, so a
   * card can offer the most valuable pending statement first.
   * @param view - owner and optional workspace.
   * @param limit - most records to return; a non-positive or non-integer value returns none.
   * @returns at most `limit` candidates, best first.
   */
  rankCandidates(view: MemoryView, limit: number): readonly MemoryRecord[] {
    if (!Number.isSafeInteger(limit) || limit <= 0) return []
    const now = Date.now()
    return this.all()
      .filter(record => visibleIn(view, record) && isCurrent(record) && record.status === 'candidate')
      .map(record => ({ record, value: this.scoreRecord(view, record, now) }))
      .sort((left, right) => right.value - left.value
        || right.record.updatedAt - left.record.updatedAt
        || left.record.id.localeCompare(right.record.id))
      .slice(0, limit)
      .map(entry => entry.record)
  }

  /**
   * Read the value of one record the view sees. The overload also overrides
   * `Object.prototype.valueOf` with no arguments, so a caller that coerces the
   * service to a string still gets `toString` instead of this score lookup.
   * @param view - owner and optional workspace.
   * @param id - current record version.
   * @returns the score from 0 to 100, or `undefined` when the view sees no current record with that id.
   */
  override valueOf(view: MemoryView, id: MemoryIdType): number | undefined
  /**
   * Implicit conversion of the service itself.
   * @returns this service, leaving `toString` in charge of the coercion.
   */
  override valueOf(): this
  override valueOf(view?: MemoryView, id?: MemoryIdType): number | undefined | this {
    if (view === undefined || id === undefined) return this
    const record = this.visible(view, id)
    if (record === undefined || !isCurrent(record)) return undefined
    return this.scoreRecord(view, record, Date.now())
  }

  /**
   * Read the value of one episode the view sees.
   * @param view - owner and optional project.
   * @param id - stored episode.
   * @returns the score from 0 to 100, or `undefined` when the episode is outside the view.
   */
  episodeValueOf(view: MemoryView, id: EpisodeIdType): number | undefined {
    const episode = this.episode(view, id)
    if (episode === undefined) return undefined
    return this.scoreEpisode(episode, Date.now())
  }

  /**
   * Find active records of the same owner, scope, and kind whose value states
   * nearly the same thing as a pending write: the two values share at least
   * {@link DUPLICATE_COVERAGE} of the larger value's word set, and each holds
   * at least {@link MIN_DUPLICATE_TOKENS}. The record the write would replace
   * by `(entity, key)` is not a match. Detection is lexical and conservative;
   * it never rejects or changes a write.
   * @param query - owner, scope, kind, identifiers, and value of the pending write.
   * @returns matching records, best match first, at most `maxRecallResults`.
   */
  duplicates(query: DuplicateQuery): readonly DuplicateMatch[] {
    const candidate = new Set(memoryTokens(query.value))
    if (candidate.size < MIN_DUPLICATE_TOKENS) return []
    const matches: DuplicateMatch[] = []
    for (const record of this.all()) {
      if (record.owner !== query.owner || !sameScope(record.scope, query.scope)) continue
      if (!isCurrent(record) || record.status !== 'active' || record.kind !== query.kind) continue
      if (record.entity === query.entity && record.key === query.key) continue
      const tokens = new Set(memoryTokens(record.value))
      if (tokens.size < MIN_DUPLICATE_TOKENS) continue
      const coverage = tokenContainment(candidate, tokens)
      if (coverage < DUPLICATE_COVERAGE) continue
      matches.push({ record, coverage })
    }
    return matches
      .sort((left, right) => right.coverage - left.coverage || newestFirst(left.record, right.record))
      .slice(0, this.limits.maxRecallResults)
  }

  /**
   * Count what the view stores and how much of its capacity that is.
   * @param view - owner and optional workspace.
   * @returns stored counts, both scope limits, and the oldest active update.
   */
  stats(view: MemoryView): MemoryStats {
    const records = this.all().filter(record => visibleIn(view, record))
    const current = records.filter(isCurrent)
    const active = current.filter(record => record.status === 'active')
    const workspace = current.filter(record => record.scope.kind === 'workspace')
    const embeddings = this.ctx.get('embeddings')
    const usage = embeddings?.usage
    return {
      total: current.length,
      active: active.length,
      candidates: current.length - active.length,
      pinned: current.filter(record => record.pinned).length,
      versions: records.length,
      profile: {
        stored: current.length - workspace.length,
        limit: this.limits.maxProfileRecords,
      },
      workspace: view.workspace === undefined
        ? null
        : { stored: workspace.length, limit: this.limits.maxRecordsPerWorkspace },
      oldestActiveUpdate: active.length === 0 ? null : Math.min(...active.map(record => record.updatedAt)),
      vectors: this.index?.vectorCount() ?? this.allVectors().length,
      outboxPending: this.index?.outboxCount() ?? 0,
      embeddings: embeddings === undefined
        ? null
        : {
          enabled: embeddings.enabled,
          model: embeddings.model,
          dimensions: embeddings.dimensions,
          ...embeddings.baseUrl === undefined ? {} : { baseUrl: embeddings.baseUrl },
          failures: usage?.failures ?? 0,
          ...usage?.lastError === undefined ? {} : { lastError: usage.lastError },
          ...usage?.retryInMs === undefined ? {} : { retryInMs: usage.retryInMs },
        },
    }
  }

  /**
   * Every stored version of one record identity, newest first.
   * @param view - view that must see the record.
   * @param id - any version id of the identity.
   * @returns the versions including the given one, or an empty list when the view sees no such record.
   */
  versions(view: MemoryView, id: MemoryIdType): readonly MemoryRecord[] {
    const target = this.visible(view, id)
    if (target === undefined) return []
    return this.all()
      .filter(record => record.owner === target.owner && sameScope(record.scope, target.scope)
        && record.entity === target.entity && record.key === target.key)
      .sort((left, right) => right.createdAt - left.createdAt || left.id.localeCompare(right.id))
  }

  /**
   * Delete one record durably.
   * @param view - view that must see the record.
   * @param id - record to delete.
   * @returns whether the view saw the record.
   */
  async forget(view: MemoryView, id: MemoryIdType): Promise<boolean> {
    const target = this.visible(view, id)
    if (target === undefined) return false
    const versions = this.all().filter(record => record.owner === target.owner && sameScope(record.scope, target.scope)
      && record.entity === target.entity && record.key === target.key)
    for (const record of versions) await this.removeRecord(record)
    return true
  }

  /**
   * Change whether an active workspace record is pinned.
   * @param view - view that must see the record.
   * @param id - record to change.
   * @param pinned - new pin state.
   * @returns the updated record, or `undefined` when the view sees no active workspace record with that id.
   */
  async setPinned(view: MemoryView, id: MemoryIdType, pinned: boolean): Promise<MemoryRecord | undefined> {
    const record = this.visible(view, id)
    if (record === undefined || !isCurrent(record) || record.status !== 'active' || record.scope.kind !== 'workspace') return undefined
    if (record.pinned === pinned) return record
    const updated = await this.records.update(id, current => ({ ...current, pinned, updatedAt: Date.now() }))
    this.indexRecord(updated)
    return updated
  }

  /**
   * Activate a candidate. A candidate that names a `proposalFor` record
   * replaces that record's statement instead of adding one: the proposal's
   * value becomes the new version of the target's identity, and the proposal
   * is closed so the change stays traceable to the person who accepted it.
   * @param view - view that must see the record.
   * @param id - candidate to confirm.
   * @returns the active record, or `undefined` when the view sees no candidate with that id.
   */
  async confirm(view: MemoryView, id: MemoryIdType): Promise<MemoryRecord | undefined> {
    const record = this.visible(view, id)
    if (record === undefined || !isCurrent(record) || record.status !== 'candidate') return undefined
    if (record.proposalFor !== undefined) return await this.acceptProposal(view, record, record.proposalFor)
    const updated = await this.records.update(id, current => activate(current, Date.now()))
    this.indexRecord(updated)
    return updated
  }

  /**
   * Write an accepted proposal as the new version of the record it replaced.
   * A proposal whose target is gone activates on its own identity instead, so
   * accepting one never loses the statement.
   * @param view - view that must see both records.
   * @param proposal - candidate carrying the proposed statement.
   * @param targetId - record whose confirmation would replace the statement.
   * @returns the record that now carries the proposal's statement.
   */
  private async acceptProposal(view: MemoryView, proposal: MemoryRecord, targetId: MemoryIdType): Promise<MemoryRecord> {
    const target = this.visible(view, targetId)
    if (target === undefined || !isCurrent(target)) {
      const activated = await this.records.update(proposal.id, current => activate(current, Date.now()))
      this.indexRecord(activated)
      return activated
    }
    const replacement = await this.remember({
      owner: proposal.owner,
      scope: target.scope,
      kind: target.kind,
      entity: target.entity,
      key: target.key,
      value: proposal.value,
      status: 'active',
      pinned: target.pinned,
      source: {
        sessionId: proposal.source.sessionId,
        ...proposal.source.userMessageSeq === undefined ? {} : { userMessageSeq: proposal.source.userMessageSeq },
      },
    })
    const closed = await this.records.update(proposal.id, current => ({
      ...current, validTo: Date.now(), supersededBy: replacement.id, updatedAt: Date.now(),
    }))
    this.unindexRecord(closed.id)
    return replacement
  }

  /**
   * Silence one candidate for its current evidence. It becomes visible again
   * only after another write states it, which is how a repeated statement still
   * reaches a person.
   * @param view - view that must see the record.
   * @param id - candidate to dismiss.
   * @returns the updated record, or `undefined` when the view sees no candidate with that id.
   */
  async dismiss(view: MemoryView, id: MemoryIdType): Promise<MemoryRecord | undefined> {
    const record = this.visible(view, id)
    if (record === undefined || !isCurrent(record) || record.status !== 'candidate') return undefined
    const updated = await this.records.update(id, current => ({
      ...current,
      dismissedAt: Date.now(),
      dismissedEvidence: current.evidence ?? 1,
      updatedAt: Date.now(),
    }))
    return updated
  }

  /**
   * Enumerate every record a view sees, for human management.
   * @param view - owner and optional workspace.
   * @returns profile and workspace records, newest first.
   */
  list(view: MemoryView): readonly MemoryRecord[] {
    return this.all().filter(record => visibleIn(view, record) && isCurrent(record)).sort(newestFirst)
  }

  /**
   * Store one compressed episode. A repeated fingerprint of the same owner and
   * project updates the earlier record's timestamp instead of appending.
   * Every text field is normalized before the size check and the fingerprint
   * lookup, and bounded to {@link EPISODE_BOUNDS}, so a stored episode always
   * satisfies {@link episodeRecordSchema}.
   * @param request - owner, project, episode fields, fingerprint, and source.
   * @returns the stored episode.
   * @throws {@link MemoryError} `invalid-identifier`, `empty-value`, or `episode-too-large`.
   */
  async rememberEpisode(request: RememberEpisodeRequest): Promise<EpisodeRecord> {
    const type = normalizeIdentifier(request.type)
    if (!EPISODE_TYPE.test(type) || type.length > MAX_EPISODE_TYPE_LENGTH) {
      throw new MemoryError(`an episode type must be one lower-kebab-case word of at most ${MAX_EPISODE_TYPE_LENGTH} characters, got "${request.type}"`, 'invalid-identifier')
    }
    const title = boundStatement(normalizeStatement(request.title), EPISODE_BOUNDS.title)
    if (title === '') throw new MemoryError('an episode title must not be empty', 'empty-value')
    const subtitle = request.subtitle === undefined ? '' : boundStatement(normalizeStatement(request.subtitle), EPISODE_BOUNDS.subtitle)
    const narrative = boundStatement(normalizeStatement(request.narrative), EPISODE_BOUNDS.narrative)
    const scope = await this.episodeScopeWithIdentity(request.scope)
    const projectId = scope.workspaceId
    const facts = this.uncoveredFacts(
      request.owner,
      { id: projectId, path: scope.path },
      fieldList(request.facts, EPISODE_BOUNDS.fact, EPISODE_BOUNDS.facts),
    )
    const concepts = fieldList(request.concepts, EPISODE_BOUNDS.concept, EPISODE_BOUNDS.concepts)
    const filesRead = fieldList(request.filesRead, EPISODE_BOUNDS.file, EPISODE_BOUNDS.files)
    const filesModified = fieldList(request.filesModified, EPISODE_BOUNDS.file, EPISODE_BOUNDS.files)
    const tool = request.tool === undefined ? undefined : boundStatement(normalizeStatement(request.tool), EPISODE_BOUNDS.tool)
    const characters = [title, subtitle, narrative,
      ...facts, ...concepts, ...filesRead, ...filesModified]
      .join('').length
    if (characters > this.limits.maxEpisodeChars) {
      throw new MemoryError(`an episode is limited to ${this.limits.maxEpisodeChars} characters across its text fields`, 'episode-too-large')
    }
    const current = this.allEpisodes().filter(record => record.owner === request.owner && scopeProjectId(record.scope) === projectId)
    const now = Date.now()
    await this.pruneEpisodes(request.owner, projectId, now)
    const repeated = current.find(record => record.fingerprint === request.fingerprint)
    if (repeated !== undefined) {
      await this.dropVector('episode', repeated.id)
      const updated = await this.episodes.update(repeated.id, record => ({ ...record, updatedAt: now }))
      this.indexEpisode(updated)
      return updated
    }
    // A full project makes room by dropping its lowest-value card: the derived,
    // cheap layer loses to a summary that carries what the project learned.
    const stored = this.allEpisodes().filter(record => record.owner === request.owner && scopeProjectId(record.scope) === projectId)
    if (stored.length >= this.limits.maxEpisodesPerWorkspace) {
      const evicted = await this.evictLowestValueEpisode(stored, request.kind)
      if (!evicted) {
        throw new MemoryError(`this project already stores ${this.limits.maxEpisodesPerWorkspace} episodes; delete unused ones first`, 'episodes-full')
      }
    }
    const record: EpisodeRecord = {
      id: EpisodeId(`episode-${randomUUID()}`),
      owner: request.owner,
      scope,
      kind: request.kind,
      type,
      title,
      ...subtitle === '' ? {} : { subtitle },
      narrative,
      facts,
      concepts,
      filesRead,
      filesModified,
      ...tool === undefined ? {} : { tool },
      fingerprint: request.fingerprint,
      source: request.source,
      createdAt: now,
      updatedAt: now,
    }
    await this.episodes.put(record.id, record)
    this.indexEpisode(record)
    return record
  }

  /**
   * Promote repeated observation facts into candidate records. Two episodes
   * from different Sessions whose first facts share
   * {@link DUPLICATE_COVERAGE} of their words form one group; the group's fact
   * becomes one workspace record unless an active record already states it,
   * and every member is marked with the record it promoted into. Failure
   * observations and facts that only report an exit code never promote.
   * @param view - owner and project; a view without a project promotes nothing.
   * @returns the records created or reused, with the episodes each covers.
   */
  async promote(view: MemoryView): Promise<readonly PromotionOutcome[]> {
    if (view.workspace === undefined) return []
    const episodes = this.visibleEpisodes(view)
      .filter(record => record.kind === 'observation' && record.promotedTo === undefined && promotableFact(record) !== undefined)
    const claimed = new Set<string>()
    const outcomes: PromotionOutcome[] = []
    for (const episode of episodes) {
      if (claimed.has(episode.id)) continue
      const fact = promotableFact(episode)
      /* v8 ignore next -- the filter above keeps only episodes with a promotable fact */
      if (fact === undefined) continue
      const tokens = new Set(memoryTokens(fact))
      if (tokens.size < MIN_DUPLICATE_TOKENS) continue
      const group = episodes.filter((other) => {
        if (other.id === episode.id || other.source.sessionId === episode.source.sessionId) return false
        const otherFact = promotableFact(other)
        /* v8 ignore next -- the episode filter above keeps every grouped episode promotable */
        if (otherFact === undefined) return false
        const otherTokens = new Set(memoryTokens(otherFact))
        return otherTokens.size >= MIN_DUPLICATE_TOKENS && tokenContainment(tokens, otherTokens) >= DUPLICATE_COVERAGE
      })
      if (group.length === 0) continue
      const members = [episode, ...group]
      for (const member of members) claimed.add(member.id)
      const key = promotionKey(fact, episode)
      const scope = { kind: 'workspace', workspaceId: view.workspace.id, path: view.workspace.path } as const
      const entity = 'project'
      const kind = 'fact'
      const status = 'candidate'
      const value = fact
      const existing = this.all().find(record => record.owner === view.owner && sameScope(record.scope, scope)
        && isCurrent(record) && record.entity === entity && record.key === key)
      const duplicate = existing ?? this.duplicates({
        owner: view.owner, scope, kind, entity, key, value,
      })[0]?.record
      const recordId = duplicate === undefined
        ? (await this.remember({
          owner: view.owner,
          scope,
          kind,
          entity,
          key,
          value,
          status,
          pinned: false,
          source: { sessionId: episode.source.sessionId, episodeId: episode.id },
        })).id
        : duplicate.id
      for (const member of members) {
        await this.episodes.update(member.id, record => ({ ...record, promotedTo: recordId }))
      }
      outcomes.push({ recordId, episodeIds: members.map(member => member.id), entity, key, value })
    }
    await this.settle(view)
    return outcomes
  }

  /**
   * Mark episodes as consolidated into one record so later consolidation
   * passes skip them. Only episodes the view owns and that belong to its
   * project are marked; unknown or foreign ids are skipped, and an episode
   * already marked with the same record is left untouched.
   * @param view - owner and project whose episodes may be marked.
   * @param episodeIds - episode identities the caller consolidated.
   * @param recordId - record the episodes consolidated into.
   * @returns how many episodes this call newly marked.
   */
  async markEpisodesPromoted(view: MemoryView, episodeIds: readonly string[], recordId: MemoryIdType): Promise<number> {
    const workspace = view.workspace
    if (workspace === undefined) return 0
    let marked = 0
    for (const id of episodeIds) {
      const episode = this.episodes.get(EpisodeId(id))
      if (episode === undefined) continue
      if (episode.owner !== view.owner || scopeProjectId(episode.scope) !== workspace.id) continue
      if (episode.promotedTo === recordId) continue
      await this.episodes.update(episode.id, record => ({ ...record, promotedTo: recordId }))
      marked += 1
    }
    return marked
  }

  /**
   * Free one episode slot by dropping the lowest-value episode, so the project
   * keeps what a later Session would actually use. Observations go before
   * summaries: a card is the derived layer, while a summary carries what the
   * project learned. An observation write itself must not evict an observation,
   * so a card-in flow keeps its own bound instead of churning.
   * @param stored - current episodes of that project.
   * @param incoming - kind of the episode asking for a slot.
   * @returns whether a slot was freed.
   */
  private async evictLowestValueEpisode(
    stored: readonly EpisodeRecord[],
    incoming: EpisodeRecord['kind'],
  ): Promise<boolean> {
    if (incoming !== 'summary') return false
    const now = Date.now()
    const ranked = stored
      .map((record, index) => ({ record, index, value: this.scoreEpisode(record, now) }))
      .sort((left, right) => left.value - right.value
        || left.record.createdAt - right.record.createdAt
        || left.index - right.index)
    const victim = ranked.find(entry => entry.record.kind === 'observation') ?? ranked[0]
    /* v8 ignore next -- a full project stores at least one episode */
    if (victim === undefined) return false
    if (!(await this.archive('episode', victim.record))) return false
    await this.episodes.delete(victim.record.id)
    this.unindexEpisode(victim.record.id)
    await this.dropVector('episode', victim.record.id)
    return true
  }

  /**
   * Drop the candidates of one owner and scope whose value fell below
   * `candidateMinValue` and whose grace window has passed. A record a person
   * pinned is never pruned, and an archived object that cannot be written keeps
   * its slot for a later retry.
   * @param owner - record owner.
   * @param scope - profile or workspace the write targets.
   * @param now - current epoch milliseconds.
   * @param entity - normalized subject of the pending write, whose own identity is kept.
   * @param key - normalized attribute of the pending write, whose own identity is kept.
   */
  private async pruneLowValueCandidates(
    owner: MemoryOwner,
    scope: MemoryScope,
    now: number,
    entity: string,
    key: string,
  ): Promise<void> {
    const grace = this.limits.candidateGraceHours * 3_600_000
    const floor = this.limits.candidateMinValue
    const view = this.viewOfScope(owner, scope)
    for (const record of this.all()) {
      if (record.owner !== owner || !sameScope(record.scope, scope) || !isCurrent(record)) continue
      if (record.entity === entity && record.key === key) continue
      if (record.status !== 'candidate' || record.pinned) continue
      if (now - record.updatedAt < grace) continue
      if (this.scoreRecord(view, record, now) >= floor) continue
      if (!(await this.archive('record', record))) continue
      await this.removeRecord(record)
    }
  }

  /**
   * Free one record slot by dropping the lowest-value record of one owner and
   * scope: an unpinned candidate first, then an unpinned active record whose
   * value is below {@link MIN_ACTIVE_EVICTION_VALUE}. A pinned record is never a
   * victim, and a record whose archive write fails keeps its slot.
   * @param owner - record owner.
   * @param scope - profile or workspace that is full.
   * @param stored - current records of that owner and scope.
   * @param now - current epoch milliseconds.
   * @returns whether a slot was freed.
   */
  private async evictLowestValueRecord(
    owner: MemoryOwner,
    scope: MemoryScope,
    stored: readonly MemoryRecord[],
    now: number,
  ): Promise<boolean> {
    const view = this.viewOfScope(owner, scope)
    const ranked = stored
      .map((record, index) => ({ record, index, value: this.scoreRecord(view, record, now) }))
      .sort((left, right) => left.value - right.value
        || left.record.updatedAt - right.record.updatedAt
        || left.index - right.index)
    const victim = ranked.find(entry => !entry.record.pinned && entry.record.status === 'candidate')
      ?? ranked.find(entry => !entry.record.pinned && entry.record.status === 'active'
        && entry.value < MIN_ACTIVE_EVICTION_VALUE)
    if (victim === undefined) return false
    if (!(await this.archive('record', victim.record))) return false
    await this.removeRecord(victim.record)
    return true
  }

  /**
   * Delete every stored trace of one current record without a cold-archive
   * copy: the row, its search-index row, and its cached vector.
   * @param record - current record to delete.
   */
  private async removeRecord(record: MemoryRecord): Promise<void> {
    await this.records.delete(record.id)
    this.unindexRecord(record.id)
    await this.dropVector('fact', record.id)
  }

  /**
   * Demote one active record to a candidate, keeping its statement, evidence,
   * and usage so a person can confirm it again.
   * @param record - active record to demote.
   * @param now - current epoch milliseconds, which starts its candidate retention.
   * @returns the demoted record.
   */
  private async demoteRecord(record: MemoryRecord, now: number): Promise<MemoryRecord> {
    const demoted = await this.records.update(record.id, current => ({ ...current, status: 'candidate', demotedAt: now, updatedAt: now }))
    this.indexRecord(demoted)
    return demoted
  }

  /** Current records of one owner and scope, read fresh from storage. */
  private currentOf(owner: MemoryOwner, scope: MemoryScope): MemoryRecord[] {
    return this.all().filter(record => record.owner === owner && sameScope(record.scope, scope) && isCurrent(record))
  }

  /**
   * Free the slot an unpinned active record occupies by demoting the
   * lowest-value one to a candidate.
   * @param view - view that bounds the ranking.
   * @param stored - current records of one owner and scope.
   * @param now - current epoch milliseconds.
   * @returns whether an unpinned active record was demoted.
   */
  private async demoteLowestActive(view: MemoryView, stored: readonly MemoryRecord[], now: number): Promise<boolean> {
    const victim = stored
      .filter(record => record.status === 'active' && !record.pinned)
      .map((record, index) => ({ record, index, value: this.scoreRecord(view, record, now) }))
      .sort((left, right) => left.value - right.value
        || left.record.updatedAt - right.record.updatedAt
        || left.index - right.index)[0]
    if (victim === undefined) return false
    await this.demoteRecord(victim.record, now)
    return true
  }

  /**
   * Free the slot a candidate occupies by deleting the lowest-value one
   * without a cold-archive copy.
   * @param view - view that bounds the ranking.
   * @param stored - current records of one owner and scope.
   * @param now - current epoch milliseconds.
   * @returns whether a candidate was deleted.
   */
  private async deleteLowestCandidate(view: MemoryView, stored: readonly MemoryRecord[], now: number): Promise<boolean> {
    const victim = stored
      .filter(record => record.status === 'candidate')
      .map((record, index) => ({ record, index, value: this.scoreRecord(view, record, now) }))
      .sort((left, right) => left.value - right.value
        || left.record.updatedAt - right.record.updatedAt
        || left.index - right.index)[0]
    if (victim === undefined) return false
    await this.removeRecord(victim.record)
    return true
  }

  /**
   * Make room for one new record of a workspace: the total bound deletes the
   * lowest-value record, the active bound demotes the lowest-value unpinned
   * active record (deleting the lowest-value candidate once that bound is
   * full), and the candidate bound deletes the lowest-value candidate. A
   * pinned record is never a victim.
   * @param request - the pending write.
   * @param scope - workspace the write targets.
   * @param now - current epoch milliseconds.
   * @throws {@link MemoryError} `workspace-full` when nothing can make room.
   */
  private async makeWorkspaceRoom(request: RememberRequest, scope: MemoryScope, now: number): Promise<void> {
    const view = this.viewOfScope(request.owner, scope)
    const limits = this.limits
    if (this.currentOf(request.owner, scope).length >= limits.maxRecordsPerWorkspace) {
      if (!(await this.evictLowestValueRecord(request.owner, scope, this.currentOf(request.owner, scope), now))) {
        throw new MemoryError(`this workspace already stores ${limits.maxRecordsPerWorkspace} memories; delete unused ones first`, 'workspace-full')
      }
    }
    if (request.status === 'active') {
      const stored = this.currentOf(request.owner, scope)
      if (stored.filter(record => record.status === 'active').length < limits.maxActivePerWorkspace) return
      // Every active record is pinned, so the bound cannot make room.
      if (!(await this.demoteLowestActive(view, stored, now))) {
        throw new MemoryError(
          `this workspace already keeps ${String(limits.maxActivePerWorkspace)} active memories, all pinned`,
          'workspace-full',
        )
      }
    }
    // Candidates are never pinned, so a full candidate bound always has a victim.
    const candidates = this.currentOf(request.owner, scope).filter(record => record.status === 'candidate')
    if (candidates.length < limits.maxCandidatesPerWorkspace) return
    await this.deleteLowestCandidate(view, candidates, now)
  }

  /**
   * Apply the lifecycle rules of one view and report what changed: a candidate
   * stated at least twice becomes active unless a person dismissed it, an
   * unconfirmed candidate older than `candidateRetentionDays` is deleted, and
   * an unpinned active record neither used nor updated for `idleDemoteDays`
   * becomes a candidate again. Workspace
   * active records that exceed `maxActivePerWorkspace` are demoted, lowest
   * value first. The report goes to the debug log and never reaches a model.
   * @param view - owner and optional workspace to settle.
   * @returns how many records each rule changed.
   */
  async settle(view: MemoryView): Promise<SettleReport> {
    return this.serializeWrite(() => this.settleNow(view))
  }

  private async settleNow(view: MemoryView): Promise<SettleReport> {
    const now = Date.now()
    const report = { activated: 0, archived: 0, demoted: 0 }
    const current = this.all().filter(record => visibleIn(view, record) && isCurrent(record))
    for (const record of current) {
      // A person's dismissal or an idle demotion stands until they confirm the statement themselves.
      if (record.status !== 'candidate' || record.proposalFor !== undefined || record.dismissedAt !== undefined) continue
      if (record.demotedAt !== undefined) continue
      if ((record.evidence ?? 1) < 2) continue
      const activated = await this.records.update(record.id, live => activate(live, now))
      this.indexRecord(activated)
      report.activated += 1
    }
    const retentionMs = this.limits.candidateRetentionDays * 86_400_000
    for (const record of current) {
      const live = this.visible(view, record.id)
      if (live?.status !== 'candidate' || now - live.updatedAt <= retentionMs) continue
      await this.removeRecord(live)
      report.archived += 1
    }
    const idleMs = this.limits.idleDemoteDays * 86_400_000
    for (const record of current) {
      const live = this.visible(view, record.id)
      if (live?.status !== 'active' || live.pinned) continue
      if (now - Math.max(live.lastUsedAt ?? 0, live.updatedAt) <= idleMs) continue
      await this.demoteRecord(live, now)
      report.demoted += 1
    }
    if (view.workspace !== undefined) {
      const scope: MemoryScope = { kind: 'workspace', workspaceId: view.workspace.id, path: view.workspace.path }
      const overflow = this.currentOf(view.owner, scope).filter(record => record.status === 'active').length - this.limits.maxActivePerWorkspace
      for (let left = overflow; left > 0; left -= 1) {
        if (!(await this.demoteLowestActive(view, this.currentOf(view.owner, scope), now))) break
        report.demoted += 1
      }
    }
    if (report.activated + report.archived + report.demoted > 0) {
      this.ctx.logger.debug(`experimental-memory: settled ${String(report.activated)} activated, ${String(report.archived)} archived, ${String(report.demoted)} demoted`)
    }
    return report
  }

  /**
   * Settle one view the first time this process resolves it, so lifecycle
   * rules apply gradually as Sessions open instead of on a timer.
   * @param view - owner and optional workspace that was just resolved.
   */
  private settleOnce(view: MemoryView): void {
    const key = `${view.owner}|${view.workspace?.id ?? ''}`
    if (this.settledViews.has(key)) return
    this.settledViews.add(key)
    void this.settle(view).catch((error: unknown) => {
      /* v8 ignore next -- the fixture storage medium cannot refuse a write */
      this.ctx.logger.warn(`experimental-memory: settling a view failed: ${error instanceof Error ? error.message : String(error)}`)
    })
  }

  /** Every active record the view sees, in directory order. */
  private directoryRecords(view: MemoryView): MemoryRecord[] {
    return orderDirectory(
      this.all().filter(record => visibleIn(view, record) && isCurrent(record) && record.status === 'active'),
      record => this.relatedCount(view, record),
      Date.now(),
    )
  }

  /**
   * Directory rows of a view's active records: pinned first, then by value,
   * then newest. Rows are added while their lines fit `maxChars` UTF-8 bytes.
   * @param view - owner and optional workspace.
   * @param maxChars - most UTF-8 bytes of line text; a non-positive or non-finite budget lists nothing.
   * @returns the rows that fit.
   */
  directory(view: MemoryView, maxChars: number): DirectoryEntry[] {
    return directoryEntries(this.directoryRecords(view), maxChars)
  }

  /**
   * Markdown export of a view's active records: a `# Memory directory` title,
   * then a `## Profile` and a `## Workspace` section, each row carrying its
   * line, record id, and update date. Writing the text to a file is the
   * caller's job.
   * @param view - owner and optional workspace.
   * @returns the Markdown text.
   */
  exportDirectoryMarkdown(view: MemoryView): string {
    const ordered = this.directoryRecords(view)
    return renderDirectoryMarkdown([
      { title: 'Profile', records: ordered.filter(record => record.scope.kind === 'profile') },
      { title: 'Workspace', records: ordered.filter(record => record.scope.kind === 'workspace') },
    ])
  }


  /** Facts of one episode not already stated by an active record of the same project. */
  private uncoveredFacts(owner: MemoryOwner, workspace: MemoryWorkspace, facts: readonly string[]): string[] {
    const active = this.all().filter(record => record.owner === owner && isCurrent(record) && record.status === 'active'
      && record.scope.kind === 'workspace' && scopeProjectId(record.scope) === workspace.id)
    if (active.length === 0) return [...facts]
    return facts.filter((fact) => {
      const tokens = new Set(memoryTokens(fact))
      if (tokens.size < MIN_DUPLICATE_TOKENS) return true
      return !active.some((record) => {
        const stored = new Set(memoryTokens(record.value))
        return stored.size >= MIN_DUPLICATE_TOKENS && tokenContainment(tokens, stored) >= DUPLICATE_COVERAGE
      })
    })
  }

  /**
   * Delete monthly cold-archive files older than the configured retention.
   * @param root - archive directory.
   * @param now - month the just-written object belongs to.
   */
  private async pruneColdArchive(root: string, now: Date): Promise<void> {
    /* v8 ignore next -- the Loader schema fills the default. */
    const months = this.config.coldArchiveRetentionMonths ?? 6
    const cutoff = new Date(now.getFullYear(), now.getMonth() - (months - 1), 1)
    const cutoffKey = `${String(cutoff.getFullYear())}-${String(cutoff.getMonth() + 1).padStart(2, '0')}`
    try {
      for (const name of await readdir(root)) {
        const match = /^(\d{4})-(\d{2})\.jsonl$/u.exec(name)
        if (match === null) continue
        if (`${match[1]}-${match[2]}` < cutoffKey) await unlink(join(root, name))
      }
    } catch (error: unknown) {
      /* v8 ignore next -- an unreadable archive directory is a contained maintenance failure. */
      this.ctx.logger.warn(`experimental-memory: pruning the cold archive failed: ${String(error)}`)
    }
  }

  /**
   * Append one pruned object to the monthly cold archive when one is configured.
   * @param kind - object family.
   * @param record - the object about to leave the hot store.
   * @returns true when deletion may proceed; false keeps the hot object for a later retry.
   */
  private async archive(kind: 'episode' | 'record', record: EpisodeRecord | MemoryRecord): Promise<boolean> {
    const root = this.config.coldArchivePath
    if (root === undefined) return true
    const month = new Date(record.createdAt).toISOString().slice(0, 7)
    try {
      await mkdir(root, { recursive: true })
      await appendFile(join(root, `${month}.jsonl`), `${JSON.stringify({ kind, record })}\n`, 'utf8')
      await this.pruneColdArchive(root, new Date(record.createdAt))
      return true
    } catch (error: unknown) {
      this.ctx.logger.warn(`experimental-memory: cold archive write failed: ${String(error)}`)
      return false
    }
  }

  /** Delete episodes older than the retention window of one owner and project. */
  private async pruneEpisodes(owner: MemoryOwner, projectId: ProjectIdType, now: number): Promise<void> {
    const observationCutoff = now - this.limits.episodeRetentionDays * 86_400_000
    const summaryCutoff = now - this.limits.summaryRetentionDays * 86_400_000
    for (const record of this.allEpisodes()) {
      const cutoff = record.kind === 'summary' ? summaryCutoff : observationCutoff
      if (record.owner !== owner || scopeProjectId(record.scope) !== projectId || record.createdAt >= cutoff) continue
      if (!(await this.archive('episode', record))) continue
      await this.episodes.delete(record.id)
      this.unindexEpisode(record.id)
      await this.dropVector('episode', record.id)
    }
  }

  /**
   * Trim superseded versions of one identity by age and count. The current
   * version and up to `maxVersionsPerRecord` superseded versions survive.
   * @param owner - record owner.
   * @param scope - record scope.
   * @param entity - normalized subject.
   * @param key - normalized attribute.
   * @param now - current epoch milliseconds.
   */
  private async pruneVersions(
    owner: MemoryOwner,
    scope: MemoryScope,
    entity: string,
    key: string,
    now: number,
  ): Promise<void> {
    const cutoff = this.limits.versionRetentionDays === 0 ? undefined : now - this.limits.versionRetentionDays * 86_400_000
    const superseded = this.all()
      .filter(record => record.owner === owner && sameScope(record.scope, scope)
        && record.entity === entity && record.key === key && !isCurrent(record))
      .sort((left, right) => right.createdAt - left.createdAt)
    const excess = new Set(superseded.slice(this.limits.maxVersionsPerRecord).map(record => record.id))
    for (const record of superseded) {
      if (!excess.has(record.id) && (cutoff === undefined || record.createdAt >= cutoff)) continue
      if (!(await this.archive('record', record))) continue
      await this.records.delete(record.id)
    }
  }

  /**
   * Read one episode the view can see.
   * @param view - owner and optional project.
   * @param id - episode identity.
   * @returns the episode, or `undefined` when it is outside the view.
   */
  episode(view: MemoryView, id: EpisodeIdType): EpisodeRecord | undefined {
    return this.visibleEpisodes(view).find(record => record.id === id)
  }

  /**
   * List the view's episodes newest first, for human management and `/memory history`.
   * @param view - owner and optional project.
   * @returns every episode of the owner's project, newest first.
   */
  listEpisodes(view: MemoryView): readonly EpisodeRecord[] {
    return this.visibleEpisodes(view)
  }

  /**
   * Search the view's episodes by lexical text and, when a provider is mounted,
   * vector similarity. The same pool and fallback rules as record search apply.
   * `excludeSession` keeps the caller's own work out of the result, and
   * `minScore` drops weak single-word matches from recency-ordered pools.
   * Episodes keep no usage count; the ranking reads their stored fields alone.
   * @param request - view, text, optional kinds, time bounds, session exclusion, match floor, limit, and cancellation.
   * @returns at most `limit` episodes, best match first.
   */
  async searchEpisodes(request: EpisodeSearchRequest): Promise<readonly EpisodeRecord[]> {
    return await this.rankEpisodes(request)
  }

  /**
   * Rank the view's episodes against free text without recording usage.
   * @param request - view, text, optional kinds, time bounds, session exclusion, match floor, limit, and cancellation.
   * @returns at most `limit` episodes, best match first.
   */
  private async rankEpisodes(request: EpisodeSearchRequest): Promise<readonly EpisodeRecord[]> {
    await this.refresh()
    const {
      records: rawCandidates,
      ftsIds,
      vecIds,
      queryVector,
    } = await this.episodeCandidates(request)
    const candidates = rawCandidates
      .filter(record => request.excludeSession === undefined || record.source.sessionId !== request.excludeSession)
    const floor = memoryTokens(request.text).length === 0 ? 0 : Math.max(0, Math.min(1, request.minScore ?? 0))
    const ranked = scoreEpisodes(candidates, request.text, request.alternatives).filter(entry => entry.score >= floor)
    const limit = request.limit ?? this.limits.maxRecallResults
    const lexical = (): EpisodeRecord[] => ranked.slice(0, limit).map(entry => entry.record)
    const { semanticWeight, semanticFloor, maxSemanticCandidates } = this.limits
    const embeddings = semanticWeight === 0 || memoryTokens(request.text).length === 0 ? undefined : this.ctx.get('embeddings')
    if (embeddings === undefined || !embeddings.enabled) return lexical()
    const pool: { record: EpisodeRecord; score: number }[] = ranked.slice(0, maxSemanticCandidates)
    if (pool.length < maxSemanticCandidates) {
      const seen = new Set(pool.map(entry => entry.record.id))
      for (const entry of scoreEpisodes(candidates, '')) {
        if (pool.length >= maxSemanticCandidates) break
        if (!seen.has(entry.record.id)) pool.push(entry)
      }
    }
    if (pool.length === 0) return lexical()
    const model = embeddings.model
    try {
      const cached = pool.map(entry => this.cachedVector('episode', entry.record.id, model, entry.record.updatedAt))
      const missing = cached.flatMap((vector, index) => vector === undefined ? [index] : [])
      let query = queryVector
      let computed: readonly Float32Array[] = []
      if (query === undefined || missing.length > 0) {
        const textsToEmbed = [
          ...query === undefined ? [request.text] : [],
          ...missing.map((index) => {
            const record = pool[index]?.record
            /* v8 ignore next 2 -- every missing index comes from the same pool */
            if (record === undefined) throw new Error('semantic episode candidate disappeared')
            return episodeEmbeddingText(record)
          }),
        ]
        const vectors = await embeddings.embed({
          texts: textsToEmbed,
          ...request.signal === undefined ? {} : { signal: request.signal },
        })
        if (vectors.length !== textsToEmbed.length) {
          throw new Error(`the embedding provider returned ${vectors.length} vectors for ${textsToEmbed.length} inputs`)
        }
        if (query === undefined) {
          query = vectors[0]
          computed = vectors.slice(1)
        } else {
          computed = vectors
        }
      }
      /* v8 ignore next -- length check above guarantees query is defined */
      if (query === undefined) throw new Error('the embedding provider returned no query vector')
      const recordVectors = [...cached]
      for (const [position, index] of missing.entries()) recordVectors[index] = computed[position]
      const scored = pool.map((entry, index) => {
        const vector = recordVectors[index]
        /* v8 ignore next -- every pool entry has a cached or freshly computed vector */
        if (vector === undefined) throw new Error('the embedding provider returned no vector for one episode')
        const similarity = cosineSimilarity(query, vector)
        return { record: entry.record, lexical: entry.score, similarity }
      }).filter(entry => entry.lexical > 0 || entry.similarity >= semanticFloor)
      const lexicalOrder = ftsIds.length > 0
        ? ftsIds
        : [...scored].filter(entry => entry.lexical > 0)
          .sort((left, right) => right.lexical - left.lexical
            || right.record.createdAt - left.record.createdAt
            || left.record.id.localeCompare(right.record.id))
          .map(entry => entry.record.id)
      const semanticOrder = vecIds.length > 0
        ? vecIds
        : [...scored].filter(entry => entry.similarity >= semanticFloor)
          .sort((left, right) => right.similarity - left.similarity
            || right.record.createdAt - left.record.createdAt
            || left.record.id.localeCompare(right.record.id))
          .map(entry => entry.record.id)
      const rrf = reciprocalRankFusion([
        { ids: lexicalOrder, weight: 1 - semanticWeight },
        { ids: semanticOrder, weight: semanticWeight },
      ])
      const blended = scored.map((entry) => {
        const rrfScore = rrf.get(entry.record.id) ?? 0
        const directScore = (1 - semanticWeight) * entry.lexical + semanticWeight * Math.max(0, entry.similarity)
        return { ...entry, score: rrfScore * RRF_K + directScore }
      })
      blended.sort((left, right) => right.score - left.score
        || right.record.createdAt - left.record.createdAt
        || left.record.id.localeCompare(right.record.id))
      const persisted = missing.flatMap((index, position) => {
        const record = pool[index]?.record
        const vector = computed[position]
        /* v8 ignore next -- every missing pool entry has both a record and a fresh vector */
        return record === undefined || vector === undefined ? [] : [{ record, vector }]
      })
      await Promise.all(persisted.map(entry => this.putVector('episode', entry.record.owner, entry.record.id, entry.record.updatedAt, model, entry.vector)))
      return blended.slice(0, limit).map(entry => entry.record)
    } catch (error) {
      if (request.signal?.aborted === true) throw error
      this.ctx.logger.warn(`experimental-memory: semantic episode ranking unavailable: ${error instanceof Error ? error.message : String(error)}`)
      return lexical()
    }
  }

  /**
   * Read the episodes around one anchor, newest first.
   * @param request - view, optional anchor, window sizes, and kind filter.
   * @returns the window, at most `before + after + 1` episodes.
   */
  episodeTimeline(request: EpisodeTimelineRequest): readonly EpisodeRecord[] {
    const candidates = this.visibleEpisodes(request.view)
      .filter(record => request.kinds === undefined || request.kinds.includes(record.kind))
    const anchorIndex = request.anchor === undefined ? 0 : candidates.findIndex(record => record.id === request.anchor)
    if (anchorIndex < 0) return []
    const before = request.before ?? 3
    const after = request.after ?? 3
    const start = request.anchor === undefined ? 0 : Math.max(0, anchorIndex - after)
    const end = request.anchor === undefined ? Math.min(candidates.length, before) : Math.min(candidates.length, anchorIndex + before + 1)
    return candidates.slice(start, end)
  }

  /**
   * Select the episodes one snapshot injects: the newest summaries and the
   * observations most relevant to the query, both bounded by configuration.
   * `excludeSession` keeps the Session's own episodes out of its snapshot, and
   * `minScore` drops single-word matches that only share a generic token.
   * @param view - owner and optional project.
   * @param text - the Session's first message, used for observation relevance.
   * @param options - the Session to exclude and the lowest lexical match kept.
   * @returns summaries first, then observations, newest first within each group.
   */
  async history(
    view: MemoryView,
    text: string,
    options: { readonly excludeSession?: SessionId; readonly minScore?: number } = {},
  ): Promise<readonly EpisodeRecord[]> {
    await this.refresh()
    const { excludeSession, minScore } = options
    const listed = this.visibleEpisodes(view)
      .filter(record => excludeSession === undefined || record.source.sessionId !== excludeSession)
    const summaries = listed.filter(record => record.kind === 'summary').slice(0, this.limits.historySummaries)
    if (this.limits.historyEpisodes === 0) return summaries
    const observations = await this.searchEpisodes({
      view, text, kinds: ['observation'], limit: this.limits.historyEpisodes,
      ...excludeSession === undefined ? {} : { excludeSession },
      ...minScore === undefined ? {} : { minScore },
    })
    return [...summaries, ...observations]
  }

  /**
   * Delete one episode.
   * @param view - owner and optional project.
   * @param id - episode identity.
   * @returns whether the view held the episode.
   */
  async forgetEpisode(view: MemoryView, id: EpisodeIdType): Promise<boolean> {
    if (this.episode(view, id) === undefined) return false
    await this.episodes.delete(id)
    this.unindexEpisode(id)
    await this.dropVector('episode', id)
    return true
  }

  /**
   * Select the records a Session receives without searching.
   * @param view - owner and optional workspace.
   * @returns every active profile record, then at most `maxPinnedRecords` pinned workspace records; each group ordered by entity, then key.
   */
  snapshot(view: MemoryView): readonly MemoryRecord[] {
    const active = this.all().filter(record => visibleIn(view, record) && isCurrent(record) && record.status === 'active')
    return [
      ...active.filter(record => record.scope.kind === 'profile').sort(byEntityAndKey),
      ...active.filter(record => record.pinned).sort(byEntityAndKey).slice(0, this.limits.maxPinnedRecords),
    ]
  }
}

export default MemoryService
