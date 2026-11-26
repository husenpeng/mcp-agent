/**
 * 通用执行引擎 — 读 descriptor 驱动 cli/http/gui 三种 transport。
 * 无 per-work 代码分支；新增 work = 加 descriptor。
 * 事件归一：各协议原始事件 → {init,delta,tool,usage,result,error}。
 */
import { spawn, execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { guiDetection } from './gui.mjs'

const HOME = os.homedir()
const PROBE_TIMEOUT = 15_000
const TASK_TIMEOUT = 180_000
const FIRST_OUTPUT_TIMEOUT = 45_000

/* ─── 工具 ─── */
const readJsonSafe = p => { try { return JSON.parse(fs.readFileSync(p, 'utf8')) } catch { return null } }
const expandHome = p => p?.startsWith('~/') ? path.join(HOME, p.slice(2)) : p
function whichSync(name) {
  const dirs = [...(process.env.PATH || '').split(':'), '/opt/homebrew/bin', '/usr/local/bin']
  try { const nvm = path.join(HOME, '.nvm/versions/node'); for (const v of fs.readdirSync(nvm)) dirs.push(path.join(nvm, v, 'bin')) } catch {}
  for (const d of dirs) { const p = path.join(d, name); try { fs.accessSync(p, fs.constants.X_OK); return p } catch {} }
  return null
}
function probeVersion(bin, args = ['--version']) {
  return new Promise(res => { const c = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; const t = setTimeout(() => { c.kill('SIGKILL'); res(null) }, PROBE_TIMEOUT); c.stdout.on('data', d => out += d); c.on('close', code => { clearTimeout(t); res(code === 0 ? out.trim().split('\n')[0] : null) }); c.on('error', () => { clearTimeout(t); res(null) }) })
}
const macApp = bundle => new Promise(res => execFile('mdfind', [`kMDItemCFBundleIdentifier == "${bundle}"`], { timeout: PROBE_TIMEOUT }, (e, o) => res(e ? null : (o.trim().split('\n').filter(Boolean)[0] || null))))
// 安全取值路径 'a.b[0].c'
function getPath(obj, p) { if (!p) return undefined; return p.replace(/\[(\d+)\]/g, '.$1').split('.').reduce((o, k) => o?.[k], obj) }
// 匹配条件：{type:'x', subtype:'y'} 或 {'item.type':'z'}
function matchEvent(ev, cond) { if (!cond) return false; for (const [k, v] of Object.entries(cond)) { if (getPath(ev, k) !== v) return false } return true }

/* ─── 凭据发现（descriptor.auth.discover 驱动） ─── */
export function discoverAuth(d) {
  const out = {}
  for (const disc of d.auth?.discover || []) {
    const file = expandHome(disc.file)
    if (disc.jsonPath) {
      const j = readJsonSafe(file)
      const v = getPath(j, disc.jsonPath)
      if (v != null) {
        if (disc.as) out[disc.as] = v
        else if (typeof v === 'object') {
          // env 对象：提取 baseUrl/apiKey/aliases
          if (d.auth.baseKey && v[d.auth.baseKey]) out.baseUrl = v[d.auth.baseKey]
          if (d.auth.envKey && v[d.auth.envKey]) out.apiKey = v[d.auth.envKey]
          if (d.auth.altKey && !out.apiKey && v[d.auth.altKey]) out.apiKey = v[d.auth.altKey]
          if (d.models?.aliases) { out.aliases = {}; for (const [alias, envName] of Object.entries(d.models.aliases)) if (v[envName]) out.aliases[alias] = v[envName] }
        } else out.apiKey = v
      }
    } else if (disc.regex) {
      try { const s = fs.readFileSync(file, 'utf8'); const m = s.match(new RegExp(disc.regex, 'm')); if (m) out[disc.as || 'value'] = m[1] } catch {}
    }
  }
  // codex 特殊：auth.json 的 key 可能为空，回退 tomato credentials
  if (d.id === 'codex' && !out.apiKey) { try { out.apiKey = fs.readFileSync(path.join(HOME, '.tomato/.credentials.yaml'), 'utf8').match(/BLUEAI_API_KEY:\s*(\S+)/)?.[1] || '' } catch {} }
  return out
}

/* ─── 检测（descriptor.detect 驱动） ─── */
export async function detectWork(d, cfg) {
  const a = { id: d.id, name: d.name, icon: d.icon, color: d.color, kind: d.kind, transport: d.transport, status: 'absent', version: null, path: null, note: null, capabilities: d.capabilities }
  if (d.detect.bin) {
    const bin = whichSync(d.detect.bin)
    if (bin) {
      const discovered = discoverAuth(d)
      const connected = cfg?.apiKey || discovered.apiKey || discovered.oauth || d.auth?.type === 'none'
      a.path = bin
      a.version = await probeVersion(bin, d.detect.probe)
      a.status = connected ? 'ready' : 'not-logged-in'
    }
  } else if (d.detect.bundle) {
    a.path = await macApp(d.detect.bundle)
    if (d.transport === 'gui') { if (a.path) Object.assign(a, guiDetection(a.path, cfg)) }
    else if (a.path) a.status = 'ready'
  } else if (d.detect.url) {
    const base = cfg?.baseUrl || d.defaults?.baseUrl || ''
    if (base && d.auth?.type === 'bearer') {
      a.version = 'web'
      if (!cfg?.apiKey) { a.status = 'not-logged-in'; a.note = '无 API Key' }
      else {
        const probe = await httpProbe(d, cfg).catch(e => ({ ok: false, error: e.message }))
        a.status = probe.ok ? 'ready' : 'not-logged-in'
        a.note = probe.ok ? 'API 凭据有效' : `API 凭据检测失败: ${probe.error}`
      }
    } else if (base) { a.status = d.auth?.type === 'none' ? 'ready' : 'not-logged-in'; a.version = 'web'; a.note = 'Web API' }
  }
  return a
}
async function httpProbe(d, cfg) {
  const base = (cfg?.baseUrl || d.defaults?.baseUrl || '').replace(/\/$/, '')
  if (!base) return { ok: false, error: '无 baseUrl' }
  const root = /\/v1$/.test(base) ? base : `${base}/v1`
  const res = await fetch(`${root}/models`, { headers: { authorization: `Bearer ${cfg.apiKey}`, accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(15_000) })
  return { ok: res.ok, error: res.ok ? null : `HTTP ${res.status}` }
}

/* ─── 模型同步 ─── */
export async function syncModels(d, cfg, saveConfig) {
  if (d.models?.source === 'none') { cfg.models = []; cfg.syncedAt = Date.now(); saveConfig(); return { models: [], count: 0, note: '无模型' } }
  if (d.models?.source === 'static') { cfg.models = d.models.list || []; cfg.syncedAt = Date.now(); saveConfig(); return { models: cfg.models, count: cfg.models.length } }
  // relay / alias+relay
  let base = (cfg.baseUrl || '').replace(/\/$/, ''); if (!base) throw new Error('未配置 baseUrl')
  if (!/\/v1$/.test(base)) base += '/v1'
  const res = await fetch(`${base}/models`, { headers: { authorization: `Bearer ${cfg.apiKey}`, accept: 'application/json' }, signal: AbortSignal.timeout(20_000) })
  const body = await res.json().catch(() => null)
  if (!res.ok || !body?.data) throw Object.assign(new Error(body?.error?.message || `HTTP ${res.status}`), { category: classifyError(body?.error?.message, '') })
  cfg.models = body.data.map(m => m.id).sort(); cfg.syncedAt = Date.now(); saveConfig()
  return { models: cfg.models, count: cfg.models.length }
}

/* ─── 异常分类（通用） ─── */
export function classifyError(raw, stderr) {
  const r = String(raw || '').toLowerCase()
  if (/401|403|unauthorized|invalid.*key|authentication|会话已失效|未登录|api key/.test(r)) return 'auth'
  if (/429|rate.?limit|quota|overloaded|capacity|额度|限流/.test(r)) return 'quota'
  if (/unrecognized_model|unknown model|model.*not.*found|invalid_parameter|no-such-model|no available channel/.test(r)) return 'model'
  if (/missing environment variable/.test(r)) return 'credential'
  if (/timeout|timed out|etimedout/.test(r)) return 'timeout'
  if (/econnrefused|enotfound|network|fetch failed|socket|transport/.test(r)) return 'network'
  if (/operation not permitted|sandbox/.test(r)) return 'sandbox'
  const s = String(stderr || '').toLowerCase().replace(/warning: proceeding[^\n]*path aliases[^\n]*/g, '')
  if (/401|403|unauthorized|invalid.*key|authentication/.test(s)) return 'auth'
  if (/429|rate.?limit|quota|overloaded/.test(s)) return 'quota'
  if (/unrecognized_model|unknown model|invalid_parameter|no available channel/.test(s)) return 'model'
  if (/missing environment variable/.test(s)) return 'credential'
  if (/econnrefused|enotfound|network|fetch failed|socket|transport/.test(s)) return 'network'
  if (/operation not permitted|sandbox/.test(s)) return 'sandbox'
  return 'unknown'
}
const NO_FALLBACK = new Set(['auth', 'quota', 'credential'])

/* ─── 模板替换 ─── */
function fillTemplate(tpl, vars) { if (typeof tpl !== 'string') return tpl; return tpl.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '') }
function fillObj(obj, vars) { if (typeof obj === 'string') return fillTemplate(obj, vars); if (Array.isArray(obj)) return obj.map(x => fillObj(x, vars)); if (obj && typeof obj === 'object') { const o = {}; for (const [k, v] of Object.entries(obj)) o[fillTemplate(k, vars)] = fillObj(v, vars); return o } return obj }

/* ─── 通用 CLI 执行 ─── */
function runCli(d, task, cfg, ctx) {
  const { emit, settle } = ctx
  const bin = whichSync(d.detect.bin)
  if (!bin) { emit(task, 'error', { category: 'spawn', message: `${d.detect.bin} 未安装` }); return settle(task, 'error', { diagnosis: 'CLI 未安装' }) }
  const perm = d.permissions.find(p => p.id === task.permission) || d.permissions[0]
  const model = task.model || cfg.model || d.defaults?.model || ''
  const vars = { bin, prompt: task.prompt, model, baseUrl: cfg.baseUrl || '', apiKey: cfg.apiKey || '', envKey: cfg.envKey || d.auth?.envKey || 'OPENAI_API_KEY', permFlag: perm?.map?.flag || '', permValue: perm?.map?.value || '' }
  // 故障注入只在首跳生效，回退跳不再注入
  if (task.route.routeType !== 'fallback') {
    if (task.fault === 'bad-model') vars.model = 'no-such-model-xyz'
    if (task.fault === 'bad-key') vars.apiKey = 'sk-invalid-demo'
    if (task.fault === 'missing-env') vars.apiKey = ''
  }
  let args = fillObj(d.invoke.args, vars).filter(a => a !== '')
  // 权限 flag/value 为空时移除占位
  args = args.filter((a, i) => !(a === '' ))
  const ambientEnv = task.scrubEnv
    ? Object.fromEntries(Object.entries(process.env).filter(([key]) => !/(?:KEY|SECRET|TOKEN|PASSWORD)/.test(key)))
    : process.env
  const injectedEnv = fillObj(d.invoke.env || {}, vars)
  // Empty API-key placeholders must not mask OAuth credentials managed by the CLI.
  const env = { ...ambientEnv, ...Object.fromEntries(Object.entries(injectedEnv).filter(([, value]) => value !== '')) }
  if (task.fault === 'missing-env') delete env[vars.envKey]
  task.route.adapter = `cli · ${d.detect.bin} · ${d.protocol.format}`
  emit(task, 'step', { text: `spawn ${d.detect.bin} · model=${model || '默认'} · perm=${task.permission} · cwd=${task.cwd}` })
  const c = spawn(bin, args, { cwd: task.cwd, env, stdio: [d.invoke.stdin === 'ignore' ? 'ignore' : 'pipe', 'pipe', 'pipe'] })
  task.proc = c
  // ACP 需要 stdin 发 prompt
  if (d.invoke.acpPrompt && c.stdin.writable) { c.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'session.prompt', params: { content: [{ type: 'text', text: task.prompt }] } }) + '\n') }
  let stderr = '', buf = '', lastErr = null, gotResult = null
  let fo = setTimeout(() => { if (!task.settled && !task.cancelled) { emit(task, 'step', { text: '首输出看门狗 45s 无响应 → 判挂起终止', level: 'err' }); lastErr = lastErr || 'hung: no response 45s'; task.hung = true; c.kill('SIGTERM'); setTimeout(() => c.kill('SIGKILL'), 3000) } }, FIRST_OUTPUT_TIMEOUT)
  const touch = () => { if (fo) { clearTimeout(fo); fo = null } }
  const proto = d.protocol.events
  c.stdout.on('data', chunk => {
    buf += chunk.toString(); let i
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue
      let ev; try { ev = JSON.parse(line) } catch { continue }
      // init
      if (proto.init && matchEvent(ev, proto.init.match)) { touch(); const m = getPath(ev, proto.init.model); if (m) task.usage.modelUsed = m; emit(task, 'step', { text: `初始化${m ? ' · 模型 ' + m : ''}` }) }
      // delta (each 数组)
      if (proto.delta && matchEvent(ev, proto.delta.match)) { touch(); const arr = proto.delta.each ? getPath(ev, proto.delta.each.replace('[]', '')) : [ev]; for (const item of arr || []) { if (proto.delta.filter && !matchEvent(item, proto.delta.filter)) continue; const txt = getPath(item, proto.delta.text); if (txt) emit(task, 'delta', { text: String(txt).slice(0, 300) }) } }
      // tool
      if (proto.tool && matchEvent(ev, proto.tool.match)) { const arr = proto.tool.each ? getPath(ev, proto.tool.each.replace('[]', '')) : [ev]; for (const item of arr || []) { if (proto.tool.filter && !matchEvent(item, proto.tool.filter)) continue; const nm = getPath(item, proto.tool.name); if (nm) emit(task, 'step', { text: `工具: ${String(nm).slice(0, 90)}` }) } }
      // usage
      if (proto.usage && matchEvent(ev, proto.usage.match)) { touch(); const u = task.usage; u.inputTokens = getPath(ev, proto.usage.input) || u.inputTokens; u.outputTokens = getPath(ev, proto.usage.output) || u.outputTokens; u.cachedTokens = getPath(ev, proto.usage.cached) || u.cachedTokens; u.thinkingTokens = getPath(ev, proto.usage.thinking) || u.thinkingTokens; const cost = getPath(ev, proto.usage.cost); if (cost != null) u.costUsd = cost; const mu = getPath(ev, proto.usage.modelUsage); if (mu) { const mk = Object.keys(mu)[0]; if (mk) { u.modelUsed = mk; if (mu[mk].costUSD != null) u.costUsd = mu[mk].costUSD } } emit(task, 'usage', { usage: u }) }
      // result
      if (proto.result && matchEvent(ev, proto.result.match)) { touch(); const txt = getPath(ev, proto.result.text); if (txt?.trim()) { gotResult = txt; task.resultText = txt; emit(task, 'usage', { usage: task.usage }); settle(task, 'success', { result: txt }) } }
      // error
      if (proto.error) { const em = proto.error.alt && matchEvent(ev, proto.error.alt.match) ? proto.error.alt : (matchEvent(ev, proto.error.match) ? proto.error : null); if (em) { let isErr = true; if (proto.error.when) { try { isErr = Function('ev', `with(ev){return ${proto.error.when}}`)(ev) } catch { isErr = true } } if (isErr) { lastErr = getPath(ev, em.text) || 'error'; emit(task, 'step', { text: `错误: ${String(lastErr).slice(0, 140)}`, level: 'err' }) } } }
    }
  })
  c.stderr.on('data', dd => { stderr += dd.toString(); const s = dd.toString().trim(); if (s && !/path aliases/.test(s)) emit(task, 'step', { text: `stderr: ${s.slice(0, 140)}`, level: 'warn' }) })
  c.on('close', code => { task.proc = null; clearTimeout(task.timer); touch(); if (task.settled) return; if (task.cancelled) return settle(task, 'aborted'); if (code === 0 && gotResult?.trim() && !lastErr) return settle(task, 'success', { result: gotResult }); const cat = task.hung ? 'timeout' : classifyError(lastErr, stderr); task.route.attempts.push({ adapter: task.route.adapter, exitCode: code, category: cat }); emit(task, 'error', { category: cat, message: String(lastErr || stderr || `exit ${code}`).slice(0, 280), exitCode: code }); maybeFallback(d, task, cfg, ctx, cat) })
  c.on('error', e => { if (!task.settled) { emit(task, 'error', { category: 'spawn', message: e.message }); settle(task, 'error') } })
  task.timer = setTimeout(() => { if (!task.settled) { emit(task, 'step', { text: '任务超时终止', level: 'err' }); c.kill('SIGTERM'); setTimeout(() => c.kill('SIGKILL'), 3000) } }, task.timeoutMs || TASK_TIMEOUT)
}

/* ─── 通用 HTTP 执行 ─── */
async function runHttp(d, task, cfg, ctx) {
  const { emit, settle } = ctx
  const perm = d.permissions.find(p => p.id === task.permission) || d.permissions[0]
  const model = task.model || cfg.model || ''
  const vars = { prompt: task.prompt, model, baseUrl: (cfg.baseUrl || d.defaults?.baseUrl || '').replace(/\/$/, ''), apiKey: cfg.apiKey || '' }
  // 故障注入只在首跳生效，回退跳不再注入（否则兜底永远失败）
  if (task.route.routeType !== 'fallback') {
    if (task.fault === 'bad-model') vars.model = 'no-such-model-xyz'
    if (task.fault === 'bad-key') vars.apiKey = 'sk-invalid-demo'
  }
  const inv = d.invoke
  let url = fillTemplate(inv.url, vars)
  if (inv.query) { const u = new URL(url); for (const [k, v] of Object.entries(fillObj(inv.query, vars))) if (v) u.searchParams.set(k, v); url = u.toString() }
  const headers = fillObj(inv.headers || {}, vars)
  const body = inv.body ? JSON.stringify(fillObj(inv.body, vars)) : undefined
  task.route.adapter = `http · ${inv.method} · ${d.protocol.format}`
  emit(task, 'step', { text: `${inv.method} ${url.replace(/\/\/[^@]*@/, '//')} · model=${model || '—'}` })
  const ac = new AbortController(); task.abort = () => ac.abort()
  try {
    const res = await fetch(url, { method: inv.method, headers, body, redirect: 'manual', signal: AbortSignal.any([ac.signal, AbortSignal.timeout(60_000)]) })
    const text = await res.text(); let bd; try { bd = JSON.parse(text) } catch { bd = null }
    if (!res.ok || bd?.error) { const msg = getPath(bd, d.protocol.events.error?.path) || `HTTP ${res.status}`; const cat = classifyError(msg, ''); task.route.attempts.push({ adapter: task.route.adapter, httpStatus: res.status, category: cat }); emit(task, 'error', { category: cat, message: String(msg).slice(0, 280) }); return maybeFallback(d, task, cfg, ctx, cat) }
    const result = getPath(bd, d.protocol.events.result?.path); const u = d.protocol.events.usage; if (u) { task.usage.inputTokens = getPath(bd, u.input) || 0; task.usage.outputTokens = getPath(bd, u.output) || 0; task.usage.modelUsed = getPath(bd, u.model) || model }
    task.route.attempts.push({ adapter: task.route.adapter, httpStatus: res.status, category: null })
    emit(task, 'usage', { usage: task.usage })
    if (result?.trim()) { task.resultText = result; settle(task, 'success', { result }) } else settle(task, 'error', { diagnosis: '空答案（空白不算 success）' })
  } catch (e) { if (task.cancelled) return settle(task, 'aborted'); const cat = classifyError(e.message, ''); task.route.attempts.push({ adapter: task.route.adapter, category: cat }); emit(task, 'error', { category: cat, message: e.message }); maybeFallback(d, task, cfg, ctx, cat) }
}

/* ─── GUI 执行：交给 harness Agent 通过 computer-use 操作官方应用 ─── */
function runGui(d, task, cfg, ctx) {
  const { emit, settle } = ctx
  task.route.adapter = `gui · ${d.name} · computer-use`
  if (typeof ctx.runGuiAgent === 'function') return ctx.runGuiAgent(d, task, ctx)
  emit(task, 'step', { text: `GUI 档（${d.name}）：定位窗口 → 输入 → 等待 → 提取`, level: 'warn' })
  emit(task, 'step', { text: 'computer-use 运行器不可用；正式包接 computer-use seam', level: 'warn' })
  settle(task, 'error', { diagnosis: 'GUI 档未实现（需 CUA provider）' })
}

/* ─── 回退（descriptor.fallback 驱动，最多一跳） ─── */
function maybeFallback(d, task, cfg, ctx, cat) {
  const { emit, settle, config, saveConfig } = ctx
  if (task.route.routeType === 'fallback' || task.fault === 'no-fallback') return settle(task, 'error', { diagnosis: `类别=${cat} · ${NO_FALLBACK.has(cat) ? '凭据/配额类不回退' : '已回退一跳，禁止第二跳'}` })
  if (NO_FALLBACK.has(cat)) return settle(task, 'error', { diagnosis: `类别=${cat} · 凭据/配额类失败不回退` })
  if (!d.fallback) return settle(task, 'error', { diagnosis: `类别=${cat} · 该 work 无兜底` })
  const fb = getDescriptorById(d.fallback)
  if (!fb) return settle(task, 'error', { diagnosis: `类别=${cat} · 兜底 descriptor 不存在` })
  task.route.routeType = 'fallback'; task.route.fallbackReason = cat
  emit(task, 'fallback', { reason: cat, from: task.route.adapter, to: `${fb.transport} · ${fb.name}` })
  // 兜底沿用当前 work 的凭据（同一 relay），但模型用 bad-model 时回退到 cfg 默认模型
  const fbCfg = { ...cfg, model: task.fault === 'bad-model' ? (cfg.model || d.defaults?.model || '') : (task.model || cfg.model) }
  runTransport(fb, task, fbCfg, ctx)
}
function getDescriptorById(id) { return DESCRIPTORS_REF.find(x => x.id === id) }
let DESCRIPTORS_REF = []
export function setDescriptors(list) { DESCRIPTORS_REF = list }

/* ─── 入口 ─── */
function runTransport(d, task, cfg, ctx) {
  if (d.transport === 'cli') runCli(d, task, cfg, ctx)
  else if (d.transport === 'http') runHttp(d, task, cfg, ctx)
  else if (d.transport === 'gui') runGui(d, task, cfg, ctx)
  else ctx.settle(task, 'error', { diagnosis: `未知 transport: ${d.transport}` })
}
export function runTask(d, task, cfg, ctx) { runTransport(d, task, cfg, ctx) }