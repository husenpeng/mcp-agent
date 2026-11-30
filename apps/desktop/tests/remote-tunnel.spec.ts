import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RemoteTunnel, type RemoteTunnelState, type TunnelChild } from '../src/remote-tunnel.ts'
import type { TunnelLeaseRecord, TunnelLeaseStore } from '../src/remote-tunnel-lease.ts'

class FakeChild extends EventEmitter implements TunnelChild {
  exitCode: number | null = null
  signalCode: NodeJS.Signals | null = null
  readonly signals: NodeJS.Signals[] = []
  readonly unref = vi.fn()

  constructor(readonly pid: number) {
    super()
  }

  kill(signal: NodeJS.Signals = 'SIGTERM'): boolean {
    this.signals.push(signal)
    this.signalCode = signal
    this.emit('exit', null, signal)
    return true
  }

  crash(code: number): void {
    this.exitCode = code
    this.emit('exit', code, null)
  }
}

class FakeLeases implements TunnelLeaseStore {
  record: TunnelLeaseRecord | undefined
  /** Log bodies the running processes have written so far, keyed by file path. */
  readonly logs = new Map<string, string>()
  /** Paths this launch reserved, oldest first. */
  readonly allocated: string[] = []
  /** Whether the recorded process is alive; adoption and liveness checks read it. */
  aliveResult = true
  readonly written: TunnelLeaseRecord[] = []
  readonly stopped: TunnelLeaseRecord[] = []

  allocate(): string {
    const log = `cloudflared-${String(this.allocated.length + 1)}.log`
    this.allocated.push(log)
    return log
  }

  readOutput(log: string): string {
    return this.logs.get(log) ?? ''
  }

  read(): TunnelLeaseRecord | undefined {
    return this.record
  }

  write(record: TunnelLeaseRecord): void {
    this.written.push(record)
    this.record = record
  }

  clear(): void {
    this.record = undefined
  }

  exists(): boolean {
    return this.aliveResult
  }

  alive(): boolean {
    return this.aliveResult
  }

  stop(record: TunnelLeaseRecord): void {
    this.stopped.push(record)
    this.clear()
  }
}

interface HarnessOptions {
  /** Leading spawns that fail as though the candidate binary were missing. */
  readonly binaryFails?: number
  readonly binaries?: readonly string[]
  readonly leases?: FakeLeases
}

function harness(options: HarnessOptions = {}) {
  const states: RemoteTunnelState[] = []
  const children: FakeChild[] = []
  const attempted: string[] = []
  const leases = options.leases ?? new FakeLeases()
  const tunnel = new RemoteTunnel({
    binaries: options.binaries ?? ['/opt/homebrew/bin/cloudflared'],
    target: () => ({ host: '127.0.0.1', port: 43_110 }),
    restartDelayMs: 1_000,
    pollIntervalMs: 100,
    leaseProbeMs: 500,
    leases,
    onChange: (state) => { states.push(state) },
    spawnProcess: (command: string) => {
      attempted.push(command)
      const child = new FakeChild(4_000 + children.length)
      children.push(child)
      if (children.length <= (options.binaryFails ?? 0)) queueMicrotask(() => { child.emit('error', Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' })) })
      return child
    },
  })
  return { tunnel, states, children, attempted, leases }
}

/**
 * Make the serving process announce its hostname, then let the supervisor read it.
 * @param leases - store holding the log bodies.
 * @param host - hostname the child announced.
 */
function announce(leases: FakeLeases, host: string): void {
  const log = leases.allocated.at(-1)
  if (log === undefined) throw new Error('no tunnel log was allocated')
  leases.logs.set(log, `INF |  https://${host}  |\n`)
  vi.advanceTimersByTime(100)
}

/**
 * Write a hostname into a log an earlier launch recorded.
 * @param leases - store holding the log bodies.
 * @param log - file the adopted process wrote.
 * @param host - hostname it announced.
 */
function announceIn(leases: FakeLeases, log: string, host: string): void {
  leases.logs.set(log, `INF |  https://${host}  |\n`)
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

it('reports offline until started, then announces the tunnel hostname', () => {
  const { tunnel, states, leases } = harness()
  expect(tunnel.state()).toEqual({ phase: 'off' })
  tunnel.start()
  expect(states.at(-1)).toEqual({ phase: 'starting' })
  announce(leases, 'calm-herself-dev-philosophy.trycloudflare.com')
  expect(states.at(-1)).toEqual({ phase: 'online', host: 'calm-herself-dev-philosophy.trycloudflare.com' })
  expect(tunnel.state().host).toBe('calm-herself-dev-philosophy.trycloudflare.com')
})

it('records the detached process and its loopback authority', () => {
  const { tunnel, children, leases } = harness()
  tunnel.start()
  expect(children[0]?.unref).toHaveBeenCalled()
  expect(leases.written).toEqual([{ pid: 4_000, authority: '127.0.0.1:43110', log: 'cloudflared-1.log' }])
})

it('stops the child, its record, and the timers when the user disables it', () => {
  const { tunnel, states, children, leases } = harness()
  tunnel.start()
  announce(leases, 'sizes-wendy-spoken-subscribers.trycloudflare.com')
  tunnel.stop()
  expect(children[0]?.signals).toEqual(['SIGTERM'])
  expect(leases.stopped).toEqual([{ pid: 4_000, authority: '127.0.0.1:43110', log: 'cloudflared-1.log' }])
  expect(leases.record).toBeUndefined()
  expect(states.at(-1)).toEqual({ phase: 'off' })
  vi.advanceTimersByTime(10_000)
  expect(children).toHaveLength(1)
})

it('restarts a tunnel that exited on its own', () => {
  const { tunnel, states, children, leases } = harness()
  tunnel.start()
  children[0]?.crash(1)
  expect(states.at(-1)).toEqual({ phase: 'failed', message: 'cloudflared exited with code 1' })
  expect(leases.record).toBeUndefined()
  vi.advanceTimersByTime(1_000)
  expect(children).toHaveLength(2)
  expect(states.at(-1)).toEqual({ phase: 'starting' })
})

it('reports a missing binary with an actionable message and keeps retrying', async () => {
  const { tunnel, states, children } = harness({ binaryFails: Number.POSITIVE_INFINITY })
  tunnel.start()
  await vi.waitFor(() => {
    expect(states.at(-1)).toEqual({ phase: 'failed', message: 'cloudflared was not found; install it (brew install cloudflared) and start the tunnel again' })
    vi.advanceTimersByTime(1_000)
    expect(children.length).toBeGreaterThan(1)
  })
})

it('reports when the Host is not running yet', () => {
  const states: RemoteTunnelState[] = []
  const tunnel = new RemoteTunnel({
    binaries: ['cloudflared'],
    target: () => undefined,
    leases: new FakeLeases(),
    onChange: (state) => { states.push(state) },
    spawnProcess: () => { throw new Error('must not spawn without a Host') },
  })
  tunnel.start()
  expect(states.at(-1)).toEqual({ phase: 'failed', message: 'the Desktop Host is not running yet' })
})

it('reports a log file that cannot be created', () => {
  const states: RemoteTunnelState[] = []
  const leases = new FakeLeases()
  leases.allocate = () => { throw new Error('no space left on device') }
  const tunnel = new RemoteTunnel({
    binaries: ['cloudflared'],
    target: () => ({ host: '127.0.0.1', port: 43_110 }),
    leases,
    onChange: (state) => { states.push(state) },
    spawnProcess: () => { throw new Error('must not spawn without a log') },
  })
  tunnel.start()
  expect(states.at(-1)).toEqual({ phase: 'failed', message: 'the tunnel log could not be created: no space left on device' })
})

it('tries the next conventional location when the first candidate is missing', async () => {
  const { tunnel, states, children, attempted, leases } = harness({
    binaries: ['cloudflared', '/opt/homebrew/bin/cloudflared'],
    binaryFails: 1,
  })
  tunnel.start()
  await vi.waitFor(() => { expect(attempted).toHaveLength(2) })
  expect(attempted[1]).toBe('/opt/homebrew/bin/cloudflared')
  announce(leases, 'fallback-candidate.trycloudflare.com')
  expect(states.at(-1)).toEqual({ phase: 'online', host: 'fallback-candidate.trycloudflare.com' })
  expect(children).toHaveLength(2)
})

it('adopts the tunnel an earlier launch left running instead of starting a second one', () => {
  const leases = new FakeLeases()
  leases.record = { pid: 4_242, authority: '127.0.0.1:43110', log: 'cloudflared-adopted.log' }
  announceIn(leases, 'cloudflared-adopted.log', 'adopted-address.trycloudflare.com')
  const { tunnel, states, children } = harness({ leases })
  tunnel.start()
  expect(states.at(-1)).toEqual({ phase: 'online', host: 'adopted-address.trycloudflare.com' })
  expect(children).toHaveLength(0)
  expect(leases.allocated).toHaveLength(0)
})

it('replaces an adopted tunnel once it stops, announcing a new address', () => {
  const leases = new FakeLeases()
  leases.record = { pid: 4_242, authority: '127.0.0.1:43110', log: 'cloudflared-adopted.log' }
  announceIn(leases, 'cloudflared-adopted.log', 'adopted-address.trycloudflare.com')
  const { tunnel, states, children } = harness({ leases })
  tunnel.start()
  leases.aliveResult = false
  vi.advanceTimersByTime(500)
  expect(states.at(-1)).toEqual({ phase: 'failed', message: 'the adopted tunnel stopped; starting a new one' })
  expect(children).toHaveLength(0)
  vi.advanceTimersByTime(1_000)
  expect(children).toHaveLength(1)
  announce(leases, 'replacement-address.trycloudflare.com')
  expect(states.at(-1)).toEqual({ phase: 'online', host: 'replacement-address.trycloudflare.com' })
})

it('resumes a matching tunnel without starting one', () => {
  const leases = new FakeLeases()
  leases.record = { pid: 4_242, authority: '127.0.0.1:43110', log: 'cloudflared-adopted.log' }
  announceIn(leases, 'cloudflared-adopted.log', 'resumed-address.trycloudflare.com')
  const { tunnel, states, children } = harness({ leases })
  tunnel.resume()
  expect(states.at(-1)).toEqual({ phase: 'online', host: 'resumed-address.trycloudflare.com' })
  expect(children).toHaveLength(0)
})

it('resumes nothing when no tunnel survived and the user did not enable one', () => {
  const { tunnel, states, children } = harness()
  tunnel.resume()
  expect(states).toEqual([])
  expect(children).toHaveLength(0)
})

it('drops a recorded tunnel whose process is gone and starts a new one', () => {
  const leases = new FakeLeases()
  leases.record = { pid: 4_242, authority: '127.0.0.1:43110', log: 'cloudflared-adopted.log' }
  leases.aliveResult = false
  const { tunnel, children, leases: store } = harness({ leases })
  tunnel.start()
  expect(store.stopped).toEqual([{ pid: 4_242, authority: '127.0.0.1:43110', log: 'cloudflared-adopted.log' }])
  expect(children).toHaveLength(1)
})

it('drops a recorded tunnel that forwards another authority', () => {
  const leases = new FakeLeases()
  leases.record = { pid: 4_242, authority: '127.0.0.1:3099', log: 'cloudflared-adopted.log' }
  const { tunnel, children, leases: store } = harness({ leases })
  tunnel.start()
  expect(store.stopped).toEqual([{ pid: 4_242, authority: '127.0.0.1:3099', log: 'cloudflared-adopted.log' }])
  expect(children).toHaveLength(1)
})

it('drops a recorded tunnel that announced no hostname', () => {
  const leases = new FakeLeases()
  leases.record = { pid: 4_242, authority: '127.0.0.1:43110', log: 'cloudflared-adopted.log' }
  const { tunnel, children, leases: store } = harness({ leases })
  tunnel.start()
  expect(store.stopped).toEqual([{ pid: 4_242, authority: '127.0.0.1:43110', log: 'cloudflared-adopted.log' }])
  expect(children).toHaveLength(1)
})

it('drops a recorded tunnel before resuming when its announced hostname is unreadable', () => {
  const leases = new FakeLeases()
  leases.record = { pid: 4_242, authority: '127.0.0.1:43110', log: 'cloudflared-adopted.log' }
  const { tunnel, children, leases: store } = harness({ leases })
  tunnel.resume()
  expect(store.stopped).toEqual([{ pid: 4_242, authority: '127.0.0.1:43110', log: 'cloudflared-adopted.log' }])
  expect(children).toHaveLength(0)
})
