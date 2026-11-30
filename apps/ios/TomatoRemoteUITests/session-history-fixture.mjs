// Session Host for the real iOS transcript UI tests: one conversation that pages
// back through sixty messages, and one that fits the screen until the dock grows
// under it.
import http from 'node:http'
import fs from 'node:fs'
import { WebSocketServer } from '../../../node_modules/.pnpm/ws@8.21.3/node_modules/ws/wrapper.mjs'

const port = Number(process.env.PORT || 43204)
const statePath = process.env.STATE_PATH || '/tmp/session-history-fixture-state.json'
const delayMs = Number(process.env.PAGE_DELAY_MS || 1800)
// `FOLLOW_SILENT=1` accepts the follow stream and never sends a frame: the
// conversation that must report its failed opening instead of loading forever.
const silentFollow = process.env.FOLLOW_SILENT === '1'
const state = { pageRequests: 0, follows: 0 }
const save = () => fs.writeFileSync(statePath, JSON.stringify(state))
save()

const message = (seq, text) => ({
  type: 'assistant/message',
  seq,
  time: 1764000000000 + seq * 1000,
  data: {
    type: 'assistant/message',
    message: {
      role: 'assistant',
      content: [{
        type: 'text',
        text: text || `历史消息 ${seq}：这是一段用于验证滚动位置的历史回复，包含足够的内容让列表超过一屏。分页插入消息后，读者正在看的这一行应该保持不动。`
      }]
    }
  }
})
const records = (items) => items.map((event) => ({ type: 'event', event }))

// `s2` page-backs through sixty messages. `s4` is the other case a transcript
// has: everything it holds fits the screen while the dock is at rest, so the
// dock growing is the only thing that makes it scroll.
const sessions = new Map()
sessions.set('s2', {
  title: '历史滚动验证',
  lastMessage: '历史消息 60',
  events: Array.from({ length: 60 }, (_, index) => message(index + 1)),
  hasMore: true
})
// `s4` is addressed directly by `-TOMATO_CHAT_FIXTURE`, so it stays out of
// `/api/session/list`: a second listed Session would add the row prefetch reads
// the history-scroll test counts.
sessions.set('s4', {
  title: '刚好一屏',
  lastMessage: '短对话 5',
  events: Array.from({ length: 5 }, (_, index) => message(index + 1, `短对话 ${index + 1}：${'这一屏正好放得下整段对话，输入框长高以后它才开始滚动。'.repeat(2)}`)),
  hasMore: false
})

const summaryOf = (sessionId) => {
  const session = sessions.get(sessionId)
  return {
    sessionId,
    title: session.title,
    preview: session.lastMessage,
    cwd: '/Users/test/tomatoHarness',
    project: 'tomatoHarness',
    projectName: 'tomatoHarness',
    lastActivity: Date.now(),
    running: false,
    blank: false,
    agentAvailable: true,
    agentPreset: 'tomato',
    updatedAt: Date.now(),
    createdAt: Date.now() - 3600000,
    messageCount: session.events.length,
    turnCount: session.events.length,
    isSubagent: false,
    parentSessionId: null,
    formatStatus: null,
    origin: null,
    projections: {
      kind: null,
      asOfSeq: session.events.length,
      values: { title: session.title, lastMessage: session.lastMessage }
    }
  }
}

/// The Session an RPC body or a mux frame addresses, wherever the address sits.
/// `session/page` and `session/follow` wrap it differently, and the mux frame
/// adds a payload layer of its own.
const addressId = (value) => {
  if (!value || typeof value !== 'object') return undefined
  if (value.address && typeof value.address === 'object' && value.address.sessionId) {
    return value.address.sessionId
  }
  for (const child of Object.values(value)) {
    const found = addressId(child)
    if (found) return found
  }
  return undefined
}

const sessionFor = (value) => sessions.get(addressId(value)) || sessions.get('s2')

function snapshot(requested) {
  const sessionId = sessions.has(requested) ? requested : 's2'
  const session = sessions.get(sessionId)
  const cursor = session.events.length
  return {
    type: 'snapshot',
    header: {
      id: sessionId,
      title: session.title,
      createdAt: Date.now() - 3600000,
      cwd: '/Users/test/tomatoHarness',
      agentPreset: 'tomato'
    },
    cursor,
    records: records(session.events.slice(-10)),
    hasMore: session.hasMore,
    projections: { asOfSeq: cursor, values: {} }
  }
}

const send = (res, status, value) => {
  const body = JSON.stringify(value)
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) })
  res.end(body)
}
const ok = (res, body, value) => send(res, 200, {
  type: 'response',
  rpcId: body.rpcId,
  result: { ok: true, value }
})

const server = http.createServer(async (req, res) => {
  let raw = ''
  for await (const chunk of req) raw += chunk
  const body = raw ? JSON.parse(raw) : {}
  console.log(req.method, req.url)
  if (req.url === '/__state') return send(res, 200, state)
  if (req.url === '/api/session/list') {
    return ok(res, body, { items: [summaryOf('s2')] })
  }
  if (req.url === '/api/permissionPresets/catalog') return ok(res, body, { options: [], defaultOptions: [], defaultPreset: '' })
  if (req.url === '/api/session/modelCatalog') return ok(res, body, {
    providers: [], defaults: { providerId: 'mock', model: 'mock', reasoningEffort: null },
    selection: null, allowedEfforts: ['low', 'medium', 'high']
  })
  if (req.url === '/api/session/page') {
    state.pageRequests += 1
    save()
    // Silent mode has nothing to serve: the conversation must report a failed
    // opening rather than paint a page and look healthy.
    if (silentFollow) return ok(res, body, { records: [], hasMore: false })
    const request = body.payload?.args?.request || body.args?.request || {}
    const session = sessionFor(request)
    // Both bounds name the first sequence a page must exclude: the app pages
    // back from the oldest sequence it holds, and a page that repeated it would
    // never move the reader.
    const before = Number(request.beforeSeq || request.throughSeq || session.events.length)
    const candidates = session.events.filter((event) => event.seq < before)
    const page = candidates.slice(-10)
    const hasMore = page.length > 0 && page[0].seq > 1
    await new Promise((resolve) => setTimeout(resolve, delayMs))
    return ok(res, body, { records: records(page), hasMore })
  }
  if (req.url === '/api/session/follow') {
    state.follows += 1
    save()
    res.writeHead(200, {
      'content-type': 'application/json',
      'cache-control': 'no-cache',
      'transfer-encoding': 'chunked'
    })
    if (!silentFollow) res.write(`${JSON.stringify(snapshot(addressId(body)))}\n`)
    req.on('close', () => res.end())
    return
  }
  if (req.url === '/api/session/control') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-cache' })
    req.on('close', () => res.end())
    return
  }
  if (req.url === '/api/session/prompt' || req.url === '/api/session/send') return ok(res, body, {})
  return ok(res, body, {})
})

const mux = new WebSocketServer({ noServer: true })
server.on('upgrade', (req, socket, head) => {
  if (req.url !== '/api/remote.mux') {
    socket.destroy()
    return
  }
  mux.handleUpgrade(req, socket, head, (ws) => {
    ws.on('message', (raw) => {
      const frame = JSON.parse(String(raw))
      if (frame.type !== 'open') return
      console.log('WS open', frame.endpoint)
      if (frame.endpoint === 'session/follow') {
        state.follows += 1
        save()
        if (!silentFollow) {
          ws.send(JSON.stringify({ type: 'item', streamId: frame.streamId, value: snapshot(addressId(frame)) }))
        }
      }
      // Follow and control deliberately stay open. The app may send more opens
      // on this same socket; each snapshot is correlated by its own streamId.
    })
  })
})

server.listen(port, '127.0.0.1', () => console.log(`session history fixture on ${port}`))
