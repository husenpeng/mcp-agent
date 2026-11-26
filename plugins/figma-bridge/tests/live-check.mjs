#!/usr/bin/env node
/**
 * Live check against a real Figma file. Starts the relay, waits for the Figma plugin to connect,
 * then binds the open file, resolves a dry-run tree, and writes one small probe frame.
 *
 * Run: node plugins/figma-bridge/tests/live-check.mjs
 * The process prints the run token, then waits up to FIGMA_BRIDGE_WAIT_MS (default 180000).
 */

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const relayPath = path.join(here, '..', 'relay.mjs')
const tokenFile = process.env.FIGMA_BRIDGE_TOKEN_FILE
  ?? path.join(os.homedir(), '.tomato', 'storages', 'figma-bridge', 'token')
const waitMs = Number(process.env.FIGMA_BRIDGE_WAIT_MS ?? 180_000)

const child = spawn(process.execPath, [relayPath], {
  env: { ...process.env, FIGMA_BRIDGE_PORT: '3846', FIGMA_BRIDGE_TOKEN_FILE: tokenFile },
  stdio: ['pipe', 'pipe', 'pipe'],
})

/**
 * Wait for a stderr line matching a pattern.
 * @param {RegExp} pattern - line pattern.
 * @returns {Promise<RegExpMatchArray>} match.
 */
function waitForStderr(pattern) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`timed out waiting for ${pattern}`)), 10_000)
    const rl = readline.createInterface({ input: child.stderr })
    rl.on('line', (line) => {
      if (/^figma-bridge: (listening|run token|token file)/.test(line)) process.stderr.write(`${line}\n`)
      const match = line.match(pattern)
      if (!match) return
      clearTimeout(timeout)
      rl.close()
      resolve(match)
    })
  })
}

const mcp = {
  id: 0,
  waiting: new Map(),
  /**
   * Send one JSON-RPC request and await its result.
   * @param {string} method - MCP method.
   * @param {object} params - request params.
   * @returns {Promise<object>} result payload.
   */
  call(method, params) {
    const id = this.id++
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`MCP ${method} timed out`)), 30_000)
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
 * @returns {Promise<{isError: boolean, value: object | string}>} decoded payload.
 */
async function tool(name, args) {
  const response = await mcp.call('tools/call', { name, arguments: args })
  if (response?.isError) return { isError: true, value: response.content[0].text }
  return { isError: false, value: JSON.parse(response.content[0].text) }
}

/**
 * Sleep.
 * @param {number} ms - milliseconds.
 * @returns {Promise<void>} resolves after the delay.
 */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

try {
  await waitForStderr(/listening on ws:\/\/localhost:(\d+)/)
  const token = fs.readFileSync(tokenFile, 'utf8').trim()
  process.stdout.write(`LIVE token=${token}\n`)
  process.stdout.write('LIVE waiting for the Figma plugin: Plugins → Development → Tomato Figma Bridge, then paste the token and press Enter\n')

  await mcp.call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'live-check', version: '0' } })

  const deadline = Date.now() + waitMs
  let bound = null
  while (Date.now() < deadline) {
    const attempt = await tool('figma_file_bind', {})
    if (!attempt.isError) {
      bound = attempt.value
      break
    }
    if (!String(attempt.value).startsWith('PLUGIN_DISCONNECTED')) {
      throw new Error(`file.bind failed: ${attempt.value}`)
    }
    await sleep(2_000)
  }
  if (!bound) throw new Error('the plugin never connected')
  process.stdout.write(`LIVE bound ${JSON.stringify(bound)}\n`)

  if (process.env.FIGMA_LIVE_DELETE_IDS) {
    const ids = process.env.FIGMA_LIVE_DELETE_IDS.split(',').map((id) => id.trim()).filter(Boolean)
    const removed = await tool('figma_node_delete', { nodeIds: ids })
    process.stdout.write(removed.isError ? `LIVE delete failed: ${removed.value}\n` : `LIVE deleted ${JSON.stringify(removed.value)}\n`)
    process.stdout.write(removed.isError ? 'LIVE FAILED\n' : 'LIVE OK\n')
    child.kill('SIGTERM')
    process.exit(removed.isError ? 2 : 0)
  }

  const dry = await tool('figma_node_create', {
    parentId: bound.currentPageId,
    dryRun: true,
    spec: {
      type: 'FRAME',
      name: 'Tomato Bridge Probe',
      box: { x: 0, y: 0, w: 320, h: 160 },
      layout: { mode: 'VERTICAL', gap: 12, padding: 24 },
      fill: '#0E0E10',
      children: [{ type: 'TEXT', name: 'Probe label', text: 'Tomato bridge', font: { family: 'Inter', style: 'Medium' }, w: 'FILL' }],
    },
  })
  if (dry.isError) throw new Error(`dry run failed: ${dry.value}`)
  process.stdout.write(`LIVE dry-run ${JSON.stringify(dry.value)}\n`)

  if (bound.capabilities?.writable === false) {
    process.stdout.write('LIVE read-only: the file is in Dev Mode; switch to Design mode and run the plugin again\n')
  } else if (process.env.FIGMA_LIVE_WRITE === '1') {
    const write = await tool('figma_node_create', {
      parentId: bound.currentPageId,
      idempotencyKey: `probe-${dateStamp()}`,
      spec: {
        type: 'FRAME',
        name: 'Tomato Bridge Probe',
        box: { x: 0, y: 0, w: 320, h: 160 },
        layout: { mode: 'VERTICAL', gap: 12, padding: 24 },
        fill: '#0E0E10',
        children: [{ type: 'TEXT', name: 'Probe label', text: 'Tomato bridge', font: { family: 'Inter', style: 'Medium' }, w: 'FILL' }],
      },
    })
    if (write.isError) throw new Error(`write failed: ${write.value}`)
    process.stdout.write(`LIVE wrote ${JSON.stringify(write.value)}\n`)

    const updated = await tool('figma_node_update', {
      nodeId: write.value.rootId,
      props: { name: 'Tomato Bridge Probe (updated)', fill: '#1F6FEB' },
    })
    if (updated.isError) throw new Error(`update failed: ${updated.value}`)
    process.stdout.write(`LIVE updated ${JSON.stringify(updated.value)}\n`)

    if (process.env.FIGMA_LIVE_KEEP === '1') {
      process.stdout.write(`LIVE kept ${write.value.rootId}\n`)
    } else {
      const cleanup = await tool('figma_node_delete', { nodeIds: [write.value.rootId] })
      if (cleanup.isError) throw new Error(`cleanup failed: ${cleanup.value}`)
      process.stdout.write(`LIVE cleaned up ${JSON.stringify(cleanup.value)}\n`)
    }
  } else {
    process.stdout.write('LIVE write skipped (FIGMA_LIVE_WRITE=1 enables it)\n')
  }
  process.stdout.write('LIVE OK\n')
} catch (error) {
  process.stdout.write(`LIVE FAILED ${error.message}\n`)
  process.exitCode = 2
} finally {
  child.kill('SIGTERM')
}

/**
 * Timestamp for a probe idempotency key.
 * @returns {string} ISO time without separators.
 */
function dateStamp() {
  return new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)
}