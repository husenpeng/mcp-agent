import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { createTunnelLeaseStore, type TunnelLeaseStore } from '../src/remote-tunnel-lease.ts'

const directories: string[] = []

interface Harness {
  readonly store: TunnelLeaseStore
  readonly state: string
  readonly logs: string
}

/** One store over a fresh directory, with the process checks replaced by a fake command table. */
function harness(command = ''): Harness {
  const directory = mkdtempSync(join(tmpdir(), 'tomato-tunnel-lease-'))
  directories.push(directory)
  const state = join(directory, 'remote-tunnel.json')
  const logs = join(directory, 'logs')
  return {
    store: createTunnelLeaseStore({ stateFile: state, logDirectory: logs, commandOf: () => command, platform: 'darwin' }),
    state,
    logs,
  }
}

afterEach(() => {
  while (directories.length > 0) rmSync(directories.pop()!, { recursive: true, force: true })
})

it('records, reads back, and forgets the detached process', () => {
  const { store, state } = harness()
  const record = { pid: 4_242, authority: '127.0.0.1:43110', log: '/tmp/cloudflared-1.log' }
  expect(store.read()).toBeUndefined()
  store.write(record)
  expect(store.read()).toEqual(record)
  expect(readFileSync(state, 'utf8')).toBe(`${JSON.stringify(record)}\n`)
  store.clear()
  expect(store.read()).toBeUndefined()
})

it.each([
  ['a truncated body', '{"pid":'],
  ['a pid that is not a process id', '{"pid":0,"authority":"127.0.0.1:43110","log":"/tmp/a.log"}'],
  ['a missing authority', '{"pid":4242,"log":"/tmp/a.log"}'],
  ['a missing log path', '{"pid":4242,"authority":"127.0.0.1:43110"}'],
  ['a non-object body', '[]'],
])('treats %s as no record', (_label, body) => {
  const { store, state } = harness()
  writeFileSync(state, body)
  expect(store.read()).toBeUndefined()
})

it('reserves a distinct log file inside its directory', () => {
  const { store, logs } = harness()
  const first = store.allocate()
  const second = store.allocate()
  expect(first.startsWith(`${logs}/cloudflared-`)).toBe(true)
  expect(second).not.toBe(first)
  expect(existsSync(logs)).toBe(true)
})

it('keeps only the newest log files beside the tunnel', () => {
  const { store, logs } = harness()
  mkdirSync(logs, { recursive: true })
  for (let index = 0; index < 8; index += 1) writeFileSync(join(logs, `cloudflared-test-${String(index)}.log`), '')
  store.allocate()
  // The reservation is the fifth kept file; cloudflared creates it when it starts.
  expect(readdirSync(logs)).toHaveLength(4)
})

it('reads the output a process wrote, and nothing for a missing file', () => {
  const { store, logs } = harness()
  const log = store.allocate()
  expect(store.readOutput(log)).toBe('')
  writeFileSync(log, 'INF |  https://fresh-address.trycloudflare.com  |\n')
  expect(store.readOutput(log)).toBe('INF |  https://fresh-address.trycloudflare.com  |\n')
  expect(store.readOutput(join(logs, 'absent.log'))).toBe('')
})

it('reports whether the recorded pid exists without proving ownership', () => {
  const { store } = harness('node something-else')
  expect(store.exists({ pid: process.pid, authority: '127.0.0.1:43110', log: '/tmp/a.log' })).toBe(true)
  expect(store.exists({ pid: 2_147_483_646, authority: '127.0.0.1:43110', log: '/tmp/a.log' })).toBe(false)
})

it('accepts a live cloudflared forwarding the recorded authority', () => {
  const { store } = harness('/opt/homebrew/bin/cloudflared tunnel --no-autoupdate --url http://127.0.0.1:43110 --http-host-header 127.0.0.1:43110')
  expect(store.alive({ pid: process.pid, authority: '127.0.0.1:43110', log: '/tmp/a.log' })).toBe(true)
})

it('accepts a live process whose platform reports only the image name', () => {
  const directory = mkdtempSync(join(tmpdir(), 'tomato-tunnel-lease-'))
  directories.push(directory)
  const store = createTunnelLeaseStore({
    stateFile: join(directory, 'remote-tunnel.json'),
    logDirectory: join(directory, 'logs'),
    commandOf: () => '"cloudflared.exe","4242","Console","1","20,000 K"',
    platform: 'win32',
  })
  expect(store.alive({ pid: process.pid, authority: '127.0.0.1:43110', log: '/tmp/a.log' })).toBe(true)
})

it('refuses a live process that is not the recorded tunnel', () => {
  const record = { pid: process.pid, authority: '127.0.0.1:43110', log: '/tmp/a.log' }
  expect(harness('node /Applications/Tomato AI.app/Contents/MacOS/Tomato AI').store.alive(record)).toBe(false)
  expect(harness('/opt/homebrew/bin/cloudflared tunnel --url http://127.0.0.1:3099').store.alive(record)).toBe(false)
})

it('refuses a pid whose process is gone', () => {
  const { store } = harness('/opt/homebrew/bin/cloudflared tunnel --url http://127.0.0.1:43110')
  expect(store.alive({ pid: 2_147_483_646, authority: '127.0.0.1:43110', log: '/tmp/a.log' })).toBe(false)
})

it('trusts the pid when this account cannot read the process table', () => {
  const directory = mkdtempSync(join(tmpdir(), 'tomato-tunnel-lease-'))
  directories.push(directory)
  const store = createTunnelLeaseStore({
    stateFile: join(directory, 'remote-tunnel.json'),
    logDirectory: join(directory, 'logs'),
    commandOf: () => undefined,
  })
  expect(store.alive({ pid: process.pid, authority: '127.0.0.1:43110', log: '/tmp/a.log' })).toBe(true)
})

it('forgets a record whose process is gone without signalling anything', () => {
  const { store } = harness()
  const log = store.allocate()
  const record = { pid: 2_147_483_646, authority: '127.0.0.1:43110', log }
  store.write(record)
  store.stop(record)
  expect(store.read()).toBeUndefined()
})

it('terminates the recorded process and forgets it', async () => {
  const { store } = harness('/opt/homebrew/bin/cloudflared tunnel --url http://127.0.0.1:43110')
  const log = store.allocate()
  writeFileSync(log, 'INF |  https://scripted-address.trycloudflare.com  |\n')
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1_000)'], { stdio: 'ignore' })
  const exited = new Promise(resolve => child.once('exit', resolve))
  if (child.pid === undefined) throw new Error('the dummy tunnel process did not start')
  const record = { pid: child.pid, authority: '127.0.0.1:43110', log }
  store.write(record)
  store.stop(record)
  await exited
  expect(store.read()).toBeUndefined()
  expect(existsSync(log)).toBe(false)
})
