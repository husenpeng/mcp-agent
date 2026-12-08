#!/usr/bin/env node
/**
 * Tomato Figma plugin bridge.
 *
 * Two faces in one process: a stdio MCP server the agent talks to, and a loopback WebSocket the
 * Figma plugin UI connects to. The relay owns the envelope, the run token, idempotency, and the
 * per-file queue; the plugin owns every `figma.*` call.
 *
 * An op that outlives its deadline is cancelled, not abandoned: the relay tells the plugin to stop
 * and roll back, the caller gets `TIMEOUT` at once, and the queue waits for the plugin's answer
 * before the next op. A reply that still reports success after the deadline is kept under the
 * op's idempotency key, so a retry reads that result instead of writing the tree twice.
 *
 * Environment:
 *   FIGMA_BRIDGE_PORT              listener port (default 3846)
 *   FIGMA_BRIDGE_TOKEN_FILE        run-token file (default ~/.tomato/storages/figma-bridge/token)
 *   FIGMA_BRIDGE_OP_TIMEOUT_MS     deadline before an op is cancelled (default 60000)
 *   FIGMA_BRIDGE_CANCEL_GRACE_MS   wait for the cancel acknowledgement before the plugin
 *                                  connection is reset (default 5000)
 *   FIGMA_BRIDGE_HEARTBEAT_MS      ping interval for the bound plugin socket; a socket that stays
 *                                  silent for three intervals is released (default 10000)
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

/**
 * Read a positive integer environment setting.
 * @param {string} name - environment variable name.
 * @param {number} fallback - value used when the variable is unset.
 * @returns {number} the validated setting.
 * @throws when the variable is set to something other than a positive integer.
 */
function positiveIntEnv(name, fallback) {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  if (!/^\d+$/.test(raw) || Number(raw) <= 0) throw new Error(`${name} must be a positive integer, got ${raw}`)
  return Number(raw)
}

const PORT = Number(process.env.FIGMA_BRIDGE_PORT ?? DEFAULT_PORT)
const TOKEN_FILE = process.env.FIGMA_BRIDGE_TOKEN_FILE
  ?? path.join(os.homedir(), '.tomato', 'storages', 'figma-bridge', 'token')
const OP_TIMEOUT_MS = positiveIntEnv('FIGMA_BRIDGE_OP_TIMEOUT_MS', 60_000)
const CANCEL_GRACE_MS = positiveIntEnv('FIGMA_BRIDGE_CANCEL_GRACE_MS', 5_000)
const HEARTBEAT_MS = positiveIntEnv('FIGMA_BRIDGE_HEARTBEAT_MS', 10_000)
const HEARTBEAT_DEADLINE_MS = HEARTBEAT_MS * 3
const IDEMPOTENCY_TTL_MS = 10 * 60 * 1000
const HELLO_DEADLINE_MS = 2_000

/** @type {{conn: object, info: object} | null} */
let plugin = null
/**
 * Ops sent to the plugin and not yet answered. `cancelling` marks an op whose caller already
 * received `TIMEOUT`; its late reply is kept for the idempotency replay instead.
 * @type {Map<string, {op: string, key: string | undefined, resolve: Function, reject: Function, deadline: NodeJS.Timeout | undefined, grace: NodeJS.Timeout | undefined, cancelling: boolean}>}
 */
const pending = new Map()
/** @type {Map<string, {result: object, at: number}>} */
const idempotency = new Map()
/** @type {Map<string, Promise<object>>} */
const inflight = new Map()
/** Resolved-chain serialization: one plugin turn at a time; a turn ends on the reply or on detach. */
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
 * Cache one op result under its replay key and drop expired entries.
 * @param {string} key - replay key.
 * @param {object} result - op result.
 */
function remember(key, result) {
  idempotency.set(key, { result, at: Date.now() })
  const now = Date.now()
  for (const [entry, value] of idempotency) {
    if (now - value.at >= IDEMPOTENCY_TTL_MS) idempotency.delete(entry)
  }
}

/**
 * Send one envelope to the bound plugin.
 * @param {object} envelope - request or control envelope.
 */
function send(envelope) {
  plugin?.conn.send(envelope)
}

/**
 * Run one plugin turn: dispatch the envelope, then settle when the plugin answers or the
 * connection is released. The turn never settles on the caller's deadline, so a slow op cannot
 * overlap with its successor.
 * @param {string} op - envelope op name.
 * @param {object} args - op arguments.
 * @param {string} id - envelope id.
 * @param {object} caller - promise controllers the caller observes.
 * @param {string | undefined} key - replay key of the op.
 * @param {boolean} dryRun - whether the envelope asks for a dry run.
 * @returns {Promise<void>} resolves when the plugin's turn is over.
 */
function turn(op, args, id, caller, key, dryRun) {
  return new Promise((done) => {
    const finish = () => {
      clearTimeout(entry.deadline)
      clearTimeout(entry.grace)
      if (pending.get(id) === entry) pending.delete(id)
      done()
    }
    const entry = {
      op,
      cancelling: false,
      deadline: undefined,
      grace: undefined,
      resolve: (result) => {
        if (entry.cancelling) {
          if (key) remember(key, result)
          process.stderr.write(`figma-bridge: ${op} completed after its deadline; the result is kept for idempotency key ${key ?? '(none)'}\n`)
        } else {
          caller.resolve(result)
        }
        finish()
      },
      reject: (error) => {
        if (!entry.cancelling) caller.reject(error)
        finish()
      },
    }
    pending.set(id, entry)
    entry.deadline = setTimeout(() => {
      entry.cancelling = true
      caller.reject(new BridgeError(
        'TIMEOUT',
        `${op} timed out after ${OP_TIMEOUT_MS} ms; the relay asked the plugin to cancel and roll back`,
        { op, id },
      ))
      send({ v: PROTOCOL_VERSION, id, op: 'cancel', args: { id } })
      entry.grace = setTimeout(() => {
        // The plugin cannot be trusted mid-op any more; the UI reconnects and the main thread
        // rolls the op back when the new connection announces itself.
        release('cancel not acknowledged')?.terminate()
      }, CANCEL_GRACE_MS)
    }, OP_TIMEOUT_MS)
    send({ v: PROTOCOL_VERSION, id, op, args, ...(dryRun ? { dryRun: true } : {}) })
  })
}

/**
 * Queue one op against the plugin and await its reply.
 * @param {string} op - envelope op name, such as `node.create`.
 * @param {object} [args] - op arguments.
 * @param {object} [options] - dispatch options.
 * @param {string} [options.idempotencyKey] - replay key; a repeat returns the cached result.
 * @param {boolean} [options.dryRun] - resolve without creating nodes.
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
  if (!plugin) {
    return Promise.reject(new BridgeError(
      'PLUGIN_DISCONNECTED',
      'No Figma plugin is connected; run the Tomato Figma Bridge plugin in the open Figma file, or wait for it to reconnect',
    ))
  }
  const caller = Promise.withResolvers()
  const running = queue.then(() => turn(op, args, makeId(), caller, key, options.dryRun === true))
  queue = running
  const settled = caller.promise.then((result) => {
    if (key) remember(key, result)
    return result
  })
  if (key) {
    inflight.set(key, settled)
    settled.then(() => inflight.delete(key), () => inflight.delete(key))
  }
  return settled
}

/**
 * Release the bound plugin: every waiting op fails with `PLUGIN_DISCONNECTED`, which also ends
 * its turn, so the queue resumes with the next caller.
 * @param {string} reason - why the connection was released; written to stderr for diagnosis.
 * @returns {object | undefined} the released connection.
 */
function release(reason) {
  if (!plugin) return undefined
  const conn = plugin.conn
  plugin = null
  process.stderr.write(`figma-bridge: plugin disconnected (${reason})\n`)
  for (const [id, entry] of pending) {
    entry.reject(new BridgeError('PLUGIN_DISCONNECTED', `The Figma plugin disconnected (${reason})`))
    if (pending.get(id) === entry) pending.delete(id)
  }
  return conn
}

/**
 * Wire one accepted WebSocket into the plugin slot. One plugin is bound at a time; a second
 * live plugin is refused with 4409. A slot whose socket stopped answering heartbeats is
 * released first, so a plugin that reconnected after its old socket died silently is never
 * locked out by that stale connection.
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
      const presented = typeof message.args?.token === 'string' ? message.args.token : ''
      if (!tokenMatches(presented) || message.args?.protocol !== PROTOCOL_VERSION) {
        conn.close(4401, 'bad token or protocol version')
        return
      }
      if (plugin && plugin.conn !== conn) {
        // A live plugin answers every heartbeat, so a slot silent for two intervals belongs to a
        // socket that went away without a close frame; a live one keeps its binding.
        if (Date.now() - plugin.conn.lastSeen <= HEARTBEAT_MS * 2) {
          conn.close(4409, 'another plugin is already bound')
          return
        }
        release('superseded by a new plugin connection')?.terminate()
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
    if (authed && plugin?.conn === conn) release('socket closed')
  }
}

/**
 * Ping the bound plugin and release a socket that stays silent, so a plugin that went away
 * without a close frame is reported before the next op is sent.
 */
function heartbeat() {
  if (!plugin) return
  const conn = plugin.conn
  if (Date.now() - conn.lastSeen > HEARTBEAT_DEADLINE_MS) {
    release('heartbeat timeout')
    conn.terminate()
    return
  }
  conn.ping()
}

/**
 * Op result as the plugin returns it, plus image blocks the op produced for the MCP caller.
 * @typedef {object} ToolOutcome
 * @property {object} result - JSON result of the op.
 * @property {{mimeType: string, data: string}[]} [images] - base64 images to return beside the text.
 */

/**
 * MCP tool definitions. Each maps to one envelope op. The descriptions are the model's only
 * documentation of the spec vocabulary, so they state every accepted key.
 * @returns {object[]} MCP tools.
 */
function toolDefinitions() {
  const spec = [
    'Spec keys (every node): type FRAME|TEXT|RECTANGLE|ELLIPSE|LINE|COMPONENT|INSTANCE; name; box {x,y,w,h} with numbers or w/h "FILL"/"HUG";',
    ' layout {mode HORIZONTAL|VERTICAL, gap, padding: number | [h,v] | [t,r,b,l] | {top,right,bottom,left}, align: "MIN"|"CENTER"|"MAX"|"BASELINE" (both axes) or [primary,counter] or {primary,counter}, wrap true};',
    ' fill and stroke: "#RRGGBB", "#RRGGBBAA", "var:<variable name>" (names come from figma_design_system; the collection prefix is optional), "style:<paint style name>", {gradient:[{at:0..1,color:"#RRGGBB"}...], angle: degrees}, or an array of those;',
    ' strokeWidth; radius as a number or [tl,tr,br,bl]; opacity 0-1; clipsContent; effects [{type DROP_SHADOW|INNER_SHADOW|LAYER_BLUR|BACKGROUND_BLUR, color "#RRGGBBAA", offset {x,y}, radius, spread}]; effectStyle "<effect style name>"; children.',
    'TEXT nodes also take: text, size (font size px), font {family, style} where style is the Figma font style name such as "Semi Bold", style "<text style name>" (size and font then override it), textAlign LEFT|CENTER|RIGHT|JUSTIFIED, lineHeight (px, or {unit:"PERCENT", value}), letterSpacing (px), textCase UPPER|LOWER|TITLE.',
    'INSTANCE nodes take componentId (node id or component key) or component (exact component name) from figma_design_system.',
    'Order inside one node: layout applies before box, so a fixed w/h pins an auto-layout frame and FILL stretches it inside an auto-layout parent.',
  ].join('\n')
  return [
    {
      name: 'figma_file_bind',
      description: 'Report the document open in the bridge plugin: pages, local capabilities, and cloud file-key availability diagnostics. Call this first. fileKey can be null: the public Plugin API does not expose it to development plugins, even for cloud-saved files. This does not bind a cloud URL.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    },
    {
      name: 'figma_design_system',
      description: 'List the design system of the open file: variable collections with their variables and per-mode values, text, paint, and effect styles, local components, and component sets. Read it before drawing so fills use real variable names, styles reuse paint and effect styles, and INSTANCE nodes reference real components and icons instead of redrawn glyphs.',
      inputSchema: {
        type: 'object',
        properties: {
          include: {
            type: 'array',
            items: { type: 'string', enum: ['variables', 'textStyles', 'paintStyles', 'effectStyles', 'components'] },
            description: 'Sections to read; omitted reads every section.',
          },
          query: { type: 'string', description: 'Case-insensitive substring filter on names; omitted lists everything up to the per-section cap.' },
        },
        additionalProperties: false,
      },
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
      description: `Create declarative nodes under a parent. \`spec\` is one node tree or an array of sibling trees; each tree becomes one root under \`parentId\`. A failed or cancelled op removes every node it created.\n${spec}`,
      inputSchema: {
        type: 'object',
        properties: {
          parentId: { type: 'string', description: 'Target container id; a page id or a frame id.' },
          spec: {
            description: 'Node tree, or an array of sibling trees; see the tool description for keys.',
            oneOf: [{ type: 'object' }, { type: 'array', items: { type: 'object' } }],
          },
          dryRun: { type: 'boolean', description: 'Resolve explicit fonts, styles, variables, and local components without creating nodes; returns planned paths. This is not a guarantee that Figma will accept every property or layout when writing.' },
          idempotencyKey: { type: 'string', description: 'Replay key; a repeat returns the first result, including a result that arrived after a TIMEOUT.' },
        },
        required: ['parentId', 'spec'],
        additionalProperties: false,
      },
    },
    {
      name: 'figma_node_update',
      description: `Patch properties on existing nodes with the same keys as figma_node_create (name, box, layout, fill, stroke, strokeWidth, radius, opacity, effects, effectStyle, text, size, font, style, textAlign, lineHeight, letterSpacing, textCase). Pass \`nodeId\` for one node or \`nodeIds\` to apply the same patch to many.`,
      inputSchema: {
        type: 'object',
        properties: {
          nodeId: { type: 'string', description: 'Node to patch.' },
          nodeIds: { type: 'array', items: { type: 'string' }, minItems: 1, description: 'Nodes that all receive the same patch.' },
          props: { type: 'object', description: 'Spec subset to apply.', additionalProperties: true },
          idempotencyKey: { type: 'string' },
        },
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
      name: 'figma_nodes_read',
      description: 'Read a compact tree of existing nodes for audits: id, name, type, box, text content and font size, resolved fill colors, and children up to `depth`. Use it to verify what a create or update actually wrote (sizes, overflow, missing children) instead of guessing.',
      inputSchema: {
        type: 'object',
        properties: {
          nodeIds: { type: 'array', items: { type: 'string' }, minItems: 1, description: 'Roots to read.' },
          depth: { type: 'integer', minimum: 0, description: 'Child levels to include; default 2.' },
        },
        required: ['nodeIds'],
        additionalProperties: false,
      },
    },
    {
      name: 'figma_export',
      description: 'Render nodes to PNG and return them as images so you can look at the result. Use it after writing a screen and before reporting it done: blank or clipped frames, misaligned rows, and low-contrast text show up here and nowhere else.',
      inputSchema: {
        type: 'object',
        properties: {
          nodeIds: { type: 'array', items: { type: 'string' }, minItems: 1, description: 'Nodes to render; a frame renders with all its children.' },
          scale: { type: 'number', description: 'Export scale; default 1.' },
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
 * @returns {Promise<ToolOutcome>} op result with any image blocks.
 */
async function callTool(name, args) {
  switch (name) {
    case 'figma_file_bind':
      return { result: await request('file.bind') }
    case 'figma_design_system':
      return { result: await request('design.system', {
        include: args.include,
        ...(args.query === undefined ? {} : { query: args.query }),
      }) }
    case 'figma_page_create':
      return { result: await request('page.create', { name: args.name, ...(args.index === undefined ? {} : { index: args.index }) }) }
    case 'figma_node_create': {
      // Some MCP clients serialize oneOf parameters as JSON strings; accept both forms.
      let spec = args.spec
      if (typeof spec === 'string') {
        try { spec = JSON.parse(spec) } catch { throw new BridgeError('INTERNAL', 'spec string must be valid JSON') }
      }
      const trees = Array.isArray(spec) ? spec : [spec]
      if (trees.length === 0) throw new BridgeError('INTERNAL', 'spec must hold at least one node')
      const result = await request('node.create', { parentId: args.parentId, spec }, {
        dryRun: args.dryRun === true,
        idempotencyKey: args.idempotencyKey,
      })
      return { result }
    }
    case 'figma_node_update': {
      const nodeIds = args.nodeIds ?? (args.nodeId === undefined ? [] : [args.nodeId])
      if (nodeIds.length === 0) throw new BridgeError('INTERNAL', 'nodeId or nodeIds is required')
      const result = await request('node.update', { nodeIds, props: args.props ?? {} }, {
        idempotencyKey: args.idempotencyKey,
      })
      return { result }
    }
    case 'figma_node_delete':
      return { result: await request('node.delete', { nodeIds: args.nodeIds }, {
        idempotencyKey: args.idempotencyKey,
      }) }
    case 'figma_nodes_read':
      return { result: await request('node.read', {
        nodeIds: args.nodeIds,
        depth: args.depth ?? 2,
      }) }
    case 'figma_export': {
      const exported = await request('node.export', {
        nodeIds: args.nodeIds,
        scale: typeof args.scale === 'number' && args.scale > 0 ? args.scale : 1,
      })
      const { images = [], ...summary } = exported
      return { result: summary, images }
    }
    case 'figma_variable_upsert':
      return { result: await request('variable.upsert', {
        collections: args.collections,
        variables: args.variables,
        values: args.values,
      }, {
        idempotencyKey: args.idempotencyKey,
      }) }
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
        serverInfo: { name: 'figma-bridge', version: '0.2.0' },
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
      const { result, images } = await callTool(params?.name, params?.arguments ?? {})
      writeRpc({
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            { type: 'text', text: JSON.stringify(result, null, 2) },
            ...(images ?? []).map((image) => ({ type: 'image', data: image.data, mimeType: image.mimeType })),
          ],
          isError: false,
        },
      })
    } catch (error) {
      const code = error instanceof BridgeError ? error.code : 'INTERNAL'
      const detail = error instanceof BridgeError && error.detail !== undefined ? ` ${JSON.stringify(error.detail)}` : ''
      writeRpc({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: `${code}: ${error.message}${detail}` }],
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
  process.stderr.write(`figma-bridge: op timeout ${OP_TIMEOUT_MS} ms, cancel grace ${CANCEL_GRACE_MS} ms, heartbeat ${HEARTBEAT_MS} ms\n`)
  const heartbeatTimer = setInterval(heartbeat, HEARTBEAT_MS)
  heartbeatTimer.unref()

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
    clearInterval(heartbeatTimer)
    release('the relay is shutting down')
    await ws.close()
    process.exit(0)
  }
  process.on('SIGINT', () => void shutdown())
  process.on('SIGTERM', () => void shutdown())
  lines.on('close', () => void shutdown())
}

await main()
