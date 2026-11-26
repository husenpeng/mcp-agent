#!/usr/bin/env node
/**
 * End-to-end smoke for the figma bridge skeleton: a fake Figma plugin speaks the envelope over
 * WebSocket while an MCP client drives the relay over stdio. No Figma app is involved.
 *
 * Run: node plugins/figma-bridge/tests/smoke.mjs
 */

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const relayPath = path.join(here, '..', 'relay.mjs')
const token = 'smoke-token-0123456789abcdef'

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'figma-bridge-smoke-'))
const tokenFile = path.join(scratch, 'token')
fs.writeFileSync(tokenFile, `${token}\n`, { mode: 0o600 })

const child = spawn(process.execPath, [relayPath], {
  env: {
    ...process.env,
    FIGMA_BRIDGE_PORT: '0',
    FIGMA_BRIDGE_TOKEN_FILE: tokenFile,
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

/**
 * Wait for a stderr line matching a pattern.
 * @param {RegExp} pattern - line pattern.
 * @returns {Promise<RegExpMatchArray>} match of the first line that hits.
 */
function waitForStderr(pattern) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`timed out waiting for ${pattern}`)), 5000)
    const rl = readline.createInterface({ input: child.stderr })
    rl.on('line', (line) => {
      const match = line.match(pattern)
      if (!match) return
      clearTimeout(timeout)
      rl.close()
      resolve(match)
    })
  })
}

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
      const timeout = setTimeout(() => reject(new Error(`MCP ${method} timed out`)), 5000)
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

/** Fake plugin: answers ops with canned results and counts node.create calls. */
const fake = {
  socket: null,
  createdCalls: 0,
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
        const result = this.answer(message)
        socket.send(JSON.stringify({ v: 1, id: message.id, ok: true, result }))
      })
      socket.addEventListener('close', (event) => {
        if (event.code === 4401) reject(new Error('closed 4401'))
      })
    })
  },
  /**
   * Produce a canned reply for one op.
   * @param {object} message - envelope request.
   * @returns {object} result.
   */
  answer(message) {
    if (message.op === 'file.bind') return { fileKey: 'file-key', currentPageId: '0:1', pages: [] }
    if (message.op === 'page.create') return { pageId: '1:2', name: message.args.name }
    if (message.op === 'node.create') {
      this.createdCalls++
      return { rootId: '1:3', created: [{ path: '/', nodeId: '1:3' }] }
    }
    if (message.op === 'node.delete') return { deleted: message.args.nodeIds, missing: [] }
    if (message.op === 'variable.upsert') return { tmpIdToId: { c1: 'VariableCollectionId:1:2' }, created: 1, updated: 0 }
    return {}
  },
}

try {
  const listening = await waitForStderr(/listening on ws:\/\/localhost:(\d+)/)
  const url = `ws://localhost:${listening[1]}`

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

  await fake.connect(url, token)

  const init = await mcp.call('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'smoke', version: '0' },
  })
  check(init?.serverInfo?.name === 'figma-bridge', 'MCP initialize names the server')

  const list = await mcp.call('tools/list', {})
  const names = (list?.tools ?? []).map((tool) => tool.name)
  check(names.length === 6, 'MCP lists six write tools')
  check(names.includes('figma_node_create'), 'tools/list includes figma_node_create')

  const bound = await mcp.call('tools/call', { name: 'figma_file_bind', arguments: {} })
  const boundPayload = JSON.parse(bound.content[0].text)
  check(boundPayload.fileKey === 'file-key', 'figma_file_bind returns the file key')

  const page = await mcp.call('tools/call', { name: 'figma_page_create', arguments: { name: 'Design' } })
  check(JSON.parse(page.content[0].text).pageId === '1:2', 'figma_page_create returns a page id')

  const created = await mcp.call('tools/call', {
    name: 'figma_node_create',
    arguments: { parentId: '0:1', spec: { type: 'FRAME', name: 'Hero' }, idempotencyKey: 'k1' },
  })
  check(JSON.parse(created.content[0].text).rootId === '1:3', 'figma_node_create returns the root id')

  await mcp.call('tools/call', {
    name: 'figma_node_create',
    arguments: { parentId: '0:1', spec: { type: 'FRAME', name: 'Hero' }, idempotencyKey: 'k1' },
  })
  check(fake.createdCalls === 1, 'a replayed idempotencyKey does not reach the plugin again')

  const removed = await mcp.call('tools/call', {
    name: 'figma_node_delete',
    arguments: { nodeIds: ['1:3'] },
  })
  check(JSON.parse(removed.content[0].text).deleted[0] === '1:3', 'figma_node_delete reports removed ids')

  const vars = await mcp.call('tools/call', {
    name: 'figma_variable_upsert',
    arguments: { collections: [{ tmpId: 'c1', name: 'Semantic', modes: ['Light'] }] },
  })
  check(JSON.parse(vars.content[0].text).tmpIdToId.c1 === 'VariableCollectionId:1:2', 'figma_variable_upsert maps temporary ids')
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