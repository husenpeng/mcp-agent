/**
 * Supervises the Cloudflare quick tunnel that lets a phone reach this Desktop Host.
 *
 * The tunnel is opt-in through `remote.tunnel` in the shell settings. It targets
 * the Host's own loopback listener, which the connection fence already trusts, so
 * cloudflared is started with `--http-host-header` naming that authority and no
 * `--trusted-host` value is needed here.
 *
 * TryCloudflare hands every cloudflared process a new random hostname, so the
 * child is spawned detached, writes its own `--logfile`, and outlives the
 * application: that process is what owns the address a paired phone keeps
 * opening. A later launch adopts the recorded process through
 * {@link TunnelLeaseStore} rather than starting a second tunnel, and replaces it
 * — after a short delay — only when it has actually stopped while the user still
 * has the tunnel enabled.
 */
import { spawn, type SpawnOptions } from 'node:child_process'
import type { TunnelLeaseRecord, TunnelLeaseStore } from './remote-tunnel-lease.ts'

/** Tunnel lifecycle as the settings page renders it. */
export interface RemoteTunnelState {
  /** `off` before the first start and after a user stop. */
  readonly phase: 'off' | 'starting' | 'online' | 'failed'
  /** Bare authority of the quick tunnel, present once `online`. */
  readonly host?: string
  /** Operator-facing failure text; never carries the launch token. */
  readonly message?: string
}

/**
 * The child-process surface this supervisor uses. A real `ChildProcess` satisfies
 * it; tests supply a fake driven by their own event source.
 */
export interface TunnelChild {
  readonly pid?: number | undefined
  readonly exitCode: number | null
  readonly signalCode: NodeJS.Signals | null
  once(event: 'error', listener: (error: NodeJS.ErrnoException) => void): this
  once(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): this
  kill(signal?: NodeJS.Signals): boolean
  /** Detach the parent's handle so the application can exit without the child. */
  unref?: () => void
}

/** Loopback listener the tunnel forwards to. */
export interface RemoteTunnelTarget {
  /** Address literal the Host bound. */
  readonly host: string
  /** Port the Host listened on. */
  readonly port: number
}

/** Construction inputs and test seams. */
export interface RemoteTunnelOptions {
  /**
   * `cloudflared` candidates in order. A missing executable advances to the next
   * one, so a packaged application without the Homebrew PATH still finds a
   * user-installed binary at a conventional location.
   */
  readonly binaries: readonly string[]
  /** Reads the current Host listener, or undefined while the Host is not running. */
  readonly target: () => RemoteTunnelTarget | undefined
  /** Receives every state change. */
  readonly onChange: (state: RemoteTunnelState) => void
  /** State file and process checks of the tunnel a previous launch left running. */
  readonly leases: TunnelLeaseStore
  /** Delay before restarting a tunnel that stopped on its own. Default: 5000 ms. */
  readonly restartDelayMs?: number
  /** Interval between reads of the log a freshly started child announces into. Default: 150 ms. */
  readonly pollIntervalMs?: number
  /** Interval between liveness checks of an adopted process. Default: 5000 ms. */
  readonly leaseProbeMs?: number
  /** Process factory; tests substitute a fake child. */
  readonly spawnProcess?: (command: string, args: readonly string[], options: SpawnOptions) => TunnelChild
}

/** Matches the quick-tunnel hostname cloudflared prints on startup. */
const TUNNEL_ROUTE = /https:\/\/([a-z0-9-]+\.trycloudflare\.com)/gu

const DEFAULT_RESTART_DELAY_MS = 5_000
const DEFAULT_POLL_INTERVAL_MS = 150
const DEFAULT_LEASE_PROBE_MS = 5_000

/**
 * Start one cloudflared quick tunnel.
 * @param command - executable name or path.
 * @param args - arguments after the executable.
 * @param options - Node spawn options for the child.
 * @returns the running child as the supervisor's minimal surface.
 */
function launchCloudflared(command: string, args: readonly string[], options: SpawnOptions): TunnelChild {
  return spawn(command, [...args], options)
}

/** One supervised quick tunnel; never more than one process at a time. */
export class RemoteTunnel {
  private child: TunnelChild | undefined
  private adopted: TunnelLeaseRecord | undefined
  private restart: ReturnType<typeof setTimeout> | undefined
  private poll: ReturnType<typeof setInterval> | undefined
  private watch: ReturnType<typeof setInterval> | undefined
  private candidate = 0
  private enabled = false
  private current: RemoteTunnelState = { phase: 'off' }

  /** @param options - binary, Host target, change sink, lease store, and test seams. */
  constructor(private readonly options: RemoteTunnelOptions) {}

  /** @returns the last published state. */
  state(): RemoteTunnelState {
    return this.current
  }

  /** Enable the tunnel and start the first attempt; a second call changes nothing. */
  start(): void {
    this.enabled = true
    if (this.child !== undefined || this.adopted !== undefined || this.restart !== undefined) return
    this.begin()
  }

  /**
   * Take over the tunnel a previous launch left running, without starting one.
   *
   * The application keeps the process alive across its own restarts, so the
   * launch that follows must report that tunnel instead of showing `off` while a
   * public address is still serving, and must never leave a second quick tunnel
   * running beside it.
   */
  resume(): void {
    if (this.enabled) return
    const lease = this.options.leases.read()
    if (lease === undefined) return
    const target = this.options.target()
    const authority = target === undefined ? undefined : `${target.host}:${String(target.port)}`
    if (authority === undefined || lease.authority !== authority
      || !this.options.leases.alive(lease) || this.announcedHost(lease.log) === undefined) {
      this.options.leases.stop(lease)
      return
    }
    this.enabled = true
    this.begin()
  }

  /** Disable the tunnel, cancel its timers, and stop whichever process serves it. */
  stop(): void {
    this.enabled = false
    this.clearTimers()
    this.adopted = undefined
    this.endChild()
    const lease = this.options.leases.read()
    if (lease !== undefined) this.options.leases.stop(lease)
    this.publish({ phase: 'off' })
  }

  private begin(): void {
    // One quick tunnel at a time: a restart timer or a duplicate start must not
    // hand out a second public hostname while the first is still serving.
    if (this.child !== undefined || this.adopted !== undefined) return
    const target = this.options.target()
    if (target === undefined) {
      this.publish({ phase: 'failed', message: 'the Desktop Host is not running yet' })
      this.scheduleRestart()
      return
    }
    const authority = `${target.host}:${String(target.port)}`
    const lease = this.options.leases.read()
    if (lease !== undefined) {
      if (lease.authority === authority && this.options.leases.alive(lease)) {
        const host = this.announcedHost(lease.log)
        if (host !== undefined) {
          this.adopt(lease, host)
          return
        }
      }
      this.options.leases.stop(lease)
    }
    this.publish({ phase: 'starting' })
    this.spawnTunnel(authority)
  }

  /**
   * Start cloudflared with its output on disk, so the hostname it announces
   * stays readable by the next launch after this application exits.
   * @param authority - loopback authority the tunnel forwards to.
   */
  private spawnTunnel(authority: string): void {
    const spawnProcess = this.options.spawnProcess ?? launchCloudflared
    const binary = this.options.binaries[Math.min(this.candidate, this.options.binaries.length - 1)]
    if (binary === undefined) {
      this.fail('no cloudflared location is configured')
      return
    }
    let log: string
    try {
      log = this.options.leases.allocate()
    } catch (error) {
      this.fail(`the tunnel log could not be created: ${error instanceof Error ? error.message : String(error)}`)
      return
    }
    const child = spawnProcess(binary, [
      'tunnel', '--no-autoupdate', '--url', `http://${authority}`,
      // cloudflared forwards its own public hostname as the Host header, which
      // the Connection fence refuses; the loopback authority is the one it trusts.
      '--http-host-header', authority,
      // The process logs its own banner, and stops on a signal without the
      // default half-minute grace once the phone link is being taken down.
      '--logfile', log, '--grace-period', '5s',
    ], { stdio: 'ignore', detached: true })
    child.unref?.()
    this.child = child
    if (child.pid !== undefined) this.options.leases.write({ pid: child.pid, authority, log })
    child.once('error', (error: NodeJS.ErrnoException) => {
      if (this.child !== child) return
      this.child = undefined
      this.clearPoll()
      this.options.leases.clear()
      if (error.code === 'ENOENT' && this.candidate < this.options.binaries.length - 1) {
        this.candidate += 1
        this.begin()
        return
      }
      this.fail(error.code === 'ENOENT'
        ? 'cloudflared was not found; install it (brew install cloudflared) and start the tunnel again'
        : `the tunnel could not start: ${error.message}`)
    })
    child.once('exit', (code, signal) => {
      if (this.child !== child) return
      this.child = undefined
      this.clearPoll()
      this.options.leases.clear()
      if (!this.enabled) return
      this.fail(signal === null
        ? `cloudflared exited with code ${String(code)}`
        : `cloudflared exited on ${signal}`)
    })
    this.poll = setInterval(() => {
      const host = this.announcedHost(log)
      if (host === undefined) return
      this.clearPoll()
      if (this.enabled) this.publish({ phase: 'online', host })
    }, this.options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS)
  }

  /**
   * Report a process left running by an earlier launch and watch it until it stops.
   * @param lease - the recorded process.
   * @param host - the hostname it announced when it started.
   */
  private adopt(lease: TunnelLeaseRecord, host: string): void {
    this.adopted = lease
    this.publish({ phase: 'online', host })
    this.watch = setInterval(() => {
      if (!this.enabled || this.adopted !== lease) return
      // A cheap existence probe: ownership was proven when this process was adopted.
      if (this.options.leases.exists(lease)) return
      this.adopted = undefined
      this.clearWatch()
      this.options.leases.clear()
      this.fail('the adopted tunnel stopped; starting a new one')
    }, this.options.leaseProbeMs ?? DEFAULT_LEASE_PROBE_MS)
  }

  /**
   * Read the last quick-tunnel hostname a process announced.
   * @param log - the log file that process writes.
   * @returns its bare hostname, or undefined before it has logged one.
   */
  private announcedHost(log: string): string | undefined {
    let host: string | undefined
    for (const match of this.options.leases.readOutput(log).matchAll(TUNNEL_ROUTE)) host = match[1]
    return host
  }

  /** Publish a failure and schedule the retry that keeps a long-lived link alive. */
  private fail(message: string): void {
    this.publish({ phase: 'failed', message })
    this.scheduleRestart()
  }

  private scheduleRestart(): void {
    if (!this.enabled || this.restart !== undefined) return
    this.restart = setTimeout(() => {
      this.restart = undefined
      if (this.enabled) this.begin()
    }, this.options.restartDelayMs ?? DEFAULT_RESTART_DELAY_MS)
  }

  private clearTimers(): void {
    this.clearPoll()
    this.clearWatch()
    if (this.restart !== undefined) clearTimeout(this.restart)
    this.restart = undefined
  }

  private clearPoll(): void {
    if (this.poll === undefined) return
    clearInterval(this.poll)
    this.poll = undefined
  }

  private clearWatch(): void {
    if (this.watch === undefined) return
    clearInterval(this.watch)
    this.watch = undefined
  }

  private endChild(): void {
    const child = this.child
    this.child = undefined
    if (child === undefined) return
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
  }

  private publish(state: RemoteTunnelState): void {
    this.current = state
    this.options.onChange(state)
  }
}
