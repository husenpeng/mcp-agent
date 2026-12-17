/**
 * Sandboxed toolset exposed to the dream consolidation agent:
 * - Memory tools (Orient / Consolidate / Prune): overview, episode listing, save, confirm, delete, pin
 * - Session transcript tools (Gather): narrow workspace-scoped search & event window snippet
 * - Workspace read-only tools (Gather drift verification): glob, grep, read strictly confined to workspace root
 * No bash and no workspace file writes are ever exposed.
 * @module @tomato/memory-dream/tools
 */

import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { Context } from '@tomato/cordis'
import type { ToolSchema } from '@tomato/llm'
import { SessionId, SessionSeq } from '@tomato/session'
import type { Session } from '@tomato/session'
import { extractSessionEventText } from '@tomato/session-query'
import {
  EpisodeId,
  MEMORY_KINDS,
  MemoryId,
  SEMANTIC_EDGE_KINDS,
  normalizeIdentifier,
  normalizeStatement,
} from '@tomato/experimental-memory'
import type { MemoryKind, MemoryRecord, MemoryView, SemanticEdgeKind } from '@tomato/experimental-memory'
import type { ApplyMode, DreamMutation } from './types.ts'

/** Maximum characters returned by a single tool invocation. */
export const MAX_TOOL_OUTPUT_CHARS = 8000

/** Maximum characters read from one workspace file slice. */
const MAX_READ_BYTES = 128 * 1024

/** Directories skipped by workspace glob/grep to stay fast and focused on project files. */
const IGNORED_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.next', '.turbo', 'coverage', '.cache'])

/** Runtime context shared by all dream tools for one consolidation run. */
export interface DreamToolsetOptions {
  readonly ctx: Context
  readonly session: Session
  readonly view: MemoryView
  readonly applyMode: ApplyMode
  readonly watermark: number
  readonly pinnedBudget: number
  readonly workspaceRoot?: string | undefined
  readonly signal?: AbortSignal | undefined
}

/** One tool execution output passed back to the model. */
export interface DreamToolOutcome {
  readonly output: string
  readonly isError: boolean
}

/** Executable dream toolset bound to one run. */
export interface DreamToolset {
  readonly schemas: readonly ToolSchema[]
  readonly mutations: readonly DreamMutation[]
  execute(name: string, rawArguments: string): Promise<DreamToolOutcome>
}

/** Truncate tool text cleanly to `MAX_TOOL_OUTPUT_CHARS`. */
function boundOutput(text: string): string {
  if (text.length <= MAX_TOOL_OUTPUT_CHARS) return text
  return `${text.slice(0, MAX_TOOL_OUTPUT_CHARS - 24)}\n...[output truncated]`
}

/**
 * Character budget for one `dream_memory_overview` result. It is larger than
 * the generic tool cap because a workspace routinely holds dozens of active
 * records plus candidates; the overview allocates this budget by section so the
 * workspace records and candidates stay complete while profile index and
 * summaries degrade gracefully.
 */
export const MAX_OVERVIEW_OUTPUT_CHARS = 16_000

/** Space held back inside a section for its trailing omission marker. */
const OVERVIEW_OMISSION_RESERVE_CHARS = 64

/** One rendered overview section and what budget it leaves for later sections. */
interface FittedOverviewSection {
  readonly text: string
  readonly remaining: number
  readonly complete: boolean
}

/**
 * Render one overview section within `remaining` characters, preferring every
 * line and ending with an explicit omission count when the budget is tight.
 * @param title - Markdown section heading.
 * @param lines - complete section lines.
 * @param remaining - character budget left after earlier sections.
 * @returns fitted section text, leftover budget, and whether every line fit.
 */
function fitOverviewSection(title: string, lines: readonly string[], remaining: number): FittedOverviewSection {
  const heading = `\n\n${title}\n`
  const room = remaining - heading.length - OVERVIEW_OMISSION_RESERVE_CHARS
  if (room < 0) return { text: '', remaining, complete: lines.length === 0 }
  const shown: string[] = []
  let used = 0
  for (const line of lines) {
    const cost = (shown.length === 0 ? 0 : 1) + line.length
    if (used + cost > room) break
    shown.push(line)
    used += cost
  }
  const omitted = lines.length - shown.length
  let text = heading
  if (lines.length === 0) {
    text += '(none)'
  } else {
    text += shown.join('\n')
    if (omitted > 0) text += `\n... (${String(omitted)} more omitted)`
  }
  return { text, remaining: remaining - text.length, complete: omitted === 0 }
}

/** Format epoch ms as `YYYY-MM-DD`. */
function isoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

/**
 * Convert a simple glob pattern (`*`, `**`, `?`) into a RegExp over POSIX relative paths.
 * @param pattern - glob expression relative to the workspace root.
 * @returns compiled regular expression matching POSIX relative paths.
 */
export function globToRegExp(pattern: string): RegExp {
  const normalized = pattern.replaceAll('\\', '/').replace(/^\.\//u, '')
  let out = '^'
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized.charAt(i)
    if (ch === '*') {
      if (normalized[i + 1] === '*') {
        if (normalized[i + 2] === '/') {
          out += '(?:.*/)?'
          i += 2
        } else {
          out += '.*'
          i += 1
        }
      } else {
        out += '[^/]*'
      }
    } else if (ch === '?') {
      out += '[^/]'
    } else if (/[.+^${}()|[\]\\]/u.test(ch)) {
      out += `\\${ch}`
    } else {
      out += ch
    }
  }
  out += '$'
  return new RegExp(out, 'u')
}

/** Resolve and verify that `candidate` stays strictly within `canonicalRoot`. */
async function confineWorkspacePath(canonicalRoot: string, rawPath: string): Promise<string> {
  const target = isAbsolute(rawPath) ? resolve(rawPath) : resolve(canonicalRoot, rawPath)
  const real = await realpath(target)
  const rel = relative(canonicalRoot, real)
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error(`path "${rawPath}" escapes workspace root`)
  }
  return real
}

/** Walk regular files below `root` up to `maxFiles`, skipping ignored directories. */
async function walkWorkspaceFiles(
  canonicalRoot: string,
  startDir: string,
  maxFiles: number,
  signal?: AbortSignal,
): Promise<string[]> {
  const files: string[] = []
  const queue: string[] = [startDir]
  while (queue.length > 0 && files.length < maxFiles) {
    signal?.throwIfAborted()
    const current = queue.shift()
    /* v8 ignore next -- loop guard ensures queue is non-empty */
    if (current === undefined) break
    let entries
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch {
      /* v8 ignore next -- unreadable directory is skipped during best-effort verification */
      continue
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      /* v8 ignore next -- hard walk ceiling protects huge monorepos */
      if (files.length >= maxFiles) break
      if (entry.isSymbolicLink()) continue
      const full = join(current, entry.name)
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue
        queue.push(full)
      } else {
        /* v8 ignore next -- skip non-regular filesystem objects such as FIFOs/sockets */
        if (!entry.isFile()) continue
        files.push(relative(canonicalRoot, full).replaceAll('\\', '/'))
      }
    }
  }
  return files
}

/** Parse tool arguments as a plain object. */
function parseArgs(raw: string): Record<string, unknown> {
  if (raw.trim() === '') return {}
  const parsed: unknown = JSON.parse(raw)
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('tool arguments must be a JSON object')
  }
  return parsed as Record<string, unknown>
}

function asString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`"${field}" must be a non-empty string`)
  }
  return value.trim()
}

function asOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function asOptionalInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.max(min, Math.min(max, Math.floor(value)))
}

function asOptionalStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string' && item.trim() !== '').map(s => s.trim())
}

function isMemoryKind(value: string): value is MemoryKind {
  return (MEMORY_KINDS as readonly string[]).includes(value)
}

function isSemanticEdgeKind(value: string): value is SemanticEdgeKind {
  return (SEMANTIC_EDGE_KINDS as readonly string[]).includes(value)
}

function asOptionalDateMs(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Date.parse(value.trim())
    if (Number.isFinite(parsed) && parsed >= 0) return Math.floor(parsed)
  }
  return undefined
}

/** Format one memory record line for model inspection. */
function formatRecordLine(record: MemoryRecord): string {
  const flags: string[] = [
    record.kind,
    record.scope.kind,
    record.status,
    ...record.pinned ? ['pinned'] : [],
    ...record.evidence !== undefined && record.evidence > 1 ? [`evidence=${String(record.evidence)}`] : [],
    ...record.proposalFor !== undefined ? [`proposalFor=${record.proposalFor}`] : [],
  ]
  return `- id=${record.id} [${flags.join(', ')}] ${record.entity}/${record.key} (updated ${isoDate(record.updatedAt)}): ${record.value}`
}

/** Compact index line used when the profile section cannot fit its full values. */
function formatRecordIndexLine(record: MemoryRecord): string {
  return `- id=${record.id} ${record.entity}/${record.key}`
}

/** Build tool JSON schemas for the dream agent. */
function buildSchemas(includeWorkspaceTools: boolean): ToolSchema[] {
  const schemas: ToolSchema[] = [
    {
      name: 'dream_memory_overview',
      description: 'Phase 1 Orient: list active profile and workspace memories, unconfirmed candidates, pinned budget status, and recent summary episodes.',
      parameters: {
        type: 'object',
        properties: {
          includeCandidates: { type: 'boolean', description: 'Include unconfirmed candidates (default true).' },
          summaryLimit: { type: 'integer', description: 'Maximum recent summary episodes to include (1-30, default 15).' },
        },
      },
    },
    {
      name: 'dream_list_episodes',
      description: 'List project episodes (summaries or observations) in this workspace, newest first.',
      parameters: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['all', 'summary', 'observation'], description: 'Filter by episode kind (default all).' },
          sinceWatermarkOnly: { type: 'boolean', description: 'Only return episodes newer than the last dream watermark (default true).' },
          limit: { type: 'integer', description: 'Maximum episodes to return (1-40, default 20).' },
        },
      },
    },
    {
      name: 'dream_memory_save',
      description: 'Save or update a durable memory directly as active (replaces any existing record with the same scope, entity, and key while preserving version history). Optionally marks source episodes promoted.',
      parameters: {
        type: 'object',
        properties: {
          scope: { type: 'string', enum: ['workspace', 'profile'], description: 'Memory scope.' },
          kind: { type: 'string', enum: ['preference', 'constraint', 'decision', 'fact'], description: 'Statement category.' },
          entity: { type: 'string', description: 'Lower-kebab-case subject (<= 64 chars).' },
          key: { type: 'string', description: 'Lower-kebab-case attribute (<= 64 chars).' },
          value: { type: 'string', description: 'Concise durable statement with absolute dates.' },
          pinned: { type: 'boolean', description: 'Pin workspace record to startup snapshot (ignored for profile).' },
          occurredAt: { type: 'string', description: 'Optional ISO date or timestamp (e.g. "2026-12-01") when the fact/decision took effect.' },
          episodeIds: { type: 'array', items: { type: 'string' }, description: 'Optional source episode ids to mark as promoted.' },
          reason: { type: 'string', description: 'Short explanation of the evidence supporting this write.' },
        },
        required: ['scope', 'kind', 'entity', 'key', 'value'],
      },
    },
    {
      name: 'dream_memory_link',
      description: 'Link two memory records in this view with a typed semantic edge (supersedes, contradicts, supports, depends_on).',
      parameters: {
        type: 'object',
        properties: {
          fromId: { type: 'string', description: 'Source memory id.' },
          toId: { type: 'string', description: 'Target memory id.' },
          kind: { type: 'string', enum: [...SEMANTIC_EDGE_KINDS], description: 'Semantic relationship from fromId to toId.' },
          note: { type: 'string', description: 'Optional concise note explaining the link.' },
        },
        required: ['fromId', 'toId', 'kind'],
      },
    },
    {
      name: 'dream_memory_confirm',
      description: 'Promote an existing candidate memory directly to active (or accept its replacement proposal).',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Candidate memory id to confirm.' },
          reason: { type: 'string', description: 'Short explanation.' },
        },
        required: ['id'],
      },
    },
    {
      name: 'dream_memory_delete',
      description: 'Delete a duplicate, contradicted, stale, or unsupported memory record (active or candidate).',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Memory id to delete.' },
          reason: { type: 'string', description: 'Short explanation.' },
        },
        required: ['id'],
      },
    },
    {
      name: 'dream_memory_pin',
      description: 'Pin or unpin an active workspace memory to manage the startup index budget.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Active workspace memory id.' },
          pinned: { type: 'boolean', description: 'True to pin, false to unpin.' },
          reason: { type: 'string', description: 'Short explanation.' },
        },
        required: ['id', 'pinned'],
      },
    },
    {
      name: 'dream_search_sessions',
      description: 'Narrowly search recent session transcripts in this workspace for specific terms (user corrections, decisions, explicit rules).',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Narrow search terms.' },
          limit: { type: 'integer', description: 'Max matching sessions (1-10, default 5).' },
        },
        required: ['query'],
      },
    },
    {
      name: 'dream_read_session_snippet',
      description: 'Read a bounded window of events from one session in this workspace around a sequence number.',
      parameters: {
        type: 'object',
        properties: {
          sessionId: { type: 'string', description: 'Session id returned by dream_search_sessions or an episode.' },
          aroundSeq: { type: 'integer', description: 'Center sequence number; omitted reads the last events.' },
          radius: { type: 'integer', description: 'Events before and after aroundSeq (1-10, default 4).' },
        },
        required: ['sessionId'],
      },
    },
  ]

  if (includeWorkspaceTools) {
    schemas.push(
      {
        name: 'dream_workspace_glob',
        description: 'Read-only: list project files matching a glob pattern inside the workspace root to verify whether referenced files still exist.',
        parameters: {
          type: 'object',
          properties: {
            pattern: { type: 'string', description: 'Glob pattern such as "packages/**/package.json" or "src/**/*.ts".' },
            limit: { type: 'integer', description: 'Max paths to return (1-50, default 25).' },
          },
          required: ['pattern'],
        },
      },
      {
        name: 'dream_workspace_grep',
        description: 'Read-only: search workspace text files for a literal substring or simple regex to verify whether a symbol, command, or convention still exists.',
        parameters: {
          type: 'object',
          properties: {
            pattern: { type: 'string', description: 'Search string or regex pattern.' },
            subpath: { type: 'string', description: 'Optional relative subdirectory or file inside workspace.' },
            limit: { type: 'integer', description: 'Max matching lines (1-40, default 20).' },
          },
          required: ['pattern'],
        },
      },
      {
        name: 'dream_workspace_read',
        description: 'Read-only: inspect a bounded line range of a file inside the workspace root to verify a memory claim.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Relative path inside the workspace.' },
            offset: { type: 'integer', description: '1-based start line (default 1).' },
            limit: { type: 'integer', description: 'Maximum lines to read (1-120, default 60).' },
          },
          required: ['path'],
        },
      },
    )
  }

  return schemas
}

/**
 * Create the sandboxed toolset for one dream consolidation run.
 * @param options - context, memory view, apply mode, and optional workspace root.
 * @returns tool schemas, live mutation accumulator, and executor.
 */
export async function createDreamToolset(options: DreamToolsetOptions): Promise<DreamToolset> {
  const { ctx, session, view, applyMode, watermark, pinnedBudget, signal } = options
  let canonicalRoot: string | undefined
  if (options.workspaceRoot !== undefined) {
    try {
      const real = await realpath(options.workspaceRoot)
      const info = await stat(real)
      if (info.isDirectory()) canonicalRoot = real
    } catch {
      // Missing or unreadable workspace directory simply omits workspace verification tools.
      canonicalRoot = undefined
    }
  }

  const schemas = buildSchemas(canonicalRoot !== undefined)
  const mutations: DreamMutation[] = []

  const workspaceScope = view.workspace === undefined
    ? undefined
    : { kind: 'workspace' as const, workspaceId: view.workspace.id, path: view.workspace.path }

  const belongsToView = (session: { readonly cwd?: string; readonly agentPreset?: string }): boolean => {
    const workspace = view.workspace
    if (workspace === undefined) return false
    const cwd = session.cwd
    if (cwd === undefined) return false
    if (cwd !== workspace.path && !cwd.startsWith(`${workspace.path}/`)) return false
    if (view.pathScoped === true && session.agentPreset !== String(workspace.id)) return false
    return true
  }

  async function execute(name: string, rawArguments: string): Promise<DreamToolOutcome> {
    try {
      const args = parseArgs(rawArguments)
      switch (name) {
        case 'dream_memory_overview': {
          const includeCandidates = args.includeCandidates !== false
          const summaryLimit = asOptionalInt(args.summaryLimit, 15, 1, 30)
          const records = ctx.memory.list(view)
          const activeProfile = records.filter(r => r.status === 'active' && r.scope.kind === 'profile')
          const activeWorkspace = records.filter(r => r.status === 'active' && r.scope.kind === 'workspace')
          const pinnedWorkspace = activeWorkspace.filter(r => r.pinned)
          const candidates = records.filter(r => r.status === 'candidate')
          const summaries = ctx.memory.listEpisodes(view)
            .filter(ep => ep.kind === 'summary')
            .sort((a, b) => b.createdAt - a.createdAt)
            .slice(0, summaryLimit)

          const header = [
            `Workspace: ${view.workspace?.path ?? '(profile-only)'}`,
            `Watermark: ${watermark > 0 ? new Date(watermark).toISOString() : 'none (first run)'}`,
            `Counts: ${String(activeProfile.length)} active profile, ${String(activeWorkspace.length)} active workspace (${String(pinnedWorkspace.length)}/${String(pinnedBudget)} pinned), ${String(candidates.length)} unconfirmed candidates.`,
          ].join('\n')
          const parts: string[] = [header]
          let remaining = MAX_OVERVIEW_OUTPUT_CHARS - header.length
          const append = (title: string, lines: readonly string[]): void => {
            const fitted = fitOverviewSection(title, lines, remaining)
            if (fitted.text === '') return
            parts.push(fitted.text)
            remaining = fitted.remaining
          }

          append('## Active Workspace Memories', activeWorkspace.map(formatRecordLine))
          if (includeCandidates) {
            const candidateLines = [
              ...candidates.slice(0, 40).map(formatRecordLine),
              ...candidates.length > 40 ? [`... (${String(candidates.length - 40)} more candidates omitted)`] : [],
            ]
            append('## Unconfirmed Candidates', candidateLines)
          }
          const fullProfile = fitOverviewSection(
            '## Active Profile Memories',
            activeProfile.map(formatRecordLine),
            remaining,
          )
          if (fullProfile.complete) {
            parts.push(fullProfile.text)
            remaining = fullProfile.remaining
          } else {
            append('## Active Profile Memories', activeProfile.map(formatRecordIndexLine))
          }
          const summaryLines = summaries.map(ep =>
            `- id=${ep.id} date=${isoDate(ep.createdAt)} session=${ep.source.sessionId} title="${ep.title}"${ep.facts.length > 0 ? ` | facts: ${ep.facts.join('; ')}` : ''}`,
          )
          append(`## Recent Summary Episodes (up to ${String(summaryLimit)})`, summaryLines)
          return { output: parts.join(''), isError: false }
        }

        case 'dream_list_episodes': {
          const kindFilter = asOptionalString(args.kind) ?? 'all'
          const sinceWatermarkOnly = args.sinceWatermarkOnly !== false
          const limit = asOptionalInt(args.limit, 20, 1, 40)
          const episodes = ctx.memory.listEpisodes(view)
            .filter(ep => kindFilter === 'all' || ep.kind === kindFilter)
            .filter(ep => !sinceWatermarkOnly || ep.createdAt > watermark)
            .sort((a, b) => b.createdAt - a.createdAt)
            .slice(0, limit)
          if (episodes.length === 0) {
            return { output: 'No matching episodes found.', isError: false }
          }
          const lines = episodes.map((ep) => {
            const promoted = ep.promotedTo === undefined ? '' : ` promotedTo=${ep.promotedTo}`
            const facts = ep.facts.length > 0 ? `\n  facts: ${ep.facts.join('; ')}` : ''
            const narrative = ep.narrative.trim() !== '' ? `\n  narrative: ${ep.narrative.slice(0, 300)}` : ''
            return `- id=${ep.id} [${ep.kind}/${ep.type}] date=${isoDate(ep.createdAt)} session=${ep.source.sessionId}${promoted} title="${ep.title}"${facts}${narrative}`
          })
          return { output: boundOutput(lines.join('\n')), isError: false }
        }

        case 'dream_memory_save': {
          const scopeName = asString(args.scope, 'scope')
          if (scopeName !== 'workspace' && scopeName !== 'profile') {
            throw new Error('"scope" must be "workspace" or "profile"')
          }
          const kindRaw = asString(args.kind, 'kind')
          if (!isMemoryKind(kindRaw)) {
            throw new Error(`"kind" must be one of ${MEMORY_KINDS.join(', ')}`)
          }
          const entity = normalizeIdentifier(asString(args.entity, 'entity'))
          const key = normalizeIdentifier(asString(args.key, 'key'))
          const value = normalizeStatement(asString(args.value, 'value'))
          const pinned = scopeName === 'workspace' && args.pinned === true
          const occurredAt = asOptionalDateMs(args.occurredAt)
          const episodeIds = asOptionalStringArray(args.episodeIds)
          const reason = asOptionalString(args.reason) ?? 'consolidated by dream agent'
          const label = `${entity}/${key}`

          const targetScope = scopeName === 'profile' ? { kind: 'profile' as const } : workspaceScope
          if (targetScope === undefined) {
            const mutation: DreamMutation = { kind: 'save', scope: 'workspace', label, status: 'rejected', detail: 'no workspace in view' }
            mutations.push(mutation)
            return { output: `Rejected: ${mutation.detail}`, isError: true }
          }

          if (applyMode === 'report') {
            const detail = `[report] would save active ${scopeName} ${kindRaw} ${label}: ${value} (${reason})`
            mutations.push({ kind: 'save', scope: scopeName, label, status: 'reported', detail })
            return { output: detail, isError: false }
          }

          const saved = await ctx.memory.remember({
            owner: view.owner,
            scope: targetScope,
            kind: kindRaw,
            entity,
            key,
            value,
            status: 'active',
            pinned,
            ...occurredAt === undefined ? {} : { occurredAt },
            source: {
              sessionId: session.id,
              ...episodeIds[0] === undefined ? {} : { episodeId: EpisodeId(episodeIds[0]) },
            },
          })
          let marked = 0
          if (episodeIds.length > 0 && view.workspace !== undefined) {
            marked = await ctx.memory.markEpisodesPromoted(view, episodeIds, saved.id)
          }
          const detail = marked > 0
            ? `saved active ${saved.id} (${label}); marked ${String(marked)} source episodes promoted`
            : `saved active ${saved.id} (${label})`
          mutations.push({ kind: 'save', recordId: saved.id, scope: scopeName, label, status: 'applied', detail })
          return { output: detail, isError: false }
        }

        case 'dream_memory_confirm': {
          const id = asString(args.id, 'id')
          const reason = asOptionalString(args.reason) ?? 'confirmed by dream agent'
          const existing = ctx.memory.list(view).find(r => r.id === id)
          if (existing === undefined || existing.status !== 'candidate') {
            const detail = `candidate ${id} not found`
            mutations.push({ kind: 'confirm', recordId: id, status: 'rejected', detail })
            return { output: `Rejected: ${detail}`, isError: true }
          }
          const label = `${existing.entity}/${existing.key}`
          if (applyMode === 'report') {
            const detail = `[report] would confirm candidate ${id} (${label}) (${reason})`
            mutations.push({ kind: 'confirm', recordId: id, scope: existing.scope.kind, label, status: 'reported', detail })
            return { output: detail, isError: false }
          }
          const confirmed = await ctx.memory.confirm(view, MemoryId(id))
          /* v8 ignore start -- record was verified as a candidate on the line above */
          if (confirmed === undefined) {
            const detail = `could not confirm ${id}`
            mutations.push({ kind: 'confirm', recordId: id, scope: existing.scope.kind, label, status: 'rejected', detail })
            return { output: `Rejected: ${detail}`, isError: true }
          }
          /* v8 ignore stop */
          const detail = `confirmed ${confirmed.id} (${confirmed.entity}/${confirmed.key})`
          mutations.push({ kind: 'confirm', recordId: confirmed.id, scope: confirmed.scope.kind, label, status: 'applied', detail })
          return { output: detail, isError: false }
        }

        case 'dream_memory_delete': {
          const id = asString(args.id, 'id')
          const reason = asOptionalString(args.reason) ?? 'pruned by dream agent'
          const existing = ctx.memory.list(view).find(r => r.id === id)
          if (existing === undefined) {
            const detail = `memory ${id} not found`
            mutations.push({ kind: 'delete', recordId: id, status: 'rejected', detail })
            return { output: `Rejected: ${detail}`, isError: true }
          }
          const label = `${existing.entity}/${existing.key}`
          if (applyMode === 'report') {
            const detail = `[report] would delete ${existing.status} ${id} (${label}) (${reason})`
            mutations.push({ kind: 'delete', recordId: id, scope: existing.scope.kind, label, status: 'reported', detail })
            return { output: detail, isError: false }
          }
          const deleted = await ctx.memory.forget(view, MemoryId(id))
          /* v8 ignore start -- record existed on the list read directly above */
          const status = deleted ? 'applied' : 'rejected'
          const detail = deleted ? `deleted ${id} (${label})` : `memory ${id} not found`
          /* v8 ignore stop */
          mutations.push({ kind: 'delete', recordId: id, scope: existing.scope.kind, label, status, detail })
          return { output: detail, isError: !deleted }
        }

        case 'dream_memory_pin': {
          const id = asString(args.id, 'id')
          if (typeof args.pinned !== 'boolean') throw new Error('"pinned" must be a boolean')
          const pinned = args.pinned
          const reason = asOptionalString(args.reason) ?? 'index curation'
          const kind = pinned ? 'pin' : 'unpin'
          const existing = ctx.memory.list(view).find(r => r.id === id)
          if (existing === undefined || existing.status !== 'active' || existing.scope.kind !== 'workspace') {
            const detail = `active workspace memory ${id} not found`
            mutations.push({ kind, recordId: id, status: 'rejected', detail })
            return { output: `Rejected: ${detail}`, isError: true }
          }
          const label = `${existing.entity}/${existing.key}`
          if (applyMode === 'report') {
            const detail = `[report] would ${kind} ${id} (${label}) (${reason})`
            mutations.push({ kind, recordId: id, scope: 'workspace', label, status: 'reported', detail })
            return { output: detail, isError: false }
          }
          const updated = await ctx.memory.setPinned(view, MemoryId(id), pinned)
          /* v8 ignore start -- active workspace record was verified directly above */
          if (updated === undefined) {
            const detail = `could not ${kind} ${id}`
            mutations.push({ kind, recordId: id, scope: 'workspace', label, status: 'rejected', detail })
            return { output: `Rejected: ${detail}`, isError: true }
          }
          /* v8 ignore stop */
          const detail = `${pinned ? 'pinned' : 'unpinned'} ${updated.id} (${label})`
          mutations.push({ kind, recordId: updated.id, scope: 'workspace', label, status: 'applied', detail })
          return { output: detail, isError: false }
        }

        case 'dream_memory_link': {
          const fromId = asString(args.fromId, 'fromId')
          const toId = asString(args.toId, 'toId')
          const kindRaw = asString(args.kind, 'kind')
          if (!isSemanticEdgeKind(kindRaw)) {
            throw new Error(`"kind" must be one of ${SEMANTIC_EDGE_KINDS.join(', ')}`)
          }
          const note = asOptionalString(args.note)
          const label = `${fromId} -[${kindRaw}]-> ${toId}`
          if (applyMode === 'report') {
            const detail = `[report] would link ${label}${note === undefined ? '' : ` (${note})`}`
            mutations.push({ kind: 'link', recordId: fromId, label, status: 'reported', detail })
            return { output: detail, isError: false }
          }
          const edge = ctx.memory.link(view, MemoryId(fromId), MemoryId(toId), kindRaw, note)
          if (edge === undefined) {
            const detail = `could not link ${label} (missing, identical, or cross-view endpoint)`
            mutations.push({ kind: 'link', recordId: fromId, label, status: 'rejected', detail })
            return { output: `Rejected: ${detail}`, isError: true }
          }
          const detail = `linked ${label}`
          mutations.push({ kind: 'link', recordId: edge.fromId, label, status: 'applied', detail })
          return { output: detail, isError: false }
        }

        case 'dream_search_sessions': {
          const queryText = asString(args.query, 'query')
          const limit = asOptionalInt(args.limit, 5, 1, 10)
          if (view.workspace === undefined) {
            return { output: 'No workspace in view; session search skipped.', isError: false }
          }
          // Agent namespaces share their directory with project Sessions beside it:
          // ask for a wider page, then keep only that agent's own Sessions.
          const fetchLimit = view.pathScoped === true ? Math.min(50, limit * 5) : limit
          const page = await ctx.sessionQuery.searchSessions(
            {
              query: queryText,
              sessionFilters: [{ kind: 'cwd', values: [view.workspace.path] }],
              limit: fetchLimit,
            },
            signal === undefined ? undefined : { signal },
          )
          const scoped = page.items.filter(hit => belongsToView(hit.header)).slice(0, limit)
          if (scoped.length === 0) {
            return { output: `No workspace session matches for "${queryText}".`, isError: false }
          }
          const lines = scoped.map(hit =>
            `- session=${hit.header.id} date=${isoDate(hit.bestMatch.time)} seq=${String(hit.bestMatch.seq)} type=${hit.bestMatch.type}: ${hit.bestMatch.snippet.replaceAll(/\s+/gu, ' ').slice(0, 260)}`,
          )
          return { output: boundOutput(lines.join('\n')), isError: false }
        }

        case 'dream_read_session_snippet': {
          const targetId = SessionId(asString(args.sessionId, 'sessionId'))
          const radius = asOptionalInt(args.radius, 4, 1, 10)
          const snapshot = await ctx.sessionQuery.readSession(targetId)
          if (!belongsToView(snapshot.session)) {
            return { output: `Session ${targetId} does not belong to this workspace.`, isError: true }
          }
          const events = snapshot.events
          const lastEvent = events[events.length - 1]
          if (lastEvent === undefined) return { output: `Session ${targetId} has no events.`, isError: false }
          const around = typeof args.aroundSeq === 'number' && Number.isFinite(args.aroundSeq)
            ? SessionSeq(Math.max(0, Math.floor(args.aroundSeq)))
            : lastEvent.seq
          let centerIdx = events.findIndex(e => e.seq >= around)
          if (centerIdx < 0) centerIdx = events.length - 1
          const start = Math.max(0, centerIdx - radius)
          const end = Math.min(events.length, centerIdx + radius + 1)
          const lines: string[] = [`Session ${targetId} (events ${String(start)}..${String(end - 1)} of ${String(events.length)}):`]
          for (const event of events.slice(start, end)) {
            const text = extractSessionEventText(event).replaceAll(/\s+/gu, ' ').trim()
            if (text === '') continue
            lines.push(`[seq=${String(event.seq)} ${isoDate(event.time)} ${event.type}] ${text.slice(0, 400)}`)
          }
          return { output: boundOutput(lines.join('\n')), isError: false }
        }

        case 'dream_workspace_glob': {
          if (canonicalRoot === undefined) {
            return { output: 'Workspace read tools are unavailable for this session.', isError: true }
          }
          const pattern = asString(args.pattern, 'pattern')
          const limit = asOptionalInt(args.limit, 25, 1, 50)
          const matcher = globToRegExp(pattern)
          const allFiles = await walkWorkspaceFiles(canonicalRoot, canonicalRoot, 4000, signal)
          const matched = allFiles.filter(file => matcher.test(file) || matcher.test(basename(file)))
          if (matched.length === 0) return { output: `No files matched "${pattern}".`, isError: false }
          const shown = matched.slice(0, limit)
          const tail = matched.length > limit ? `\n... (${String(matched.length - limit)} more matches)` : ''
          return { output: boundOutput(`${shown.join('\n')}${tail}`), isError: false }
        }

        case 'dream_workspace_grep': {
          if (canonicalRoot === undefined) {
            return { output: 'Workspace read tools are unavailable for this session.', isError: true }
          }
          const patternText = asString(args.pattern, 'pattern')
          const limit = asOptionalInt(args.limit, 20, 1, 40)
          const subpath = asOptionalString(args.subpath)
          const startTarget = subpath === undefined ? canonicalRoot : await confineWorkspacePath(canonicalRoot, subpath)
          const targetStat = await stat(startTarget)
          const files = targetStat.isFile()
            ? [relative(canonicalRoot, startTarget).replaceAll('\\', '/')]
            : await walkWorkspaceFiles(canonicalRoot, startTarget, 1500, signal)

          let matcher: RegExp
          try {
            matcher = new RegExp(patternText, 'iu')
          } catch {
            matcher = new RegExp(patternText.replaceAll(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'iu')
          }

          const hits: string[] = []
          for (const rel of files) {
            if (hits.length >= limit) break
            signal?.throwIfAborted()
            const full = join(canonicalRoot, rel)
            /* v8 ignore start -- transient file disappearance/permission errors during best-effort grep */
            let fileInfo
            try {
              fileInfo = await stat(full)
            } catch {
              continue
            }
            if (fileInfo.size > MAX_READ_BYTES) continue
            let content: string
            try {
              content = await readFile(full, 'utf8')
            } catch {
              continue
            }
            /* v8 ignore stop */
            if (content.includes('\u0000')) continue
            const lines = content.split(/\r?\n/u)
            for (const [i, line] of lines.entries()) {
              if (hits.length >= limit) break
              if (matcher.test(line)) {
                hits.push(`${rel}:${String(i + 1)}: ${line.trim().slice(0, 200)}`)
              }
            }
          }
          if (hits.length === 0) return { output: `No matches for "${patternText}".`, isError: false }
          return { output: boundOutput(hits.join('\n')), isError: false }
        }

        case 'dream_workspace_read': {
          if (canonicalRoot === undefined) {
            return { output: 'Workspace read tools are unavailable for this session.', isError: true }
          }
          const filePath = asString(args.path, 'path')
          const offset = asOptionalInt(args.offset, 1, 1, 100_000)
          const limit = asOptionalInt(args.limit, 60, 1, 120)
          const resolved = await confineWorkspacePath(canonicalRoot, filePath)
          const info = await stat(resolved)
          if (!info.isFile()) return { output: `"${filePath}" is not a regular file.`, isError: true }
          if (info.size > MAX_READ_BYTES * 4) {
            return { output: `"${filePath}" is too large (${String(info.size)} bytes) for dream verification.`, isError: true }
          }
          const content = await readFile(resolved, 'utf8')
          if (content.includes('\u0000')) {
            return { output: `"${filePath}" appears to be binary.`, isError: true }
          }
          const lines = content.split(/\r?\n/u)
          const slice = lines.slice(offset - 1, offset - 1 + limit)
          const formatted = slice.map((line, idx) => `${String(offset + idx)}| ${line}`).join('\n')
          return { output: boundOutput(formatted), isError: false }
        }

        default:
          return { output: `Unknown dream tool: "${name}"`, isError: true }
      }
    } catch (error: unknown) {
      /* v8 ignore next -- all thrown errors inside execute are Error instances */
      const message = error instanceof Error ? error.message : String(error)
      return { output: `Error: ${message}`, isError: true }
    }
  }

  return { schemas, mutations, execute }
}
