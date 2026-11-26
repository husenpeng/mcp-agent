/**
 * tomato-work-bridge host half.
 * Function plugin: registers the universal work engine behind same-origin
 * `/api/workbridge/*` fetch routes (owner-only) plus an SSE event stream.
 * State (config / sessions / tasks) lives in this plugin's closure, persisted
 * under the profile storage dir; no module-level singletons.
 * @module tomato-work-bridge
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { DESCRIPTORS, getDescriptor, descriptorSummary } from './descriptors.mjs'
import { detectWork, runTask, syncModels, discoverAuth, setDescriptors } from './engine.mjs'
import { qrMatrix } from './qr.mjs'
import { IlinkChannel } from './ilink-channel.mjs'
import { answerWithContext } from './ilink-answer.mjs'
import { createInstaller } from './installer.mjs'
import { createAuthManager } from './auth.mjs'
import { createGuiManager } from './gui.mjs'
import { createGuiAgentRunner } from './gui-agent.mjs'

setDescriptors(DESCRIPTORS)

export const name = 'work-bridge'
export const inject = ['connection', 'agents', 'agentDefaultModel', 'workspaceRegistry', 'permissionPresets', 'sessionTitle']

const HOME = os.homedir()
const readJsonSafe = p => { try { return JSON.parse(fs.readFileSync(p, 'utf8')) } catch { return null } }
const maskKey = k => !k ? '' : k.length <= 8 ? '••••' : `${k.slice(0, 4)}••••${k.slice(-4)}`

/** Per-plugin durable state root under the profile storage directory. */
function stateRoot(ctx) {
  const base = process.env.TOMATO_HOME || path.join(HOME, '.tomato')
  const dir = path.join(base, 'storages', 'work-bridge')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

export function apply(ctx) {
  const ROOT = stateRoot(ctx)
  const CONFIG_FILE = path.join(ROOT, 'config.json')
  const SESSIONS_FILE = path.join(ROOT, 'sessions.json')
  const TASK_LOGS = path.join(ROOT, 'task-logs')
  const WORKSPACES = path.join(ROOT, 'workspaces')

  /* ── config ── */
  function defaultConfigFor(d) {
    const auth = discoverAuth(d)
    return { baseUrl: auth.baseUrl || d.defaults?.baseUrl || '', apiKey: auth.apiKey || '', envKey: auth.envKey || d.auth?.envKey || '', model: auth.defaultModel || d.defaults?.model || '', aliases: auth.aliases || d.models?.aliases || {}, models: [], workspace: path.join(WORKSPACES, d.id), permission: d.permissions?.[0]?.id || 'read-only', allowedTools: '', syncedAt: null, overrides: {}, ...(d.transport === 'gui' ? { guiConfirmedAt: null } : {}) }
  }
  let config = readJsonSafe(CONFIG_FILE) || {}
  for (const d of DESCRIPTORS) if (!config[d.id]) config[d.id] = defaultConfigFor(d)
  const saveConfig = () => {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2), { mode: 0o600 })
    fs.chmodSync(CONFIG_FILE, 0o600)
  }
  if (!fs.existsSync(CONFIG_FILE)) saveConfig()
  else fs.chmodSync(CONFIG_FILE, 0o600)
  const maskedConfig = id => { const c = config[id] || {}; return { ...c, apiKey: c.apiKey ? maskKey(c.apiKey) : '', hasKey: !!c.apiKey } }

  /* ── WeChat iLink channel ── */
  const ILINK_CONFIG_FILE = path.join(ROOT, 'ilink.json')
  const ILINK_STATE_FILE = path.join(ROOT, 'ilink', 'state.json')
  const ILINK_HISTORY_FILE = path.join(ROOT, 'ilink', 'history.json')
  // Defaults follow the profile's default answer route; both fields stay editable on the card.
  const defaultProvider = () => DESCRIPTORS.find(d => d.id === config.defaultWork) || null
  const defaultRoute = () => {
    const provider = defaultProvider()
    return { baseUrl: provider?.baseUrl || '', model: provider?.model || '' }
  }
  const ILINK_DEFAULTS = { ...defaultRoute(), apiKey: '', system: '', keyEnv: 'BLUEAI_API_KEY' }
  // The file is the single source of truth: WeChat commands write it directly,
  // so every read re-loads it instead of caching a stale in-memory copy.
  const liveIlinkConfig = () => ({ ...ILINK_DEFAULTS, ...(readJsonSafe(ILINK_CONFIG_FILE) || {}) })
  const saveIlinkConfig = config => fs.writeFileSync(ILINK_CONFIG_FILE, JSON.stringify(config, null, 2), { mode: 0o600 })
  const maskIlink = () => {
    const c = liveIlinkConfig()
    return { baseUrl: c.baseUrl, model: c.model, system: c.system, apiKey: c.apiKey ? maskKey(c.apiKey) : '', hasKey: !!c.apiKey,
      // The answer model reuses the profile's gateway credential when no key is stored here.
      keySource: c.apiKey ? 'ilink' : 'gateway' }
  }
  // Owner configuration commands live in ilink-commands.mjs, resolved by the
  // channel per message so they hot-reload without re-running this entry.
  // The answer callback re-reads ilink.json each call so a command's write
  // applies to the very next answer.
  const ilink = new IlinkChannel({
    ctx,
    stateFile: ILINK_STATE_FILE,
    historyFile: ILINK_HISTORY_FILE,
    log: { info: message => ctx.logger.info(message), error: message => ctx.logger.error(message) },
    answer: (text, meta) => {
      const c = liveIlinkConfig()
      const key = c.apiKey || process.env[c.keyEnv || 'BLUEAI_API_KEY'] || defaultProvider()?.apiKey || ''
      return answerWithContext(
        { baseUrl: c.baseUrl, apiKey: key, model: c.model, system: c.system, history: limit => ilink.history(limit) },
        text, meta,
      )
    },
  })
  ilink.start()
  ctx.effect(() => () => ilink.dispose(), 'work-bridge: iLink consumer')

  /**
   * Render one QR matrix as an SVG: dark modules on a quiet light zone.
   * @param text - the URL the code encodes.
   * @returns the SVG source.
   */
  function qrSvg(text) {
    const matrix = qrMatrix(text)
    const paths = []
    for (let row = 0; row < matrix.size; row++) {
      let start = -1
      for (let column = 0; column <= matrix.size; column++) {
        const dark = column < matrix.size && matrix.cells[row * matrix.size + column] === 1
        if (dark && start < 0) start = column
        if (!dark && start >= 0) { paths.push(`M${start} ${row}h${column - start}v1h-${column - start}z`); start = -1 }
      }
    }
    const quiet = 4
    const size = matrix.size + quiet * 2
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="200" height="200" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><g fill="#171717" transform="translate(${quiet} ${quiet})"><path d="${paths.join('')}"/></g></svg>`
  }

  /* ── sessions ── */
  const sessions = new Map(); let sessionSeq = 0
  const loadSessions = () => { const d = readJsonSafe(SESSIONS_FILE); if (d?.sessions) for (const s of d.sessions) { sessions.set(s.id, s); sessionSeq = Math.max(sessionSeq, s.seq || 0) } }
  const saveSessions = () => fs.writeFileSync(SESSIONS_FILE, JSON.stringify({ sessions: [...sessions.values()] }, null, 2))
  loadSessions()
  const createSession = (work, title) => { const id = `s${++sessionSeq}`; const s = { id, seq: sessionSeq, work, title: title.slice(0, 60), createdAt: Date.now(), taskIds: [] }; sessions.set(id, s); saveSessions(); return s }
  const sessionsOf = work => [...sessions.values()].filter(s => s.work === work).sort((a, b) => b.createdAt - a.createdAt)

  /* ── tasks + SSE ── */
  const tasks = new Map(); let taskSeq = 0; const sseClients = new Set()
  for (const s of sessions.values()) for (const tid of s.taskIds) { const t = readJsonSafe(path.join(TASK_LOGS, `${tid}.json`)); if (t) tasks.set(t.id, t) }
  taskSeq = [...tasks.keys()].reduce((m, k) => Math.max(m, k), 0)
  for (const s of sessions.values()) { const n = s.taskIds.length; s.taskIds = s.taskIds.filter(tid => tasks.has(tid)); if (s.taskIds.length !== n) saveSessions() }
  const persistTask = t => { try { fs.mkdirSync(TASK_LOGS, { recursive: true }); const { proc, timer, beforeFiles, abort, onSettled, ...plain } = t; fs.writeFileSync(path.join(TASK_LOGS, `${t.id}.json`), JSON.stringify(plain)) } catch (e) { ctx.logger.error('work-bridge persist: ' + e.message) } }
  const leaveSse = client => {
    if (!client) return
    clearInterval(client.ping)
    sseClients.delete(client)
    try { client.controller.close() } catch { /* already closed or errored */ }
  }
  const writeSse = (client, line) => {
    try { client.controller.enqueue(client.encoder.encode(line)) } catch { leaveSse(client) }
  }
  const broadcast = ev => { const line = `data: ${JSON.stringify(ev)}\n\n`; for (const c of sseClients) writeSse(c, line) }
  ctx.effect(() => () => { for (const client of [...sseClients]) leaveSse(client) }, 'work-bridge: close event streams')
  const emit = (t, type, p) => { const ev = { taskId: t.id, sessionId: t.sessionId, work: t.app, type, ts: Date.now(), ...p }; t.events.push(ev); broadcast(ev); if (type === 'settled') persistTask(t) }
  const settle = (t, outcome, extra = {}) => { if (t.settled) return; t.settled = true; t.outcome = outcome; t.endedAt = Date.now(); Object.assign(t, extra); emit(t, 'settled', { outcome, usage: t.usage, route: t.route, ...extra }); t.onSettled?.(t) }
  const newTask = o => { const id = ++taskSeq; const t = { id, ...o, attachments: o.attachments || [], startedAt: Date.now(), endedAt: null, settled: false, outcome: null, events: [], usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0, thinkingTokens: 0, costUsd: null, modelUsed: null }, route: { app: o.app, adapter: null, routeType: 'direct', fallbackReason: null, attempts: [] }, proc: null, timer: null, resultText: null }; tasks.set(id, t); return t }

  /* Installation tasks use an existing ready CLI agent. Full access is scoped
     to this task; the user's stored work permissions remain unchanged. */
  function startAgentTask({ target, installer, onActivity, onError }) {
    const agentConfig = config[installer.id] || {}
    const cwd = agentConfig.workspace || path.join(WORKSPACES, installer.id)
    fs.mkdirSync(cwd, { recursive: true })
    const prompt = [
      `请在本机真实安装 ${target.name} CLI，不要只返回安装教程。`,
      `执行安装命令：${target.install.command}`,
      `安装后执行版本验证：${target.install.verify}`,
      '直接使用可用终端执行；不要使用 sudo，不要修改 npm prefix，不要改动其他 work 配置或无关文件。',
      '如果权限或网络导致失败，报告原始错误并停止。只有版本验证成功后才能报告完成。',
    ].join('\n')
    const session = createSession(installer.id, `安装 ${target.name}`)
    const task = newTask({ app: installer.id, prompt, model: agentConfig.model, cwd, permission: 'full-access', fault: null, sessionId: session.id, timeoutMs: 600_000, scrubEnv: true })
    session.taskIds.push(task.id)
    saveSessions()
    const done = new Promise(resolve => { task.onSettled = resolve })
    const agentEmit = (current, type, payload) => {
      emit(current, type, payload)
      if (type === 'step' || type === 'error') onActivity?.(payload.text || payload.message || type)
      if (type === 'error') onError?.(payload.message || payload.text || 'Agent Work execution failed')
    }
    agentEmit(task, 'created', { app: installer.id, prompt, model: task.model, cwd, permission: task.permission, fault: null, sessionId: session.id, sessionTitle: session.title, attachments: [], transport: installer.transport, installationWork: target.id })
    try { runTask(installer, task, agentConfig, { emit: agentEmit, settle, config, saveConfig }) }
    catch (error) { settle(task, 'error', { diagnosis: error.message }) }
    return { taskId: task.id, done }
  }
  const installer = createInstaller({
    descriptors: DESCRIPTORS,
    config,
    detectWork,
    startAgentTask,
    onChange: job => broadcast({ type: 'install', work: job.work, ts: Date.now(), job }),
  })
  const auth = createAuthManager({
    descriptors: DESCRIPTORS,
    config,
    detectWork,
    onChange: job => broadcast({ type: 'auth', work: job.work, ts: Date.now(), job }),
  })
  const gui = createGuiManager({ descriptors: DESCRIPTORS, config, detectWork, saveConfig })
  const guiAgent = createGuiAgentRunner({ ctx, log: ctx.logger })

  /* ── dispatch ── */
  function dispatch(body) {
    const { app, prompt, model, fault } = body
    const d = getDescriptor(app)
    if (!d) return { error: `未知 work: ${app}` }
    const attachments = Array.isArray(body.attachments) ? body.attachments.filter(a => typeof a === 'string' && a.trim()) : []
    if (!prompt?.trim() && !attachments.length) return { error: '任务文本与附件均为空' }
    const c0 = config[app] || {}
    const cwd = c0.workspace || path.join(WORKSPACES, app)
    fs.mkdirSync(cwd, { recursive: true })
    let session = body.sessionId ? sessions.get(body.sessionId) : null
    if (!session || session.work !== app) session = createSession(app, prompt.trim() || attachments[0] || '附件任务')
    let fullPrompt = prompt.trim()
    if (attachments.length) fullPrompt += `${fullPrompt ? '\n\n' : ''}我已上传以下附件到当前工作区，请先读取再完成任务：\n${attachments.map(a => `- ${a}`).join('\n')}`
    const before = snapshotFiles(cwd)
    const task = newTask({ app, prompt: fullPrompt, model: model || c0.model, cwd, permission: c0.permission || d.permissions?.[0]?.id || 'read-only', fault: fault || null, sessionId: session.id })
    task.attachments = attachments; task.beforeFiles = before
    session.taskIds.push(task.id); saveSessions()
    emit(task, 'created', { app, prompt: task.prompt, model: task.model, cwd, permission: task.permission, fault: task.fault, sessionId: session.id, sessionTitle: session.title, attachments, transport: d.transport })
    runTask(d, task, c0, { emit, settle, config, saveConfig, runGuiAgent: guiAgent.run })
    return { taskId: task.id, sessionId: session.id }
  }

  /* ── files ── */
  function snapshotFiles(dir) { const m = {}; if (!fs.existsSync(dir)) return m; for (const d of fs.readdirSync(dir, { withFileTypes: true })) if (d.isFile()) { const p = path.join(dir, d.name); try { m[d.name] = fs.statSync(p).mtimeMs } catch {} } return m }
  function changedFiles(id) { const dir = config[id]?.workspace; if (!dir || !fs.existsSync(dir)) return { dir, files: [] }; const touched = new Map(); for (const t of tasks.values()) { if (t.app !== id || !t.beforeFiles) continue; const now = snapshotFiles(dir); for (const [name, mt] of Object.entries(now)) if (!(name in t.beforeFiles) || t.beforeFiles[name] !== mt) { const prev = touched.get(name); if (!prev || mt > prev.mtime) touched.set(name, { mtime: mt, byTask: t.id, sessionId: t.sessionId, added: !(name in t.beforeFiles) }) } } const files = [...touched.entries()].map(([name, v]) => ({ name, ...v, size: fs.existsSync(path.join(dir, name)) ? fs.statSync(path.join(dir, name)).size : 0 })).sort((a, b) => b.mtime - a.mtime); return { dir, files } }
  function safeWsPath(id, name) { const dir = config[id]?.workspace; if (!dir) throw new Error('无工作区'); const p = path.resolve(dir, name); if (!p.startsWith(path.resolve(dir) + path.sep) && p !== path.resolve(dir)) throw new Error('路径越界'); return p }
  function readWsFile(id, name) { const p = safeWsPath(id, name); if (!fs.existsSync(p) || !fs.statSync(p).isFile()) throw new Error('文件不存在'); if (fs.statSync(p).size > 512 * 1024) throw new Error('文件过大（>512KB）'); return { name, content: fs.readFileSync(p, 'utf8'), size: fs.statSync(p).size } }
  function writeWsFile(id, name, content) { const p = safeWsPath(id, name); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content, 'utf8'); return { name, size: Buffer.byteLength(content, 'utf8') } }
  function browseDirs(target) { const dir = target && fs.existsSync(target) && fs.statSync(target).isDirectory() ? target : HOME; const entries = fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('.')).slice(0, 200).map(d => ({ name: d.name, path: path.join(dir, d.name) })); return { dir, parent: path.dirname(dir), entries } }
  const UPLOAD_MAX = 10 * 1024 * 1024
  function safeUploadName(name) { const b = path.basename(String(name || '')).replace(/[^\w.\-一-龥]/g, '_'); if (!b || b === '.' || b === '..') throw new Error('非法文件名'); return b }
  function uploadAttachment(id, name, buf) { const dir = config[id]?.workspace; if (!dir) throw new Error('无工作区'); fs.mkdirSync(dir, { recursive: true }); const clean = safeUploadName(name); let target = path.join(dir, clean); if (fs.existsSync(target)) { const ext = path.extname(clean), stem = path.basename(clean, ext); let i = 1; while (fs.existsSync(path.join(dir, `${stem}_${i}${ext}`))) i++; target = path.join(dir, `${stem}_${i}${ext}`) } fs.writeFileSync(target, buf); return { name: path.basename(target), size: buf.length } }

  /* ── HTTP helpers ── */
  const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
  const readBody = async req => { try { return await req.json() } catch { return {} } }
  const validId = id => !!getDescriptor(id)
  const taskView = t => ({ id: t.id, app: t.app, prompt: t.prompt, model: t.model, cwd: t.cwd, permission: t.permission, outcome: t.outcome, settled: t.settled, usage: t.usage, route: t.route, startedAt: t.startedAt, endedAt: t.endedAt, result: t.resultText, attachments: t.attachments || [], events: t.events })

  /* ── route table ── */
  const routes = []
  const reg = (p, methods, requestBody, handler) => { routes.push(ctx.connection.fetch.register({ path: p, methods, requestBody, fetch: handler })) }

  reg('/api/workbridge/icon', ['GET'], 'buffered', async req => {
    const descriptor = getDescriptor(new URL(req.url).searchParams.get('id'))
    if (!descriptor) return json({ error: 'unknown work' }, 400)
    const file = path.join(import.meta.dirname, 'assets', 'icons', `${descriptor.icon}.svg`)
    if (!fs.existsSync(file)) return json({ error: 'icon not found' }, 404)
    return new Response(fs.readFileSync(file), { headers: { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'public, max-age=3600' } })
  })
  reg('/api/workbridge/descriptors', ['GET'], 'buffered', async () => json({ descriptors: DESCRIPTORS.map(descriptorSummary) }))
  reg('/api/workbridge/apps', ['GET'], 'buffered', async () => json({ apps: await Promise.all(DESCRIPTORS.map(d => detectWork(d, config[d.id]))) }))
  reg('/api/workbridge/work', ['GET'], 'buffered', async req => {
    const id = new URL(req.url).searchParams.get('id') || DESCRIPTORS[0].id
    if (!validId(id)) return json({ error: 'unknown work' }, 400)
    const app = await detectWork(getDescriptor(id), config[id])
    return json({ app, config: maskedConfig(id), descriptor: getDescriptor(id) })
  })
  // One registration per exact path: the connection registry rejects a second
  // register() on the same path, so GET and POST share one route entry.
  reg('/api/workbridge/config', ['GET', 'POST'], 'buffered', async req => {
    if (req.method === 'GET') return json({ config: Object.fromEntries(DESCRIPTORS.map(d => [d.id, maskedConfig(d.id)])) })
    const b = await readBody(req); const id = b.id; if (!validId(id)) return json({ error: 'unknown work' }, 400); const c = config[id]; for (const k of ['baseUrl', 'model', 'workspace', 'permission', 'allowedTools', 'envKey']) if (b[k] !== undefined) c[k] = b[k]; if (b.apiKey && !b.apiKey.includes('••••')) c.apiKey = b.apiKey; if (b.aliases) c.aliases = b.aliases; if (b.overrides) c.overrides = { ...c.overrides, ...b.overrides }; saveConfig(); return json({ config: maskedConfig(id) })
  })
  reg('/api/workbridge/models/sync', ['POST'], 'buffered', async req => { const b = await readBody(req); const d = getDescriptor(b.id); if (!d) return json({ error: 'unknown work' }, 400); try { return json(await syncModels(d, config[b.id], saveConfig)) } catch (e) { return json({ error: e.message, category: e.category }, 502) } })
  reg('/api/workbridge/changed-files', ['GET'], 'buffered', async req => json(changedFiles(new URL(req.url).searchParams.get('id'))))
  reg('/api/workbridge/file', ['GET', 'POST'], 'buffered', async req => {
    if (req.method === 'GET') { const u = new URL(req.url); try { return json(readWsFile(u.searchParams.get('id'), u.searchParams.get('name'))) } catch (e) { return json({ error: e.message }, 400) } }
    const b = await readBody(req); try { return json(writeWsFile(b.id, b.name, b.content ?? '')) } catch (e) { return json({ error: e.message }, 400) }
  })
  reg('/api/workbridge/upload', ['POST'], 'streaming', async req => { const u = new URL(req.url); const id = u.searchParams.get('id'), name = u.searchParams.get('name'); if (!validId(id)) return json({ error: 'unknown work' }, 400); try { const buf = Buffer.from(await req.arrayBuffer()); if (buf.length > UPLOAD_MAX) return json({ error: '附件超过 10MB 上限' }, 413); return json(uploadAttachment(id, name, buf)) } catch (e) { return json({ error: e.message }, 400) } })
  reg('/api/workbridge/browse-dirs', ['GET'], 'buffered', async req => json(browseDirs(new URL(req.url).searchParams.get('path'))))
  reg('/api/workbridge/sessions', ['GET'], 'buffered', async req => { const work = new URL(req.url).searchParams.get('work'); const list = sessionsOf(work).map(s => ({ ...s, tasks: s.taskIds.map(tid => { const t = tasks.get(tid); return t ? { id: t.id, prompt: t.prompt, outcome: t.outcome, settled: t.settled, startedAt: t.startedAt, model: t.model } : null }).filter(Boolean) })); return json({ sessions: list }) })
  reg('/api/workbridge/session', ['GET'], 'buffered', async req => { const s = sessions.get(new URL(req.url).searchParams.get('id')); if (!s) return json({ error: 'session not found' }, 404); return json({ session: s, tasks: s.taskIds.map(tid => tasks.get(tid)).filter(Boolean).map(taskView) }) })
  reg('/api/workbridge/dispatch', ['POST'], 'buffered', async req => json(dispatch(await readBody(req))))
  reg('/api/workbridge/install', ['POST'], 'buffered', async req => {
    const body = await readBody(req)
    try { return json({ job: installer.start(body.id) }) }
    catch (error) { return json({ error: error.message, code: error.code }, error.status || 500) }
  })
  reg('/api/workbridge/installations', ['GET'], 'buffered', async () => json({ jobs: installer.list() }))
  reg('/api/workbridge/auth/start', ['POST'], 'buffered', async req => {
    const body = await readBody(req)
    try { return json({ job: await auth.start(body.id) }) }
    catch (error) { return json({ error: error.message, code: error.code }, error.status || 500) }
  })
  reg('/api/workbridge/auth/cancel', ['POST'], 'buffered', async req => {
    const body = await readBody(req)
    try { return json({ job: auth.cancel(body.id) }) }
    catch (error) { return json({ error: error.message, code: error.code }, error.status || 500) }
  })
  reg('/api/workbridge/gui/open', ['POST'], 'buffered', async req => {
    const body = await readBody(req)
    try { return json(await gui.open(body.id)) }
    catch (error) { return json({ error: error.message, code: error.code }, error.status || 500) }
  })
  reg('/api/workbridge/gui/confirm', ['POST'], 'buffered', async req => {
    const body = await readBody(req)
    try {
      const result = await gui.confirm(body.id, body.confirmed)
      return json({ ...result, config: maskedConfig(body.id) })
    } catch (error) { return json({ error: error.message, code: error.code }, error.status || 500) }
  })
  reg('/api/workbridge/auth', ['GET'], 'buffered', async () => json({ jobs: auth.list() }))
  reg('/api/workbridge/cancel', ['POST'], 'buffered', async req => { const b = await readBody(req); const t = tasks.get(b.taskId); if (!t || t.settled) return json({ error: 'not running' }, 404); t.cancelled = true; if (t.proc) { t.proc.kill('SIGTERM'); setTimeout(() => t.proc?.kill('SIGKILL'), 3000) } else if (t.abort) t.abort(); else settle(t, 'aborted'); return json({ ok: true }) })
  reg('/api/workbridge/tasks', ['GET'], 'buffered', async () => json({ tasks: [...tasks.values()].map(taskView) }))
  reg('/api/workbridge/usage', ['GET'], 'buffered', async () => { const byApp = {}; for (const t of tasks.values()) { const a = byApp[t.app] ||= { tasks: 0, success: 0, error: 0, aborted: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0, thinkingTokens: 0, costUsd: 0, models: {} }; a.tasks++; if (t.outcome) a[t.outcome === 'success' ? 'success' : t.outcome === 'aborted' ? 'aborted' : 'error']++; a.inputTokens += t.usage.inputTokens; a.outputTokens += t.usage.outputTokens; a.cachedTokens += t.usage.cachedTokens; a.thinkingTokens += t.usage.thinkingTokens; if (t.usage.costUsd) a.costUsd += t.usage.costUsd; if (t.usage.modelUsed) a.models[t.usage.modelUsed] = (a.models[t.usage.modelUsed] || 0) + 1 } return json({ byApp, total: tasks.size }) })
  // SSE stream
  reg('/api/workbridge/events', ['GET'], 'buffered', async req => {
    let client
    const stream = new ReadableStream({
      start(controller) {
        client = { controller, encoder: new TextEncoder(), ping: null }
        sseClients.add(client)
        writeSse(client, 'retry: 2000\n\n')
        client.ping = setInterval(() => writeSse(client, ': ping\n\n'), 25_000)
      },
      cancel() { leaveSse(client) },
    })
    req.signal.addEventListener('abort', () => leaveSse(client), { once: true })
    return new Response(stream, { headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store' } })
  })

  /* ── WeChat iLink routes: state, QR bind, QR image, answer-model config ── */
  reg('/api/workbridge/ilink', ['GET'], 'buffered', async () => json({ ...ilink.status(), config: maskIlink() }))
  reg('/api/workbridge/ilink/history', ['GET'], 'buffered', async req => {
    const limit = Number(new URL(req.url).searchParams.get('limit')) || 50
    return json({ exchanges: ilink.history(Math.min(limit, 200)) })
  })
  reg('/api/workbridge/ilink/config', ['GET', 'POST'], 'buffered', async req => {
    if (req.method === 'GET') return json({ config: maskIlink() })
    const b = await readBody(req)
    const config = liveIlinkConfig()
    for (const k of ['baseUrl', 'model']) if (typeof b[k] === 'string' && b[k].trim() !== '') config[k] = b[k].trim()
    // The persona is clearable: an explicit empty string restores the default answer.
    if (typeof b.system === 'string') config.system = b.system.trim()
    if (typeof b.apiKey === 'string' && b.apiKey.trim() !== '' && !b.apiKey.includes('••••')) config.apiKey = b.apiKey.trim()
    if (typeof b.keyEnv === 'string' && b.keyEnv.trim() !== '') config.keyEnv = b.keyEnv.trim()
    saveIlinkConfig(config)
    return json({ config: maskIlink() })
  })
  reg('/api/workbridge/ilink/bind', ['POST'], 'buffered', async () => { const bind = await ilink.beginBind(); return json(bind) })
  reg('/api/workbridge/ilink/bind/poll', ['POST'], 'buffered', async () => json(await ilink.pollBind()))
  reg('/api/workbridge/ilink/unbind', ['POST'], 'buffered', async () => json({ statusResponse: ilink.unbind() }))
  reg('/api/workbridge/ilink/qr', ['GET'], 'buffered', async req => {
    const qrcode = new URL(req.url).searchParams.get('q') || ''
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(qrcode)) return new Response('bad qrcode', { status: 400 })
    const url = `https://liteapp.weixin.qq.com/q/7GiQu1?qrcode=${encodeURIComponent(qrcode)}&bot_type=3`
    return new Response(qrSvg(url), { headers: { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'no-store' } })
  })

  ctx.effect(() => async () => { auth.dispose(); for (const off of routes) await off() })
  ctx.logger.info(`work-bridge: ${DESCRIPTORS.length} descriptors · routes under /api/workbridge/*`)
}