// Session Host for the failed-turn UI test: one conversation whose running
// turn ends in the rate-limit error a relay answers at its token limit. The
// list keeps saying the Session runs, so nothing but the turn's own `turn/end`
// can settle the conversation.
//
//   PORT=43211 node apps/ios/TomatoRemoteUITests/failed-turn-fixture.mjs
//
// A real phone cannot reach the Mac's loopback: `HOST=<LAN address>` binds the
// fixture where the phone can read it.
//
// Then run `TomatoRemoteUITests/FailedTurnTests` with
// `TOMATO_UITEST_HOST_FAILED_TURN=http://127.0.0.1:43211`. `xcodebuild test`
// does not hand the shell's environment to a simulator UI-test runner, so the
// variable goes into the `TomatoRemoteUITests` target's `EnvironmentVariables`
// of the `.xctestrun` that `xcodebuild build-for-testing` writes, and the test
// runs with `xcodebuild test-without-building -xctestrun <file>`. Without the
// variable the test skips.
//
// `GET /__state` reports the follow opens and how far the live replay got.
import http from 'node:http'
import { WebSocketServer } from '../../../node_modules/.pnpm/ws@8.21.3/node_modules/ws/wrapper.mjs'

const port = Number(process.env.PORT || 43211)
const host = process.env.HOST || '127.0.0.1'
const pace = Number(process.env.PACE_MS || 150)
// Silence before the opening snapshot: the conversation stays "connecting"
// this long, the way a slow tunnel handshake keeps it.
const holdMs = Number(process.env.FOLLOW_HOLD_MS || 300)
const sessionId = 'session-failed-turn'
const state = { followOpens: 0, liveSent: 0, liveDone: false }

const now = Date.now()
const failure = '429: {"code":"","message":"您的token已达到TPM限制：每分钟最多使用2000000个令牌 (request id: 53dd8e96)","type":"blueai_api_error"}'
// Every stamp is in the past, a second apart, the way a real log reads.
const event = (type, seq, data) => ({ type, seq, time: now - (14 - seq) * 1000, data })
// One finished turn is the history; the failing turn arrives live.
const history = [
  event('turn/start', 1, { turn: 1 }),
  event('user/message', 2, { content: [{ type: 'text', text: '你好' }], source: { kind: 'user' } }),
  event('assistant/message', 3, { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: '你好！有什么需要我帮忙的吗？' }] } }),
  event('turn/end', 4, { turn: 1, reason: { kind: 'completed' } })
]
const live = [
  event('turn/start', 5, { turn: 2 }),
  event('step/start', 6, { turn: 2, step: 1 }),
  event('assistant/attempt', 7, {
    turn: 2, step: 1,
    stream: [
      { type: 'chunk', time: now, chunk: { type: 'usage', usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 } } },
      { type: 'chunk', time: now, chunk: { type: 'finish', reason: { kind: 'error', failure: { message: failure, code: 'RATE_LIMIT' } } } }
    ]
  }),
  event('llm/retry', 8, { turn: 2, step: 1, retry: 1 }),
  event('step/end', 9, { turn: 2, step: 1 }),
  event('turn/end', 10, { turn: 2, reason: { kind: 'error', error: { message: failure, code: 'RATE_LIMIT' } } })
]
const row = {
  sessionId, cwd: '/Users/test/tomatoHarness', running: true, blank: false, agentAvailable: true,
  updatedAt: now, createdAt: now - 3600_000, messageCount: history.length, turnCount: 1,
  isSubagent: false, parentSessionId: null, formatStatus: 'current', origin: null,
  projections: { kind: 'cached', asOfSeq: history.length, values: { title: '失败回合', agentPreset: 'standard' } }
}
const records = (items) => items.map((event) => ({ type: 'event', event }))
const send = (res, status, value) => {
  const body = JSON.stringify(value)
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) })
  res.end(body)
}
const ok = (res, body, value) => send(res, 200, { type: 'server-response', rpcId: body.rpcId, result: { ok: true, value } })

const server = http.createServer(async (req, res) => {
  let raw = ''
  for await (const chunk of req) raw += chunk
  const body = raw ? JSON.parse(raw) : {}
  if (req.url === '/__state') return send(res, 200, state)
  if (req.url === '/api/session/list') return ok(res, body, { items: [row] })
  if (req.url === '/api/permissionPresets/catalog') return ok(res, body, { options: [], defaultOptions: [], defaultPreset: '' })
  if (req.url === '/api/session/modelCatalog') return ok(res, body, { default: null, routableProviders: [], groups: [], failures: [] })
  if (req.url === '/api/session/page') {
    const request = body.payload?.args?.request ?? {}
    const before = Number(request.beforeSeq ?? request.throughSeq ?? history.length)
    const page = history.filter((item) => item.seq < before)
    return ok(res, body, { records: records(page), hasMore: false })
  }
  return ok(res, body, {})
})

const mux = new WebSocketServer({ noServer: true })
server.on('upgrade', (req, socket, head) => {
  if (req.url !== '/api/remote.mux') return socket.destroy()
  mux.handleUpgrade(req, socket, head, (ws) => {
    const item = (streamId, value) => {
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'item', streamId, value }))
    }
    ws.on('message', (raw) => {
      const frame = JSON.parse(String(raw))
      if (frame.type !== 'open') return
      if (frame.endpoint === '$events') return item(frame.streamId, { type: 'ready', clientId: 'fixture' })
      if (frame.endpoint !== 'session/follow') return
      state.followOpens += 1
      // Every follow replays the failing turn, so a reader who reopens the
      // conversation sees it fail again.
      let index = 0
      let revision = 1
      const tick = () => {
        if (ws.readyState !== 1) return
        const next = live[index]
        if (next === undefined) { state.liveDone = true; return }
        if (next.type === 'assistant/attempt') {
          const attemptId = `attempt-${next.seq}`
          const chunks = next.data.stream
          item(frame.streamId, { type: 'assistant-stream', frame: { type: 'start', attemptId, revision: ++revision, startedAfterSeq: next.seq - 1, turn: next.data.turn, step: next.data.step } })
          chunks.forEach((chunk, at) => item(frame.streamId, { type: 'assistant-stream', frame: { type: 'chunk', attemptId, revision: ++revision, index: at, time: chunk.time, chunk: chunk.chunk } }))
          item(frame.streamId, { type: 'assistant-stream', frame: { type: 'end', attemptId, revision: ++revision, index: chunks.length } })
        }
        item(frame.streamId, { type: 'event', event: next })
        state.liveSent = next.seq
        index += 1
        setTimeout(tick, pace)
      }
      // The opening lands after `holdMs`: until then the conversation reads as
      // connecting, the state a return to the foreground used to restart.
      setTimeout(() => {
        if (ws.readyState !== 1) return
        item(frame.streamId, {
          type: 'snapshot',
          header: { id: sessionId, createdAt: row.createdAt, cwd: row.cwd, agentPreset: 'standard' },
          projections: { asOfSeq: history.length, values: row.projections.values },
          cursor: history.length, records: records(history), hasMore: false, assistantStream: { revision: 1 }
        })
        setTimeout(tick, 300)
      }, holdMs)
    })
    ws.on('error', () => {})
  })
})

server.listen(port, host, () => console.log(`failed-turn fixture on ${host}:${port} · ${sessionId}`))
