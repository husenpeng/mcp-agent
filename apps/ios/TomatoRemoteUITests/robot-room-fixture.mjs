// Current Robot + WorkTeam UI fixture: standard conversations, automated Runs,
// room messages, approvals, Tickets and full-spec settings.
import http from 'node:http'
import { WebSocketServer } from '../../../node_modules/.pnpm/ws@8.21.3/node_modules/ws/wrapper.mjs'

const port = Number(process.env.PORT || 43216)
const now = Date.now()
const robotRef = { spec: 'spec-weekly', revision: 1 }
const weekly = {
  id: 'robot-weekly', name: '周报助手', spec: robotRef, state: 'running', createdAt: now - 1000,
}
const brief = {
  id: 'robot-brief', name: '简报助手', spec: { spec: 'spec-brief', revision: 1 }, state: 'idle', createdAt: now - 900,
}
const spec = (id, name) => ({
  ref: id === robotRef ? robotRef : { spec: id, revision: 1 },
  spec: {
    name,
    description: '整理并交付清晰结论',
    goal: { mission: '把材料整理成可执行结论', successCriteria: ['结论可读'], triggers: [{ kind: 'manual' }], strategy: 'plan', stopConditions: [], failurePolicy: 'fail', budget: { tokens: 100000, millis: 600000, cost: 0, toolCalls: 100 }, maxConcurrentRuns: 1 },
    capability: { workspaceRoots: [], skills: [], plugins: [], mcpServers: [] },
  },
  publishedAt: now - 800,
})
const activeRun = {
  id: 'run-current', robot: weekly.id, spec: robotRef, state: 'running',
  input: { message: '整理本周工作' }, startedAt: now - 500, sessionId: 'run-session',
}
const runs = [activeRun]
const robotSnapshot = () => ({ specs: [spec(robotRef, weekly.name), spec('spec-brief', brief.name)], robots: [weekly, brief], runs, templates: [] })

const member = (id, role) => ({
  id,
  robot: { spec: `spec-${id}`, revision: 1 },
  displayName: id === 'supervisor' ? '主管' : '策划',
  role,
  wake: { kind: role === 'coordinator' ? 'all-human' : 'mention' },
  a2a: { canAddress: '*', accepts: ['request', 'delegate', 'handoff', 'reply'], requiresApproval: [] },
  budget: { turnInputTokens: 48000, turnOutputTokens: 6000, dailyTokens: 600000 },
  enabled: true,
})
const room = {
  id: 'room-launch', revision: 1, state: 'active', createdAt: now - 700, updatedAt: now - 700,
  spec: {
    name: '发布团队', charter: '把新品发布拆成可验收的工作', members: [member('supervisor', 'coordinator'), member('writer', 'worker')],
    routing: { humanDefault: 'coordinator', coordinator: 'supervisor', maxFanout: 3, floor: 1 },
    guard: { maxDepth: 4, episodeTurns: 12 },
    budget: { dailyTokens: 3000000, softLimitRatio: 0.8 },
    context: { window: 20, messageChars: 1500, summaryChars: 1200, triggerChars: 6000 },
    review: { selfReview: true, acceptance: true, maxRounds: 3 },
  },
}
const messages = [
  { id: 'm-human', room: room.id, seq: 1, episode: 'episode-1', kind: 'chat', text: '把新品发布拆成三步', author: { kind: 'human', id: 'operator', name: '你' }, mentions: [], at: now - 400, depth: 0 },
  { id: 'm-activity', room: room.id, seq: 2, episode: 'episode-1', kind: 'activity', text: '先整理发布框架', author: { kind: 'member', id: 'writer' }, mentions: [], activity: { label: '整理框架', tools: ['write'], done: true }, sessionRef: { sessionId: 'room-room-launch-writer', turn: 1 }, at: now - 300, depth: 1 },
  { id: 'm-approval', room: room.id, seq: 3, episode: 'episode-1', kind: 'approval', text: '允许策划继续委派设计？', author: { kind: 'member', id: 'writer' }, mentions: [], approval: { id: 'approval-1', at: now - 200 }, at: now - 200, depth: 1 },
]
const work = [{
  ticket: 'ticket-1', room: room.id, thread: `${room.id}#1`, member: 'writer', subject: '整理发布框架',
  sender: 'human:operator', strength: 'explicit', state: 'ready', rounds: 1,
  review: { rounds: 1, findings: [] }, at: now - 250,
}]
const roomSnapshot = () => ({ rooms: [room] })
const sessions = [{
  sessionId: 'ordinary', title: '普通会话', updatedAt: now, running: false, blank: false, agentAvailable: false,
  projections: { values: { title: '普通会话', lastMessage: '你好' } },
}, {
  sessionId: 'run-session', title: '周报助手运行', updatedAt: now - 100, running: true, blank: false, agentAvailable: true,
  projections: { values: { title: '周报助手运行', robotRun: { robotId: weekly.id, runId: activeRun.id } } },
}]

function snapshot(sessionId, title) {
  return {
    type: 'snapshot',
    header: { id: sessionId, title, createdAt: now - 1000, cwd: '/tmp/work', agentPreset: sessionId === 'robot-conv-1' ? 'robot:robot-weekly' : 'tomato' },
    cursor: 0,
    records: [],
    hasMore: false,
    projections: { asOfSeq: 0, values: sessionId === 'robot-conv-1' ? { robotConversation: { robotId: weekly.id } } : {} },
  }
}

const send = (res, status, value) => {
  const body = JSON.stringify(value)
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) })
  res.end(body)
}
const ok = (res, body, value) => send(res, 200, { type: 'response', rpcId: body.rpcId, result: { ok: true, value } })
const readBody = (req, next) => {
  let text = ''
  req.on('data', chunk => { text += chunk })
  req.on('end', () => next(JSON.parse(text || '{}')))
}

const watchers = new Set()
function emit(ws, value) {
  ws.send(JSON.stringify({ type: 'item', streamId: ws.streamId, value }))
}
function broadcast(endpoint, value) {
  for (const ws of watchers) {
    if (ws.endpoint === endpoint && ws.readyState === ws.OPEN) emit(ws, value)
  }
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${port}`)
  if (req.method !== 'POST') return send(res, 200, {})
  readBody(req, body => {
    const route = url.pathname
    const request = body.payload?.args?.request ?? {}
    if (route === '/api/session/list') return ok(res, body, { items: sessions })
    if (route === '/api/robot/prepareConversation') return ok(res, body, { presetId: `robot:${request.robotId}` })
    if (route === '/api/robot/openConversation') return ok(res, body, { sessionId: 'robot-conv-1' })
    if (route === '/api/robot/installRobot') {
      const robot = request.robotId === weekly.id ? { ...weekly, installation: { ref: robotRef, installedAt: Date.now() } } : brief
      return ok(res, body, robot)
    }
    if (route === '/api/robot/removeRobot') return ok(res, body, {})
    if (route === '/api/robot/start') {
      const run = {
        id: `run-${runs.length + 1}`, robot: request.robotId, spec: { spec: 'spec-brief', revision: 1 },
        state: 'running', input: { message: request.message }, startedAt: Date.now(), sessionId: 'run-session',
      }
      runs.push(run)
      broadcast('robot/watch', robotSnapshot())
      return ok(res, body, run)
    }
    if (route === '/api/robot/cancel' || route === '/api/robot/interrupt' || route === '/api/robot/correct') return ok(res, body, {})
    if (route === '/api/room/messages') {
      const after = Number(request.afterSeq ?? 0)
      return ok(res, body, messages.filter(message => message.seq > after).slice(0, Number(request.limit ?? 200)))
    }
    if (route === '/api/room/work') return ok(res, body, work)
    if (route === '/api/room/post') {
      const message = {
        id: `m-${messages.length + 1}`, room: room.id, seq: messages.length + 1, episode: 'episode-1', kind: 'chat',
        text: request.text, author: { kind: 'human', id: 'operator', name: '你' }, mentions: request.mentions ?? [], at: Date.now(), depth: 0,
      }
      messages.push(message)
      return ok(res, body, message)
    }
    if (route === '/api/room/publish') {
      room.spec = request.spec
      room.revision += 1
      room.updatedAt = Date.now()
      broadcast('room/watch', roomSnapshot())
      return ok(res, body, room)
    }
    if (route === '/api/room/pause') {
      room.state = request.paused ? 'paused' : 'active'
      broadcast('room/watch', roomSnapshot())
      return ok(res, body, room)
    }
    if (route === '/api/room/resume' || route === '/api/room/relaxOnce' || route === '/api/room/endEpisode' || route === '/api/room/approve') {
      room.state = 'active'
      broadcast('room/watch', roomSnapshot())
      return ok(res, body, room)
    }
    if (route === '/api/session/page') return ok(res, body, { records: [], hasMore: false })
    if (route === '/api/permissionPresets/catalog') return ok(res, body, { presets: [] })
    return ok(res, body, {})
  })
})

const mux = new WebSocketServer({ noServer: true })
server.on('upgrade', (req, socket, head) => {
  if (req.url !== '/api/remote.mux') return socket.destroy()
  mux.handleUpgrade(req, socket, head, ws => {
    ws.on('message', data => {
      const frame = JSON.parse(String(data))
      if (frame.type !== 'open') return
      ws.streamId = frame.streamId
      ws.endpoint = frame.endpoint
      watchers.add(ws)
      if (frame.endpoint === 'robot/watch') emit(ws, robotSnapshot())
      else if (frame.endpoint === 'room/watch') emit(ws, roomSnapshot())
      else if (frame.endpoint === 'session/follow') {
        const id = frame.payload?.args?.request?.sessionId ?? frame.payload?.args?.request?.address?.sessionId ?? 'robot-conv-1'
        emit(ws, snapshot(id, id === 'robot-conv-1' ? weekly.name : '对话记录'))
      }
    })
    ws.on('close', () => watchers.delete(ws))
  })
})

server.listen(port, '127.0.0.1', () => console.log(`robot room fixture on ${port}`))