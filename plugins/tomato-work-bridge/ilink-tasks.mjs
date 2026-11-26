/**
 * WeChat → local work agent bridge: `/task` dispatches a prompt to a ready
 * CLI work (Claude Code / Codex / …) through the same engine the ticket board
 * uses, and delivers the settled result back into the WeChat conversation.
 *
 * Lives in a dependency module so it hot-reloads without re-running the plugin
 * entry. Reads the same `config.json` / descriptors the host owns; tasks run
 * with the work's configured permission and workspace, and are recorded in a
 * bounded job log beside the iLink state.
 * @module tomato-work-bridge/ilink-tasks
 */

import fs from 'node:fs'
import path from 'node:path'
import { DESCRIPTORS, getDescriptor } from './descriptors.mjs'
import { detectWork, runTask, setDescriptors } from './engine.mjs'

setDescriptors(DESCRIPTORS)

/** Longest a dispatched task may run before the bridge reports a timeout. */
const TASK_TIMEOUT_MS = 10 * 60_000
/** Result characters one WeChat reply carries before truncation notice. */
const RESULT_PREVIEW = 1200
/** Jobs kept in the durable log. */
const JOB_LIMIT = 100

/**
 * Build the task bridge bound to one profile storage root.
 * @param options - storage locations and the reply delivery callback.
 * @param options.configFile - the work `config.json` the ticket board owns.
 * @param options.jobFile - where bridge jobs are recorded, written `0600`.
 * @param options.deliver - sends one text into a WeChat conversation (sender id, text, context token).
 * @param options.log - host logger.
 * @returns the bridge: parse/dispatch/status helpers for the command handler.
 */
export function createIlinkTasks({ configFile, jobFile, deliver, log }) {
  const readConfig = () => {
    try {
      const parsed = JSON.parse(fs.readFileSync(configFile, 'utf8'))
      return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    } catch {
      return {}
    }
  }
  const readJobs = () => {
    try {
      const parsed = JSON.parse(fs.readFileSync(jobFile, 'utf8'))
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  }
  const writeJobs = jobs => {
    try {
      fs.mkdirSync(path.dirname(jobFile), { recursive: true })
      const temporary = `${jobFile}.tmp`
      fs.writeFileSync(temporary, `${JSON.stringify(jobs.slice(-JOB_LIMIT), null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
      fs.renameSync(temporary, jobFile)
    } catch (error) {
      log.error(`work-bridge iLink tasks write: ${error.message}`)
    }
  }
  const recordJob = job => {
    const jobs = readJobs()
    const at = jobs.findIndex(j => j.id === job.id)
    if (at >= 0) jobs[at] = job
    else jobs.push(job)
    writeJobs(jobs)
  }

  /** Pick the work a /task line names, defaulting to the first ready CLI work. */
  async function resolveWork(explicit) {
    const config = readConfig()
    if (explicit) {
      const d = getDescriptor(explicit)
      if (!d) return { error: `未知 work：${explicit}。可用：${DESCRIPTORS.map(x => x.id).join(' / ')}` }
      const status = await detectWork(d, config[d.id])
      if (status.status !== 'ready') return { error: `${d.name} 当前不可用（${status.status}）` }
      return { d, cfg: config[d.id] || {} }
    }
    for (const d of DESCRIPTORS) {
      if (d.transport !== 'cli') continue
      const status = await detectWork(d, config[d.id])
      if (status.status === 'ready') return { d, cfg: config[d.id] || {} }
    }
    return { error: '没有可用的本地 work（CLI 均未安装或未登录）' }
  }

  /**
   * Dispatch one prompt and deliver the settled outcome to WeChat.
   * @param request - sender, context token, prompt, optional work id.
   * @returns the immediate acknowledgement text; the result follows asynchronously.
   */
  async function dispatchTask({ sender, contextToken, prompt, work }) {
    const resolved = await resolveWork(work)
    if (resolved.error) return resolved.error
    const { d, cfg } = resolved
    const cwd = cfg.workspace || path.join(path.dirname(configFile), 'workspaces', d.id)
    fs.mkdirSync(cwd, { recursive: true })
    const id = `wx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    const job = { id, at: Date.now(), sender, work: d.id, prompt, outcome: 'running', result: '', error: '' }
    recordJob(job)
    const task = {
      id, app: d.id, prompt, model: cfg.model || d.defaults?.model || '', cwd,
      permission: cfg.permission || d.permissions?.[0]?.id || 'read-only',
      fault: null, sessionId: null, attachments: [], startedAt: Date.now(), endedAt: null,
      settled: false, outcome: null, events: [],
      usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0, thinkingTokens: 0, costUsd: null, modelUsed: null },
      route: { app: d.id, adapter: null, routeType: 'direct', fallbackReason: null, attempts: [] },
      proc: null, timer: null, resultText: null,
    }
    const emit = (t, type, p) => { t.events.push({ taskId: t.id, type, ts: Date.now(), ...p }) }
    const settle = (t, outcome, extra = {}) => {
      if (t.settled) return
      t.settled = true
      t.outcome = outcome
      t.endedAt = Date.now()
      Object.assign(t, extra)
      emit(t, 'settled', { outcome })
      t.onSettled?.(t)
    }
    const done = new Promise(resolve => { task.onSettled = resolve })
    const timer = setTimeout(() => {
      if (task.settled) return
      task.cancelled = true
      if (task.proc) task.proc.kill('SIGTERM')
      settle(task, 'error', { diagnosis: `任务超时（${TASK_TIMEOUT_MS / 60000} 分钟）` })
    }, TASK_TIMEOUT_MS)
    try {
      runTask(d, task, cfg, { emit, settle, config: readConfig(), saveConfig: () => {} })
    } catch (error) {
      settle(task, 'error', { diagnosis: error.message })
    }
    // Deliver asynchronously: the acknowledgement returns now, the result follows.
    void done.then(async () => {
      clearTimeout(timer)
      const ok = task.outcome === 'success'
      const body = ok
        ? (task.resultText || '（任务完成，无文本输出）')
        : `任务失败：${task.diagnosis || task.events.filter(e => e.type === 'error').map(e => e.message).join('；') || '未知错误'}`
      const preview = body.length > RESULT_PREVIEW ? body.slice(0, RESULT_PREVIEW) + '\n…（结果过长已截断，完整内容见桌面端工单台）' : body
      const text = `${ok ? '✅' : '❌'} [${d.name}] ${prompt.slice(0, 40)}${prompt.length > 40 ? '…' : ''}\n${preview}`
      job.outcome = ok ? 'success' : 'error'
      job.result = body.slice(0, 4000)
      job.error = ok ? '' : body.slice(0, 500)
      job.endedAt = Date.now()
      recordJob(job)
      try {
        await deliver(sender, text, contextToken)
      } catch (error) {
        log.error(`work-bridge iLink task deliver: ${error.message}`)
      }
    })
    return `已派单给 ${d.name}（${task.permission}）：${prompt.slice(0, 60)}${prompt.length > 60 ? '…' : ''}\n完成后结果会发回这里。发 /任务 查看进度。`
  }

  /** Recent bridge jobs for /任务 status. */
  function status(n = 5) {
    const jobs = readJobs().slice(-Math.min(Math.max(n, 1), 20)).reverse()
    if (jobs.length === 0) return '暂无派单记录'
    return jobs.map(j => {
      const time = new Date(j.at).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })
      const mark = j.outcome === 'success' ? '✅' : j.outcome === 'error' ? '❌' : '⏳'
      return `${mark} ${time} [${j.work}] ${j.prompt.slice(0, 40)}${j.prompt.length > 40 ? '…' : ''}`
    }).join('\n')
  }

  return { dispatchTask, status }
}