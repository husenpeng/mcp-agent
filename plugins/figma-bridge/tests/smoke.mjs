#!/usr/bin/env node
/**
 * End-to-end smoke for the figma bridge: a fake Figma plugin speaks the envelope over
 * WebSocket while an MCP client drives the relay over stdio. No Figma app is involved.
 *
 * Run: node plugins/figma-bridge/tests/smoke.mjs
 */

import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const relayPath = path.join(here, '..', 'relay.mjs')
const token = 'smoke-token-0123456789abcdef'
const OP_TIMEOUT_MS = 300
const CANCEL_GRACE_MS = 1500
const HEARTBEAT_MS = 200
const PROBE_TIMEOUT_MS = 200
const RECONNECT_WAIT_MS = 400
const PROBE_FRESH_MS = 50

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'figma-bridge-smoke-'))
const tokenFile = path.join(scratch, 'token')
fs.writeFileSync(tokenFile, `${token}\n`, { mode: 0o600 })

const child = spawn(process.execPath, [relayPath], {
  env: {
    ...process.env,
    FIGMA_BRIDGE_PORT: '0',
    FIGMA_BRIDGE_TOKEN_FILE: tokenFile,
    FIGMA_BRIDGE_OP_TIMEOUT_MS: String(OP_TIMEOUT_MS),
    FIGMA_BRIDGE_CANCEL_GRACE_MS: String(CANCEL_GRACE_MS),
    FIGMA_BRIDGE_HEARTBEAT_MS: String(HEARTBEAT_MS),
    FIGMA_BRIDGE_PROBE_TIMEOUT_MS: String(PROBE_TIMEOUT_MS),
    FIGMA_BRIDGE_RECONNECT_WAIT_MS: String(RECONNECT_WAIT_MS),
    FIGMA_BRIDGE_PROBE_FRESH_MS: String(PROBE_FRESH_MS),
    FIGMA_BRIDGE_DS_SNAPSHOT: path.join(scratch, 'no-such-snapshot.json'),
  },
  stdio: ['pipe', 'pipe', 'pipe'],
})

const failures = []
/**
 * Record one assertion.
 * @param {boolean} condition - assertion result.
 * @param {string} label - what was checked.
 */
function check(condition, label) {
  if (condition) {
    process.stdout.write(`PASS ${label}\n`)
  } else {
    failures.push(label)
    process.stdout.write(`FAIL ${label}\n`)
  }
}

/** Every stderr line the relay wrote, for assertions on its diagnostics. */
const stderrLines = []

/**
 * Wait for a stderr line matching a pattern.
 * @param {RegExp} pattern - line pattern.
 * @returns {Promise<RegExpMatchArray>} match of the first line that hits.
 */
function waitForStderr(pattern) {
  const seen = stderrLines.find((line) => pattern.test(line))
  if (seen) return Promise.resolve(seen.match(pattern))
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`timed out waiting for ${pattern}`)), 6000)
    const probe = setInterval(() => {
      const line = stderrLines.find((entry) => pattern.test(entry))
      if (!line) return
      clearTimeout(timeout)
      clearInterval(probe)
      resolve(line.match(pattern))
    }, 20)
  })
}

readline.createInterface({ input: child.stderr }).on('line', (line) => {
  stderrLines.push(line)
  if (process.env.SMOKE_DEBUG) process.stdout.write(`[relay] ${line}\n`)
})

/** Minimal MCP client over the relay's stdio. */
const mcp = {
  id: 0,
  waiting: new Map(),
  /**
   * Send one JSON-RPC request and await its response.
   * @param {string} method - MCP method.
   * @param {object} params - request params.
   * @returns {Promise<object>} JSON-RPC result.
   */
  call(method, params) {
    const id = this.id++
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`MCP ${method} timed out`)), 8000)
      this.waiting.set(id, { resolve, reject, timeout })
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    })
  },
}

readline.createInterface({ input: child.stdout }).on('line', (line) => {
  let message
  try {
    message = JSON.parse(line)
  } catch {
    return
  }
  const waiter = mcp.waiting.get(message.id)
  if (!waiter) return
  mcp.waiting.delete(message.id)
  clearTimeout(waiter.timeout)
  waiter.resolve(message.result ?? message.error)
})

/**
 * Invoke one MCP tool.
 * @param {string} name - tool name.
 * @param {object} args - tool arguments.
 * @returns {Promise<{isError: boolean, text: string, content: object[]}>} decoded payload.
 */
async function tool(name, args) {
  const response = await mcp.call('tools/call', { name, arguments: args })
  return { isError: response.isError === true, text: response.content[0].text, content: response.content }
}

/**
 * Sleep.
 * @param {number} ms - milliseconds.
 * @returns {Promise<void>} resolves after the delay.
 */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Encode one masked client text frame.
 * @param {string} text - payload.
 * @returns {Buffer} frame bytes.
 */
function clientFrame(text) {
  const payload = Buffer.from(text, 'utf8')
  const mask = randomBytes(4)
  const header = payload.length < 126
    ? Buffer.from([0x81, 0x80 | payload.length])
    : Buffer.concat([Buffer.from([0x81, 0x80 | 126]), (() => { const b = Buffer.alloc(2); b.writeUInt16BE(payload.length); return b })()])
  const masked = Buffer.from(payload)
  for (let index = 0; index < masked.length; index++) masked[index] ^= mask[index % 4]
  return Buffer.concat([header, mask, masked])
}

/**
 * Open a raw socket that completes the WebSocket handshake and sends one hello, then never
 * answers another frame: a plugin whose iframe died without closing the socket.
 * @param {number} port - relay port.
 * @returns {Promise<{socket: net.Socket, closed: Promise<void>}>} the silent connection.
 */
function silentHello(port) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1')
    const key = randomBytes(16).toString('base64')
    let buffer = Buffer.alloc(0)
    socket.on('error', reject)
    socket.on('connect', () => {
      socket.write([
        'GET / HTTP/1.1',
        'Host: localhost',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Key: ${key}`,
        'Sec-WebSocket-Version: 13',
        '',
        '',
      ].join('\r\n'))
    })
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk])
      if (!buffer.toString('utf8').includes('\r\n\r\n')) return
      socket.removeAllListeners('data')
      socket.removeAllListeners('error')
      socket.write(clientFrame(JSON.stringify({
        v: 1, id: 'hello-raw', op: 'hello', args: { token, protocol: 1, pluginVersion: 'raw' },
      })))
      const closed = new Promise((done) => socket.on('close', () => done()))
      socket.resume()
      resolve({ socket, closed })
    })
  })
}

/** Fake plugin: answers ops with canned results and holds the ops the timeout scenarios name. */
const fake = {
  socket: null,
  createdCalls: 0,
  fileName: 'Tomato design system',
  cancels: [],
  received: [],
  held: new Map(),
  ackDelayMs: 300,
  /** When true the fake stops answering, including probes: a wedged plugin main thread. */
  muted: false,
  /** When true the fake answers probes the way a plugin build older than the probe does. */
  legacyProbe: false,
  /**
   * Open the socket and complete the hello handshake.
   * @param {string} url - relay WebSocket URL.
   * @param {string} presentedToken - token to present.
   * @returns {Promise<void>} resolves after the relay accepts the hello.
   */
  connect(url, presentedToken) {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url)
      this.socket = socket
      const timeout = setTimeout(() => reject(new Error('hello timed out')), 5000)
      socket.addEventListener('open', () => {
        socket.send(JSON.stringify({
          v: 1,
          id: 'hello-1',
          op: 'hello',
          args: { token: presentedToken, protocol: 1, pluginVersion: 'smoke' },
        }))
      })
      socket.addEventListener('message', (event) => {
        const message = JSON.parse(event.data)
        if (message.id === 'hello-1') {
          clearTimeout(timeout)
          if (message.ok) resolve()
          else reject(new Error(`hello rejected: ${message.error?.message}`))
          return
        }
        if (!message.op) return
        this.received.push(message)
        const reply = this.route(message)
        if (!reply) return
        reply.then((result) => socket.send(JSON.stringify({ v: 1, id: message.id, ...result })))
      })
      socket.addEventListener('close', (event) => {
        if (event.code === 4401 || event.code === 4409) reject(new Error(`closed ${event.code}`))
      })
    })
  },
  /**
   * Decide how one op is answered.
   * @param {object} message - envelope request.
   * @returns {Promise<object> | null} a reply body, or null for an op the fake holds.
   */
  route(message) {
    if (message.op === 'probe') {
      if (this.muted) return null
      if (this.legacyProbe) {
        return Promise.resolve({ ok: false, error: { code: 'INTERNAL', message: 'Unknown op probe' } })
      }
      return Promise.resolve({ ok: true, result: { pong: Date.now() } })
    }
    if (message.op === 'cancel') {
      this.cancels.push(message.args.id)
      if (this.held.delete(message.args.id)) {
        // Acknowledge only after a visible delay, so the relay's queue order is observable.
        sleep(this.ackDelayMs).then(() => this.socket.send(JSON.stringify({
          v: 1, id: message.args.id, ok: false, error: { code: 'CANCELLED', message: 'cancelled' },
        })))
      }
      return null
    }
    if (message.op === 'file.bind') return Promise.resolve({ ok: true, result: { fileKey: 'file-key', fileName: this.fileName, currentPageId: '0:1', pages: [] } })
    if (message.op === 'page.create') return Promise.resolve({ ok: true, result: { pageId: '1:2', name: message.args.name } })
    if (message.op === 'node.create') {
      const name = message.args.spec?.name
      if (name === 'HoldUntilCancelled') {
        // Held until the relay cancels it.
        this.held.set(message.id, true)
        return null
      }
      if (name === 'NeverAcknowledge') return null
      if (name === 'LateSuccess') {
        return sleep(OP_TIMEOUT_MS + 250).then(() => ({ ok: true, result: { rootId: '1:3', rootIds: ['1:3'], created: [{ path: '/', nodeId: '1:3' }] } }))
      }
      this.createdCalls++
      const trees = Array.isArray(message.args.spec) ? message.args.spec : [message.args.spec]
      return Promise.resolve({
        ok: true,
        result: {
          rootId: '1:3',
          rootIds: trees.map((_, index) => `1:${3 + index}`),
          created: trees.map((tree, index) => ({ path: `/${index}`, nodeId: `1:${3 + index}` })),
          specShape: Array.isArray(message.args.spec) ? 'array' : 'object',
        },
      })
    }
    if (message.op === 'node.update') return Promise.resolve({ ok: true, result: { updated: message.args.nodeIds, warnings: [] } })
    if (message.op === 'node.patch') return Promise.resolve({ ok: true, result: { updated: message.args.patches.map((entry) => entry.nodeId), missing: [], warnings: [] } })
    if (message.op === 'node.delete') return Promise.resolve({ ok: true, result: { deleted: message.args.nodeIds, missing: [] } })
    if (message.op === 'node.read') return Promise.resolve({ ok: true, result: { roots: [{ id: message.args.nodeIds[0], children: 0 }], truncated: false, depth: message.args.depth } })
    if (message.op === 'node.export') return Promise.resolve({ ok: true, result: { exports: [{ nodeId: '1:3', name: 'A', width: 1440, height: 900 }], images: [{ mimeType: 'image/png', data: 'aGVsbG8=' }] } })
    if (message.op === 'design.system') return Promise.resolve({ ok: true, result: { echo: message.args } })
    if (message.op === 'variable.upsert') return Promise.resolve({ ok: true, result: { tmpIdToId: { c1: 'VariableCollectionId:1:2' }, created: 1, updated: 0 } })
    return Promise.resolve({ ok: true, result: {} })
  },
}

try {
  const listening = await waitForStderr(/listening on ws:\/\/localhost:(\d+)/)
  const port = Number(listening[1])
  const url = `ws://localhost:${port}`
  await waitForStderr(new RegExp(`op timeout ${OP_TIMEOUT_MS} ms, cancel grace ${CANCEL_GRACE_MS} ms, heartbeat ${HEARTBEAT_MS} ms`))
  check(true, 'the relay reports its resolved op timeout')

  const bad = new WebSocket(url)
  const badOutcome = await new Promise((resolve) => {
    bad.addEventListener('open', () => {
      bad.send(JSON.stringify({ v: 1, id: 'hello-bad', op: 'hello', args: { token: 'wrong', protocol: 1 } }))
    })
    bad.addEventListener('close', (event) => resolve(event.code))
    bad.addEventListener('message', () => resolve('accepted'))
    setTimeout(() => resolve('timeout'), 3000)
  })
  check(badOutcome === 4401, 'rejects a bad token with close code 4401')

  const unbound = await tool('figma_file_bind', {})
  check(unbound.isError && unbound.text.startsWith('PLUGIN_DISCONNECTED'), 'an op with no plugin fails at once with PLUGIN_DISCONNECTED')

  await fake.connect(url, token)

  const second = await new Promise((resolve) => {
    const probe = new WebSocket(url)
    probe.addEventListener('open', () => {
      probe.send(JSON.stringify({ v: 1, id: 'hello-2', op: 'hello', args: { token, protocol: 1, pluginVersion: 'smoke' } }))
    })
    probe.addEventListener('close', (event) => resolve(event.code))
    probe.addEventListener('message', () => resolve('accepted'))
    setTimeout(() => resolve('timeout'), 3000)
  })
  check(second === 4409, 'a second live plugin is refused with close code 4409')

  const init = await mcp.call('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'smoke', version: '0' },
  })
  check(init?.serverInfo?.name === 'figma-bridge', 'MCP initialize names the server')

  const list = await mcp.call('tools/list', {})
  const names = (list?.tools ?? []).map((item) => item.name)
  check(names.length === 11, 'MCP lists eleven tools')
  check(['figma_design_system', 'figma_nodes_read', 'figma_export', 'figma_node_patch', 'figma_ds_snapshot'].every((name) => names.includes(name)), 'tools/list includes the design-system, snapshot, read, export, and patch tools')
  check((list?.tools ?? []).find((item) => item.name === 'figma_node_create')?.description.includes('INSTANCE nodes take componentId'), 'the create description documents instance references')

  const bound = await tool('figma_file_bind', {})
  check(JSON.parse(bound.text).fileKey === 'file-key', 'figma_file_bind returns the file key')

  const page = await tool('figma_page_create', { name: 'Design' })
  check(JSON.parse(page.text).pageId === '1:2', 'figma_page_create returns a page id')

  const created = await tool('figma_node_create', {
    parentId: '0:1', spec: { type: 'FRAME', name: 'Hero', fill: 'none' }, idempotencyKey: 'k1',
  })
  check(JSON.parse(created.text).rootId === '1:3', 'figma_node_create returns the root id')

  await tool('figma_node_create', {
    parentId: '0:1', spec: { type: 'FRAME', name: 'Hero', fill: 'none' }, idempotencyKey: 'k1',
  })
  check(fake.createdCalls === 1, 'a replayed idempotencyKey does not reach the plugin again')

  const siblings = await tool('figma_node_create', {
    parentId: '0:1', spec: [{ type: 'FRAME', name: 'A', fill: 'none' }, { type: 'FRAME', name: 'B', fill: 'none' }],
  })
  check(JSON.parse(siblings.text).rootIds.length === 2 && JSON.parse(siblings.text).specShape === 'array', 'an array of specs becomes sibling roots in one op')

  const blockedHex = await tool('figma_node_update', { nodeIds: ['1:3', '1:4'], props: { fill: '#FF0000' } })
  check(blockedHex.isError && blockedHex.text.startsWith('PREFLIGHT'), 'strict preflight rejects literal hex colors before the plugin is called')

  fake.fileName = 'TOMATO AI NEW'
  const wrongFile = await tool('figma_node_update', { nodeId: '1:3', props: { radius: 8 } })
  check(wrongFile.isError && wrongFile.text.startsWith('PREFLIGHT') && wrongFile.text.includes('PROJECT_FILE_MISMATCH'), 'a write is refused when the bound file is not the locked working main file')
  fake.fileName = 'Tomato design system'
  const rightFile = await tool('figma_node_update', { nodeId: '1:3', props: { radius: 8 } })
  check(!rightFile.isError, 'the same write is allowed again once the bound file is the locked working main file')

  const patched = await tool('figma_node_update', { nodeIds: ['1:3', '1:4'], props: { fill: 'var:p/color/red' } })
  check(JSON.parse(patched.text).updated.length === 2, 'figma_node_update applies one token-bound patch to many nodes')

  const inserted = await tool('figma_node_create', { parentId: '0:1', insertIndex: 1, spec: { type: 'FRAME', name: 'Inserted', fill: 'none' } })
  const createCalls = fake.received.filter((message) => message.op === 'node.create')
  check(!inserted.isError && createCalls[createCalls.length - 1]?.args.insertIndex === 1, 'figma_node_create forwards insertIndex to the plugin')

  const distinct = await tool('figma_node_patch', {
    patches: [
      { nodeId: '1:3', props: { name: 'Renamed', radius: 8 } },
      { nodeId: '1:4', props: { swapComponentId: '2:1', componentProperties: { Label: '发布' } } },
    ],
  })
  const patchCalls = fake.received.filter((message) => message.op === 'node.patch')
  check(!distinct.isError && JSON.parse(distinct.text).updated.length === 2, 'figma_node_patch applies distinct patches in one op')
  check(patchCalls[0]?.args.patches[0].props.name === 'Renamed' && patchCalls[0]?.args.patches[1].props.swapComponentId === '2:1', 'figma_node_patch forwards per-node props unchanged')

  const imageUpdate = await tool('figma_node_update', {
    nodeId: '1:4',
    props: { imageFill: { image: 'data:image/png;base64,aGVsbG8=', scaleMode: 'FIT' } },
  })
  const imageCalls = fake.received.filter((message) => message.op === 'node.update')
  const imageProps = imageCalls[imageCalls.length - 1]?.args.props.imageFill
  check(!imageUpdate.isError && imageProps?.base64 === 'aGVsbG8=' && imageProps?.mimeType === 'image/png' && imageProps?.scaleMode === 'FIT', 'imageFill data URI is materialized into base64 bytes for the plugin')

  const coverPath = path.join(scratch, 'cover.png')
  fs.writeFileSync(coverPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]))
  const localImage = await tool('figma_node_create', {
    parentId: '0:1', spec: { type: 'RECTANGLE', name: 'Cover', imageFill: { image: coverPath } },
  })
  const localCalls = fake.received.filter((message) => message.op === 'node.create')
  const localFill = localCalls[localCalls.length - 1]?.args.spec.imageFill
  check(!localImage.isError && localFill?.base64 === fs.readFileSync(coverPath).toString('base64') && localFill?.mimeType === 'image/png', 'imageFill local temp path is read into base64 bytes for the plugin')

  const system = await tool('figma_design_system', { include: ['components'], query: 'button' })
  check(JSON.parse(system.text).echo.query === 'button', 'figma_design_system forwards its sections and filter')

  const read = await tool('figma_nodes_read', { nodeIds: ['1:3'], depth: 1 })
  check(JSON.parse(read.text).depth === 1, 'figma_nodes_read forwards the depth')

  const exported = await tool('figma_export', { nodeIds: ['1:3'] })
  check(exported.content[1]?.type === 'image' && exported.content[1].data === 'aGVsbG8=', 'figma_export returns the PNG as an image block')
  check(!exported.text.includes('aGVsbG8='), 'the export text summary carries no image data')

  const removed = await tool('figma_node_delete', { nodeIds: ['1:3'] })
  check(JSON.parse(removed.text).deleted[0] === '1:3', 'figma_node_delete reports removed ids')

  const vars = await tool('figma_variable_upsert', {
    collections: [{ tmpId: 'c1', name: 'Semantic', modes: ['Light'] }],
  })
  check(JSON.parse(vars.text).tmpIdToId.c1 === 'VariableCollectionId:1:2', 'figma_variable_upsert maps temporary ids')

  // Timeout with an acknowledged cancel: the caller fails at the deadline, the plugin is asked
  // to cancel, and the next op waits until the plugin has answered the cancel.
  fake.ackDelayMs = 300
  const before = fake.received.length
  const held = await tool('figma_node_create', {
    parentId: '0:1', spec: { type: 'FRAME', name: 'HoldUntilCancelled', fill: 'none' }, idempotencyKey: 'hold',
  })
  check(held.isError && held.text.startsWith('TIMEOUT') && held.text.includes('cancel and roll back'), 'an op past its deadline fails with TIMEOUT and names the cancel')
  const queued = tool('figma_file_bind', {})
  await sleep(100)
  check(fake.cancels.length === 1, 'the relay sends a cancel for the timed-out op')
  const heldIndex = fake.received.map((message) => message.op).lastIndexOf('node.create')
  check(heldIndex >= 0 && !fake.received.slice(heldIndex + 1).some((message) => message.op === 'file.bind'), 'the next op waits for the plugin to answer the cancel')
  const afterCancel = await queued
  check(!afterCancel.isError, 'the queued op runs after the cancel is acknowledged')

  // Timeout with a late success: the retry replays the late result instead of writing twice.
  const lateCalls = fake.createdCalls
  const late = await tool('figma_node_create', {
    parentId: '0:1', spec: { type: 'FRAME', name: 'LateSuccess', fill: 'none' }, idempotencyKey: 'late',
  })
  check(late.isError && late.text.startsWith('TIMEOUT'), 'a late success still reports TIMEOUT to the first caller')
  await sleep(OP_TIMEOUT_MS + 400)
  const replayed = await tool('figma_node_create', {
    parentId: '0:1', spec: { type: 'FRAME', name: 'LateSuccess', fill: 'none' }, idempotencyKey: 'late',
  })
  check(!replayed.isError && JSON.parse(replayed.text).rootId === '1:3' && fake.createdCalls === lateCalls, 'a retry replays the result that arrived after the deadline')

  // Timeout with no acknowledgement: the relay resets the connection after the grace period.
  const stuck = await tool('figma_node_create', {
    parentId: '0:1', spec: { type: 'FRAME', name: 'NeverAcknowledge', fill: 'none' }, idempotencyKey: 'stuck',
  })
  check(stuck.isError && stuck.text.startsWith('TIMEOUT'), 'an unacknowledged op reports TIMEOUT')
  await waitForStderr(/plugin disconnected \(cancel not acknowledged\)/)
  const reset = await tool('figma_file_bind', {})
  check(reset.isError && reset.text.startsWith('PLUGIN_DISCONNECTED'), 'after the reset the relay reports the plugin as disconnected')

  // A plugin socket that stops answering heartbeats is released, so a reconnecting plugin is bound.
  await fake.connect(url, token)
  const reconnected = await tool('figma_file_bind', {})
  check(!reconnected.isError, 'the plugin binds again after it reconnects')
  fake.socket.close()
  await waitForStderr(/plugin disconnected \(socket closed\)/)
  const silent = await silentHello(port)
  await waitForStderr(/plugin connected \(version raw\)/)
  const silentBound = await tool('figma_file_bind', {})
  check(silentBound.text.startsWith('TIMEOUT'), 'the silent plugin holds the binding while its socket is fresh')
  await waitForStderr(/plugin disconnected \(heartbeat timeout\)/)
  await silent.closed
  await fake.connect(url, token)
  const heartbeatRecovery = await tool('figma_file_bind', {})
  check(!heartbeatRecovery.isError, 'a plugin that went silent is released by the heartbeat and the next one binds')

  // A plugin whose main thread stops answering: the probe deadline releases the stale binding and
  // the caller gets an actionable code instead of Figma's opaque connection error.
  // A plugin older than the probe answers 'Unknown op probe'; that still proves liveness.
  fake.legacyProbe = true
  await sleep(PROBE_FRESH_MS + 50)
  const legacy = await tool('figma_file_bind', {})
  check(!legacy.isError, 'a plugin without the probe op is treated as alive')
  fake.legacyProbe = false

  fake.muted = true
  await sleep(PROBE_FRESH_MS + 50)
  const unresponsive = await tool('figma_file_bind', {})
  check(unresponsive.isError && unresponsive.text.startsWith('PLUGIN_UNRESPONSIVE'), 'a wedged main thread reports PLUGIN_UNRESPONSIVE')
  check(unresponsive.text.includes('Reload the Tomato Figma Bridge plugin'), 'the unresponsive error names the recovery step')
  fake.muted = false
  await fake.connect(url, token)
  const healed = await tool('figma_file_bind', {})
  check(!healed.isError, 'a reconnect inside the reconnect window heals the binding')
} catch (error) {
  failures.push(error.message)
  process.stdout.write(`ERROR ${error.stack}\n`)
} finally {
  fake.socket?.close()
  child.kill('SIGTERM')
  fs.rmSync(scratch, { recursive: true, force: true })
}

process.stdout.write(failures.length === 0 ? '\nSMOKE OK\n' : `\nSMOKE FAILED (${failures.length})\n`)
process.exit(failures.length === 0 ? 0 : 1)
