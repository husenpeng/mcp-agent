/**
 * Durable record of the cloudflared quick tunnel this shell started.
 *
 * A quick tunnel's public hostname belongs to the cloudflared process, not to
 * the application, and TryCloudflare hands out a fresh name to every process it
 * starts. Keeping the process alive past the application is therefore what keeps
 * a paired phone's address resolving after a restart: this module owns the state
 * file naming that process, the log it writes its own hostname into, and the
 * process checks that decide whether the recorded process is still this shell's.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** One detached cloudflared process, as a later launch needs to find it. */
export interface TunnelLeaseRecord {
  /** Process id of the detached cloudflared. */
  readonly pid: number
  /** Loopback authority the process forwards to, `host:port`. */
  readonly authority: string
  /** File cloudflared writes its own log to, unique to this process. */
  readonly log: string
}

/** State file and process surface behind a reused tunnel. */
export interface TunnelLeaseStore {
  /**
   * Reserve the log file for a child that is about to start.
   * @returns the path to pass to cloudflared as `--logfile`.
   */
  allocate(): string
  /** @param log - path from {@link allocate} or from a recorded lease. @returns the text written so far. */
  readOutput(log: string): string
  /** @returns the recorded process, or undefined when no usable record exists. */
  read(): TunnelLeaseRecord | undefined
  /** @param record - the process this launch started. */
  write(record: TunnelLeaseRecord): void
  /** Forget the recorded process without touching any process. */
  clear(): void
  /**
   * @param record - candidate record.
   * @returns whether the recorded pid belongs to a live process at all.
   */
  exists(record: TunnelLeaseRecord): boolean
  /**
   * @param record - candidate record.
   * @returns whether the recorded pid is running the cloudflared this shell started.
   */
  alive(record: TunnelLeaseRecord): boolean
  /** @param record - process to terminate and forget; nothing is signalled once it stopped being that cloudflared. */
  stop(record: TunnelLeaseRecord): void
}

/** Construction inputs for {@link createTunnelLeaseStore}. */
export interface TunnelLeaseStoreOptions {
  /** State file naming the detached process. */
  readonly stateFile: string
  /** Directory receiving one log file per started process. */
  readonly logDirectory: string
  /** Command-line reader for a pid; tests substitute one. Default: `ps` or `tasklist`. */
  readonly commandOf?: (pid: number) => string | undefined
  /** Platform whose process table the command reader speaks for. Default: the running one. */
  readonly platform?: NodeJS.Platform
}

/** The packaged cloudflared executable name every candidate path carries. */
const CLOUDFLARED = 'cloudflared'
/** Prefix of the per-process log files this store owns inside its directory. */
const LOG_PREFIX = 'cloudflared-'
/** Log files kept beside the running tunnel; an older one is only diagnostic residue. */
const KEPT_LOGS = 5
let nextLog = 0

/**
 * Read one process's command line.
 * @param pid - process to inspect.
 * @param platform - platform whose process tool to run.
 * @returns its command line, or undefined when the platform tool cannot report it.
 */
function processCommand(pid: number, platform: NodeJS.Platform): string | undefined {
  try {
    const output = platform === 'win32'
      ? execFileSync('tasklist', ['/FI', `PID eq ${String(pid)}`, '/FO', 'CSV', '/NH'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      : execFileSync('ps', ['-ww', '-o', 'command=', '-p', String(pid)],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    return output.trim() === '' ? undefined : output
  } catch {
    // A missing `ps`/`tasklist` and a vanished process are equally "not verifiable".
    return undefined
  }
}

/**
 * Whether a pid belongs to any live process.
 * @param pid - process to probe.
 * @returns false once the process is gone.
 */
function running(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM still proves the process exists; ESRCH is the ordinary answer for one that exited.
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * Whether a recorded record still names this shell's tunnel.
 * @param record - candidate record.
 * @param command - command line read for its pid.
 * @param platform - platform the command line came from.
 * @returns true only for a live cloudflared forwarding the recorded authority.
 */
function matches(record: TunnelLeaseRecord, command: string, platform: NodeJS.Platform): boolean {
  if (!command.includes(CLOUDFLARED)) return false
  // `tasklist` reports the image name only, so the forwarded authority is
  // verifiable on the platforms whose process table carries command lines.
  return platform === 'win32' || command.includes(`http://${record.authority}`)
}

/**
 * Parse a stored state file body.
 * @param text - file contents.
 * @returns the record it holds, or undefined when the body is not a usable record.
 */
function parseRecord(text: string): TunnelLeaseRecord | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    // A truncated or hand-edited record is treated as absent, never as a guess.
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null) return undefined
  const { pid, authority, log } = parsed as { pid?: unknown; authority?: unknown; log?: unknown }
  if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0) return undefined
  if (typeof authority !== 'string' || authority.trim() === '') return undefined
  if (typeof log !== 'string' || log.trim() === '') return undefined
  return { pid, authority, log }
}

/**
 * Create the state file and log directory that let a later launch reuse a tunnel.
 * @param options - state file, log directory, and the command-line reader.
 * @returns the store {@link RemoteTunnel} reads and writes.
 */
export function createTunnelLeaseStore(options: TunnelLeaseStoreOptions): TunnelLeaseStore {
  const platform = options.platform ?? process.platform
  const commandOf = options.commandOf ?? ((pid: number) => processCommand(pid, platform))
  const logs = (): string[] => {
    try {
      return readdirSync(options.logDirectory)
        .filter(name => name.startsWith(LOG_PREFIX) && name.endsWith('.log'))
        .map(name => join(options.logDirectory, name))
    } catch {
      // A directory that does not exist yet holds no logs to retire.
      return []
    }
  }
  const store: TunnelLeaseStore = {
    allocate: () => {
      mkdirSync(options.logDirectory, { recursive: true })
      for (const stale of logs()
        .map(log => ({ log, time: statSync(log).mtimeMs }))
        .sort((left, right) => right.time - left.time)
        .slice(KEPT_LOGS - 1)
        .map(entry => entry.log)) {
        try {
          rmSync(stale, { force: true })
        } catch {
          // A log still open on Windows stays until a later launch retires it.
        }
      }
      nextLog += 1
      return join(options.logDirectory, `${LOG_PREFIX}${Date.now().toString(36)}-${String(nextLog)}.log`)
    },
    readOutput: (log) => {
      try {
        return readFileSync(log, 'utf8')
      } catch {
        // A missing log means the child announced nothing this launch can read.
        return ''
      }
    },
    read: () => {
      try {
        return parseRecord(readFileSync(options.stateFile, 'utf8'))
      } catch {
        // An absent state file is the ordinary first launch.
        return undefined
      }
    },
    write: (record) => {
      mkdirSync(dirname(options.stateFile), { recursive: true })
      writeFileSync(options.stateFile, `${JSON.stringify(record)}\n`, { mode: 0o600 })
    },
    clear: () => {
      try {
        rmSync(options.stateFile, { force: true })
      } catch {
        // A record that cannot be removed only costs the next launch one extra spawn.
      }
    },
    exists: record => running(record.pid),
    alive: (record) => {
      if (!running(record.pid)) return false
      const command = commandOf(record.pid)
      // A process table this account cannot read leaves the pid as the only
      // signal; the record names one process this shell started, so the worst
      // case is a reused pid rather than a different tunnel.
      return command === undefined || matches(record, command, platform)
    },
    stop: (record) => {
      if (store.alive(record)) {
        try {
          process.kill(record.pid, 'SIGTERM')
        } catch {
          // A process that exits between the check and the signal is already stopped.
        }
      }
      store.clear()
      try {
        rmSync(record.log, { force: true })
      } catch {
        // The dying process may still hold the file on Windows; retirement handles it.
      }
    },
  }
  return store
}
