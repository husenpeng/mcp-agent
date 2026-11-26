#!/usr/bin/env node
/**
 * Tomato Figma plugin bridge.
 *
 * Two faces in one process: a stdio MCP server the agent talks to, and a loopback WebSocket the
 * Figma plugin UI connects to. The relay owns the envelope, the run token, idempotency, and the
 * per-file queue; the plugin owns every `figma.*` call.
 *
 * Environment:
 *   FIGMA_BRIDGE_PORT        listener port (default 3846)
 *   FIGMA_BRIDGE_TOKEN_FILE  run-token file (default ~/.tomato/storages/figma-bridge/token)
 *
 * @module figma-bridge/relay
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createWebSocketServer } from './ws.mjs'
import {
  PROTOCOL_VERSION,
  DEFAULT_PORT,
  BridgeError,
  isEnvelope,
  makeId,
  ok,
} from './protocol.mjs'

const PORT = Number(process.env.FIGMA_BRIDGE_PORT ?? DEFAULT_PORT)
const TOKEN_FILE = process.env.FIGMA_BRIDGE_TOKEN_FILE
  ?? path.join(os.homedir(), '.tomato', 'storages', 'figma-bridge', 'token')
const OP_TIMEOUT_MS = 15_000
const IDEMPOTENCY_TTL_MS = 10 * 60 * 1000
const HELLO_DEADLINE_MS = 2_000

/** @type {{conn: object, info: object} | null} */
let plugin = null
/** @type {Map<string, {resolve: Function, reject: Function, timer: NodeJS.Timeout}>} */
const pending = new Map()
/** @type {Map<string, {result: object, at: number}>} */
const idempotency = new Map()
/** @type {Map<string, Promise<object>>} */
const inflight = new Map()
/** Resolved-chain serialization: one in-flight op against the single-threaded plugin. */
let queue = Promise.resolve()

/**
 * Read the run token, creating it on first start.
 * @returns {string} token that a plugin must present in `hello`.
 */
function loadToken() {
  fs.mkdirSync(path.dirname(TOKEN_FILE), { recursive: true })
  try {
    const existing = fs.readFileSync(TOKEN_FILE, 'utf8').trim()
    if (existing) return existing
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  const token = randomBytes(24).toString('hex')
  fs.writeFileSync(TOKEN_FILE, `${token}\n`, { mode: 0o600 })
  return token
}

const token = loadToken()

/**
 * Compare two secrets without early exit.
 * @param {string} received - token presented by the plugin.
 * @returns {boolean} true when the presented token matches the run token.
 */
function tokenMatches(received) {
  const a = Buffer.from(received)
  const b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Queue one op against the plugin and await its reply.
 * @param {string} op - envelope op name, such as `node.create`.
 * @param {object} [args] - op arguments.
 * @param {object} [options] - dispatch options.
 * @param {string} [options.idempotencyKey] - replay key; a repeat returns the cached result.
 * @param {boolean} [options.dryRun] - resolve without creating nodes.
 * @param {number} [options.timeoutMs] - per-op timeout.
 * @returns {Promise<object>} the plugin's result.
 */
function request(op, args = {}, options = {}) {
  const key = options.idempotencyKey
  if (key) {
    const hit = idempotency.get(key)
    if (hit && Date.now() - hit.at < IDEMPOTENCY_TTL_MS) return Promise.resolve(hit.result)
    const running = inflight.get(key)
    if (running) return running
  }

  const run = () => new Promise((resolve, reject) => {
    if (!plugin) {
      reject(new BridgeError('PLUGIN_DISCONNECTED', 'No Figma plugin is connected'))
      return
    }
    const id = makeId()
    const timeoutMs = options.timeoutMs ?? OP_TIMEOUT_MS
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new BridgeError('TIMEOUT', `${op} timed out after ${timeoutMs} ms`))
    }, timeoutMs)
    pending.set(id, { resolve, reject, timer })
    plugin.conn.send({
      v: PROTOCOL_VERSION,
      id,
      op,
      args,
      ...(options.dryRun ? { dryRun: true } : {}),
    })
  })

  const running = queue.then(run)
  queue = running.then(() => {}, () => {})
  const settled = running.then((result) => {
    if (key) {
      idempotency.set(key, { result, at: Date.now() })
      pruneIdempotency()
    }
    return result
  })
  if (key) {
    inflight.set(key, settled)
    settled.then(() => inflight.delete(key), () => inflight.delete(key))
  }
  return settled
}

/** Drop expired replay entries. */
function pruneIdempotency() {
  const now = Date.now()
  for (const [key, entry] of idempotency) {
    if (now - entry.at >= IDEMPOTENCY_TTL_MS) idempotency.delete(key)
  }
}

/**
 * Release every waiter when the plugin goes away.
 * @param {object} conn - connection that closed.
 */
function detach(conn) {
  if (plugin?.conn !== conn) return
  plugin = null
  for (const [id, entry] of pending) {
    clearTimeout(entry.timer)
    entry.reject(new BridgeError('PLUGIN_DISCONNECTED', 'The Figma plugin disconnected'))
    pending.delete(id)
  }
}

/**
 * Wire one accepted WebSocket into the plugin slot.
 * @param {object} conn - connection from {@link createWebSocketServer}.
 */
function attachPlugin(conn) {
  let authed = false
  const deadline = setTimeout(() => {
    if (!authed) conn.close(4401, 'hello required')
  }, HELLO_DEADLINE_MS)

  conn.onmessage = (message) => {
    if (!authed) {
      if (!isEnvelope(message) || message.op !== 'hello') {
        conn.close(4401, 'hello required')
        return
      }
      if (plugin && plugin.conn !== conn) {
        conn.close(4409, 'another plugin is already bound')
        return
      }
      const presented = typeof message.args?.token === 'string' ? message.args.token : ''
      if (!tokenMatches(presented) || message.args?.protocol !== PROTOCOL_VERSION) {
        conn.close(4401, 'bad token or protocol version')
        return
      }
      authed = true
      clearTimeout(deadline)
      const info = {
        pluginVersion: message.args?.pluginVersion ?? null,
        protocol: PROTOCOL_VERSION,
      }
      plugin = { conn, info }
      conn.send(ok(message.id, { server: 'tomato-figma-bridge', ...info }))
      process.stderr.write(`figma-bridge: plugin connected (version ${info.pluginVersion ?? 'unknown'})\n`)
      return
    }

    if (typeof message?.id !== 'string') return
    const entry = pending.get(message.id)
    if (!entry) return
    pending.delete(message.id)
    clearTimeout(entry.timer)
    if (message.ok) {
      entry.resolve(message.result ?? {})
      return
    }
    entry.reject(new BridgeError(
      message.error?.code ?? 'INTERNAL',
      message.error?.message ?? 'The plugin reported an error',
      message.error?.detail,
    ))
  }

  conn.onclose = () => {
    clearTimeout(deadline)
    if (authed && plugin?.conn === conn) process.stderr.write('figma-bridge: plugin disconnected\n')
    detach(conn)
  }
}

/**
 * MCP tool definitions. Each maps to one envelope op.
 * @returns {object[]} MCP tools.
 */
function toolDefinitions() {
  return [
    {
      name: 'figma_file_bind',
      description: 'Bind the Figma file currently open in the desktop app and report its file key, pages, and plugin capabilities. Call this before other write ops.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    },
    {
      name: 'figma_page_create',
      description: 'Add a page to the open Figma file. The local plugin cannot create new files; a new page is the local ceiling for a fresh canvas.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Page name.' },
          index: { type: 'integer', description: 'Insertion position among pages; appended when omitted.' },
        },
        required: ['name'],
        additionalProperties: false,
      },
    },
    {
      name: 'figma_node_create',
      description: 'Create one declarative node tree under a parent. Spec keys: type, name, box {x,y,w,h}, layout {mode,gap,padding,align}, fill, stroke, radius, text, style, font, children. Sizes accept numbers or "FILL"/"HUG"; fills accept "#RRGGBB", "#RRGGBBAA", or "var:<collection>/<name>". Returns path-to-nodeId for every created node.',
      inputSchema: {
        type: 'object',
        properties: {
          parentId: { type: 'string', description: 'Target container id; a page id or a frame id.' },
          spec: { type: 'object', description: 'Node tree; see the tool description for keys.', additionalProperties: true },
          dryRun: { type: 'boolean', description: 'Resolve fonts, styles, and variables without creating nodes.' },
          idempotencyKey: { type: 'string', description: 'Replay key; the relay returns the first result for ten minutes.' },
        },
        required: ['parentId', 'spec'],
        additionalProperties: false,
      },
    },
    {
      name: 'figma_node_update',
      description: 'Patch properties on an existing node: name, box, layout, fill, stroke, radius, text, style, font. Also binds a variable through a "var:" fill.',
      inputSchema: {
        type: 'object',
        properties: {
          nodeId: { type: 'string', description: 'Node to patch.' },
          props: { type: 'object', description: 'Spec subset to apply.', additionalProperties: true },
          idempotencyKey: { type: 'string' },
        },
        required: ['nodeId', 'props'],
        additionalProperties: false,
      },
    },
    {
      name: 'figma_node_delete',
      description: 'Delete nodes by id. Page and document nodes cannot be deleted through the plugin API. Missing ids are reported, not treated as errors.',
      inputSchema: {
        type: 'object',
        properties: {
          nodeIds: {
            type: 'array',
            items: { type: 'string' },
            minItems: 1,
            description: 'Nodes to remove, in order.',
          },
          idempotencyKey: { type: 'string', description: 'Replay key; the relay returns the first result for ten minutes.' },
        },
        required: ['nodeIds'],
        additionalProperties: false,
      },
    },
    {
      name: 'figma_variable_upsert',
      description: 'Create or update variable collections, modes, variables, and per-mode values in bulk. Temporary ids in the request map to real ids in tmpIdToId.',
      inputSchema: {
        type: 'object',
        properties: {
          collections: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                tmpId: { type: 'string' },
                name: { type: 'string' },
                modes: { type: 'array', items: { type: 'string' } },
              },
              required: ['name'],
              additionalProperties: true,
            },
          },
          variables: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                tmpId: { type: 'string' },
                collection: { type: 'string' },
                name: { type: 'string' },
                type: { type: 'string', enum: ['COLOR', 'FLOAT', 'STRING', 'BOOLEAN'] },
              },
              required: ['collection', 'name', 'type'],
              additionalProperties: false,
            },
          },
          values: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                variable: { type: 'string' },
                mode: { type: 'string' },
                value: { type: ['string', 'number', 'boolean'] },
              },
              required: ['variable', 'mode', 'value'],
              additionalProperties: false,
            },
          },
          idempotencyKey: { type: 'string' },
        },
        additionalProperties: false,
      },
    },
  ]
}

/**
 * Dispatch one MCP tool call.
 * @param {string} name - tool name.
 * @param {object} args - tool arguments.
 * @returns {Promise<object>} op result.
 */
async function callTool(name, args) {
  switch (name) {
    case 'figma_file_bind':
      return request('file.bind')
    case 'figma_page_create':
      return request('page.create', { name: args.name, ...(args.index === undefined ? {} : { index: args.index }) })
    case 'figma_node_create':
      return request('node.create', { parentId: args.parentId, spec: args.spec }, {
        dryRun: args.dryRun === true,
        idempotencyKey: args.idempotencyKey,
      })
    case 'figma_node_update':
      return request('node.update', { nodeId: args.nodeId, props: args.props }, {
        idempotencyKey: args.idempotencyKey,
      })
    case 'figma_node_delete':
      return request('node.delete', { nodeIds: args.nodeIds }, {
        idempotencyKey: args.idempotencyKey,
      })
    case 'figma_variable_upsert':
      return request('variable.upsert', {
        collections: args.collections,
        variables: args.variables,
        values: args.values,
      }, {
        idempotencyKey: args.idempotencyKey,
      })
    default:
      throw new BridgeError('INTERNAL', `Unknown tool ${name}`)
  }
}

/**
 * Write one JSON-RPC message to stdout.
 * @param {object} payload - response object.
 */
function writeRpc(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`)
}

/**
 * Answer one MCP request.
 * @param {object} message - parsed JSON-RPC request.
 */
async function handleRpc(message) {
  const { id, method, params } = message
  if (method === 'initialize') {
    writeRpc({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: typeof params?.protocolVersion === 'string' ? params.protocolVersion : '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'figma-bridge', version: '0.1.0' },
      },
    })
    return
  }
  if (method === 'tools/list') {
    writeRpc({ jsonrpc: '2.0', id, result: { tools: toolDefinitions() } })
    return
  }
  if (method === 'tools/call') {
    try {
      const result = await callTool(params?.name, params?.arguments ?? {})
      writeRpc({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
          isError: false,
        },
      })
    } catch (error) {
      const code = error instanceof BridgeError ? error.code : 'INTERNAL'
      writeRpc({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: `${code}: ${error.message}` }],
          isError: true,
        },
      })
    }
    return
  }
  if (method === 'ping') {
    writeRpc({ jsonrpc: '2.0', id, result: {} })
    return
  }
  if (id === undefined || id === null) return
  writeRpc({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } })
}

/**
 * Start the listener and serve MCP on stdio.
 */
async function main() {
  const ws = await createWebSocketServer({ port: PORT, onConnection: attachPlugin })
  process.stderr.write(`figma-bridge: listening on ws://localhost:${ws.port}\n`)
  process.stderr.write(`figma-bridge: run token ${token}\n`)
  process.stderr.write(`figma-bridge: token file ${TOKEN_FILE}\n`)

  const lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
  lines.on('line', (line) => {
    if (!line.trim()) return
    let message
    try {
      message = JSON.parse(line)
    } catch {
      writeRpc({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
      return
    }
    void handleRpc(message)
  })

  const shutdown = async () => {
    for (const [, entry] of pending) {
      clearTimeout(entry.timer)
      entry.reject(new BridgeError('PLUGIN_DISCONNECTED', 'The relay is shutting down'))
    }
    pending.clear()
    await ws.close()
    process.exit(0)
  }
  process.on('SIGINT', () => void shutdown())
  process.on('SIGTERM', () => void shutdown())
  lines.on('close', () => void shutdown())
}

await main()