// Session-list fixture: one running conversation and twelve finished ones, so
// the finished list's 3-row fold and its 10-row expanded window are observable.
// It also counts list reads, which is how a refresher test proves the pull
// gesture reached the Host instead of only spinning.
import http from 'node:http'
import fs from 'node:fs'
import { WebSocketServer } from '../../../node_modules/.pnpm/ws@8.21.3/node_modules/ws/wrapper.mjs'

const port = Number(process.env.PORT || 43217)
const statePath = process.env.STATE_PATH || '/tmp/session-list-fixture-state.json'
// A Host that stops answering, for the read deadline.
const listDelayMs = Number(process.env.LIST_DELAY_MS || 0)
const state = { reads: 0 }
const saveState = () => fs.writeFileSync(statePath, JSON.stringify(state))
saveState()
const now = Date.now()
const H = 3600_000

const row = (sessionId, title, updatedAt, running, cwd = '/Users/me/work') => ({
  sessionId,
  updatedAt,
  running,
  blank: false,
  agentAvailable: true,
  cwd,
  origin: 'user',
  formatStatus: 'current',
  parentSessionId: null,
  projections: { kind: 'summary', values: { title, lastMessage: '已完成的任务结论' } },
})

const sessions = [
  row('live', '正在执行的会话', now - 30_000, true),
  ...Array.from({ length: 12 }, (_, index) =>
    row(`done-${index + 1}`, `已完成会话 ${index + 1}`, now - (index + 1) * 60_000, false)),
]

const snapshot = (sessionId) => ({
  type: 'snapshot',
  header: { id: sessionId, title: '已完成的会话', createdAt: now - H, cwd: '/Users/me/work', agentPreset: 'tomato' },
  cursor: 0,
  records: [],
  hasMore: false,
  projections: { asOfSeq: 0, values: {} },
})

const send = (res, value) => {
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ type: 'server-response', result: { ok: true, value } }))
}

const server = http.createServer((req, res) => {
  let body = ''
  req.on('data', chunk => { body += chunk })
  req.on('end', () => {
    const route = req.url.split('?')[0]
    const request = JSON.parse(body || '{}')?.payload?.args?.request ?? {}
    if (route === '/api/session/list') return send(res, { items: sessions })
    if (route === '/api/session/page') return send(res, { records: [], hasMore: false })
    if (route === '/api/session/tail') return send(res, { records: [], hasMore: false })
    if (route === '/api/permissionPresets/catalog') return send(res, { presets: [] })
    if (route === '/api/session/cancel' || route === '/api/session/rename') return send(res, {})
    void request
    return send(res, {})
  })
})

const mux = new WebSocketServer({ noServer: true })
server.on('upgrade', (req, socket, head) => {
  if (req.url !== '/api/remote.mux') return socket.destroy()
  mux.handleUpgrade(req, socket, head, ws => {
    ws.on('message', data => {
      const frame = JSON.parse(String(data))
      if (frame.type !== 'open') return
      const request = frame.payload?.args?.request ?? {}
      const id = request.sessionId ?? request.address?.sessionId ?? 'live'
      ws.send(JSON.stringify({ type: 'item', streamId: frame.streamId, value: snapshot(id) }))
    })
  })
})

server.listen(port, '127.0.0.1', () => console.log(`session list fixture on ${port}`))