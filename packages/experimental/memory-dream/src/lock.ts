/**
 * File-based compare-and-swap consolidation lock modeled after Claude AutoDream:
 * one lock file per `(owner, workspace)` where `mtime` carries the last consolidation
 * timestamp and the file body carries the holding PID (empty when released).
 * Failure or interruption rewinds `mtime` so the time gate does not lose its window.
 * @module @tomato/memory-dream/lock
 */

import { createHash } from 'node:crypto'
import { mkdir, readFile, stat, unlink, utimes, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/** Active consolidation lock handle. */
export interface ConsolidationLockHandle {
  /** Absolute path to the lock file. */
  readonly path: string
  /** Previous `mtime` in milliseconds (0 when no lock file existed beforehand). */
  readonly priorMtimeMs: number
  /**
   * Release the lock after a successful run, stamping `mtime` to `completedAtMs`
   * and clearing the PID body.
   * @param completedAtMs - epoch milliseconds of completion.
   */
  commit(completedAtMs: number): Promise<void>
  /**
   * Release the lock after a failed or aborted run, clearing the PID body and
   * rewinding `mtime` to `priorMtimeMs` (or removing the file when it did not exist).
   */
  rollback(): Promise<void>
}

/** Options controlling lock acquisition and stale reclamation. */
export interface ConsolidationLockOptions {
  /** Milliseconds after which a held lock is considered abandoned even if PID collides. */
  readonly staleMs: number
  /** Current timestamp provider (defaults to `Date.now`). */
  readonly now?: () => number
  /** Holder PID provider (defaults to `process.pid`). */
  readonly pid?: number
  /** Process liveness probe (defaults to `process.kill(pid, 0)`). */
  readonly isPidAlive?: (pid: number) => boolean
}

/**
 * Derive the lock file path for one `(owner, workspace)` key below a base directory.
 * @param rootDir - directory holding consolidation lock files.
 * @param key - stable workspace state key (`owner|workspaceId`).
 * @returns deterministic absolute lock file path.
 */
export function lockPathForKey(rootDir: string, key: string): string {
  const digest = createHash('sha256').update(key).digest('hex').slice(0, 16)
  return join(rootDir, `dream-${digest}.lock`)
}

/**
 * Default OS-level PID liveness check via signal 0.
 * @param pid - positive process identifier to probe.
 * @returns `true` if a process with `pid` appears alive, `false` otherwise.
 */
export function defaultIsPidAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error: unknown) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * Inspect whether a lock file is currently held by a live, non-stale process.
 * @param path - absolute lock file path.
 * @param options - staleness and liveness configuration.
 * @returns `{ locked, mtimeMs, holderPid }`.
 */
export async function inspectConsolidationLock(
  path: string,
  options: ConsolidationLockOptions,
): Promise<{ readonly locked: boolean; readonly mtimeMs: number; readonly holderPid?: number }> {
  const now = (options.now ?? Date.now)()
  const isAlive = options.isPidAlive ?? defaultIsPidAlive
  let mtimeMs = 0
  let raw = ''
  try {
    const [info, content] = await Promise.all([stat(path), readFile(path, 'utf8')])
    mtimeMs = Math.floor(info.mtimeMs)
    raw = content.trim()
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { locked: false, mtimeMs: 0 }
    }
    throw error
  }
  if (raw === '') return { locked: false, mtimeMs }
  const holderPid = Number.parseInt(raw, 10)
  if (!Number.isSafeInteger(holderPid) || holderPid <= 0) {
    return { locked: false, mtimeMs }
  }
  const ageMs = now - mtimeMs
  if (ageMs >= options.staleMs) return { locked: false, mtimeMs, holderPid }
  if (!isAlive(holderPid)) return { locked: false, mtimeMs, holderPid }
  return { locked: true, mtimeMs, holderPid }
}

/**
 * Attempt to acquire a file-based CAS lock for one workspace.
 * Writes our PID, then re-reads the file to confirm we won any concurrent race.
 * @param path - absolute lock file path.
 * @param options - staleness, timestamp, and PID configuration.
 * @returns a handle on success, or `undefined` when another live holder owns the lock.
 */
export async function tryAcquireConsolidationLock(
  path: string,
  options: ConsolidationLockOptions,
): Promise<ConsolidationLockHandle | undefined> {
  const status = await inspectConsolidationLock(path, options)
  if (status.locked) return undefined

  const myPid = options.pid ?? process.pid
  const token = `${String(myPid)}\n`
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  await writeFile(path, token, { encoding: 'utf8', mode: 0o600 })

  /* v8 ignore start -- concurrent unlink/race between write and read is filesystem timing dependent */
  let verified: string
  try {
    verified = (await readFile(path, 'utf8')).trim()
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
  if (verified !== String(myPid)) return undefined
  /* v8 ignore stop */

  let settled = false
  return {
    path,
    priorMtimeMs: status.mtimeMs,
    async commit(completedAtMs: number): Promise<void> {
      if (settled) return
      settled = true
      await writeFile(path, '', { encoding: 'utf8', mode: 0o600 })
      const stamped = new Date(completedAtMs)
      await utimes(path, stamped, stamped)
    },
    async rollback(): Promise<void> {
      if (settled) return
      settled = true
      if (status.mtimeMs <= 0) {
        try {
          await unlink(path)
        } catch (error: unknown) {
          /* v8 ignore next -- another process may have removed the brand-new lock before rollback */
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        }
        return
      }
      await writeFile(path, '', { encoding: 'utf8', mode: 0o600 })
      const prior = new Date(status.mtimeMs)
      await utimes(path, prior, prior)
    },
  }
}
