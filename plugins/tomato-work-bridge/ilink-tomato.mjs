/**
 * WeChat → Tomato AI bridge: `/task` creates an ordinary harness Session with
 * the deployment's default model and the full tool/skill/memory surface, runs
 * the prompt, and delivers the final assistant answer back into WeChat.
 *
 * The plugin entry passes its Cordis context once at apply; this module owns
 * the agent lifecycle per task and captures the answer through `session/event`
 * (the same pattern the robot crew uses), never through deprecated reads.
 * @module tomato-work-bridge/ilink-tomato
 */

import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { createUserMessage } from '@tomato/llm'

/** Longest one bridged task may run before cancellation. */
const TASK_TIMEOUT_MS = 10 * 60_000
/** Answer characters one WeChat reply carries before truncation notice. */
const RESULT_PREVIEW = 1200
/** Jobs kept in the durable log. */
const JOB_LIMIT = 100

/**
 * Build the Tomato AI bridge bound to one profile storage root.
 * @param options - host context, storage locations, and reply delivery.
 * @param options.ctx - the plugin's Cordis context carrying agents/workspaceRegistry/agentDefaultModel/permissionPresets/sessionTitle.
 * @param options.jobFile - where bridge jobs are recorded, written `0600`.
 * @param options.workspaceRoot - directory under which each task session gets its workspace.
 * @param options.deliver - sends one text into a WeChat conversation (sender id, text, context token).
 * @param options.log - host logger.
 * @returns the bridge: dispatch/status helpers for the command handler.
 */
export function createTomatoBridge({ ctx, jobFile, workspaceRoot, deliver, log }) {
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
      log.error(`work-bridge iLink tomato jobs write: ${error.message}`)
    }
  }
  const recordJob = job => {
    const jobs = readJobs()
    const at = jobs.findIndex(j => j.id === job.id)
    if (at >= 0) jobs[at] = job
    else jobs.push(job)
    writeJobs(jobs)
  }

  /**
   * Create one Tomato AI session, run the prompt, deliver the answer.
   * @param request - sender, context token, prompt.
   * @returns the immediate acknowledgement; the answer follows asynchronously.
   */
  async function dispatchTask({ sender, contextToken, prompt }) {
    const id = `wx-ai-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`
    const job = { id, at: Date.now(), sender, work: 'tomato-ai', prompt, outcome: 'running', result: '', error: '' }
    recordJob(job)
    // Run detached: the acknowledgement returns now, the answer follows.
    void runOne(id, job, sender, contextToken, prompt).catch(error => {
      log.error(`work-bridge iLink tomato task: ${error.message}`)
    })
    return `已交给 Tomato AI：${prompt.slice(0, 60)}${prompt.length > 60 ? '…' : ''}\n完成后答案会发回这里。发 /任务 查看进度。`
  }

  async function runOne(id, job, sender, contextToken, prompt) {
    const workspacePath = path.join(workspaceRoot, id)
    fs.mkdirSync(workspacePath, { recursive: true })
    let handle
    let stopListener
    let timer
    try {
      const workspace = await ctx.workspaceRegistry.create(workspacePath)
      // SessionId is a branded string; the plugin is plain JS so brand via the
      // same shape the webhook bridge uses (opaque id accepted by the registry).
      const sessionId = `wechat-${randomUUID()}`
      handle = await ctx.agents.create({
        sessionId,
        meta: { cwd: workspace.path },
        agentOptions: ctx.agentDefaultModel.currentSelection(),
      })
      await workspace.attachSession(sessionId)
      // WeChat tasks run with the deployment's default permission preset; the
      // owner explicitly dispatched them, but keep the safe default unless the
      // profile configures otherwise.
      try { ctx.permissionPresets.set(handle.agent.session, 'workspace-write') } catch { /* preset absent: keep default */ }
      try { ctx.sessionTitle.rename(handle.agent.session, `微信: ${prompt.slice(0, 40)}`) } catch { /* title service optional */ }

      let text = ''
      let turnFailure
      stopListener = ctx.on('session/event', (session, event) => {
        if (session !== handle.agent.session) return
        if (event.type === 'assistant/message') {
          text = event.data.message.content.filter(b => b.type === 'text').map(b => b.text).join('')
        }
        if (event.type === 'turn/end') {
          const reason = event.data.reason
          if (reason.kind === 'error') turnFailure = `${reason.error.code}: ${reason.error.message}`
          else if (reason.kind !== 'completed') turnFailure = `回合以 ${reason.kind} 结束`
        }
      })
      timer = setTimeout(() => {
        try { handle.agent.cancel({ kind: 'user' }) } catch { /* already idle */ }
      }, TASK_TIMEOUT_MS)

      handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: prompt }], source: { kind: 'user' } }))
      await handle.agent.whenIdle()
      clearTimeout(timer)
      timer = undefined

      const ok = turnFailure === undefined && text.trim() !== ''
      const body = ok ? text.trim() : `任务失败：${turnFailure || '模型没有返回文本'}`
      const preview = body.length > RESULT_PREVIEW ? body.slice(0, RESULT_PREVIEW) + '\n…（答案过长已截断，完整内容见桌面端会话）' : body
      const replyText = `${ok ? '✅' : '❌'} [Tomato AI] ${prompt.slice(0, 40)}${prompt.length > 40 ? '…' : ''}\n${preview}`
      job.outcome = ok ? 'success' : 'error'
      job.result = body.slice(0, 4000)
      job.error = ok ? '' : body.slice(0, 500)
      job.endedAt = Date.now()
      job.sessionId = sessionId
      recordJob(job)
      await deliver(sender, replyText, contextToken)
    } catch (error) {
      if (timer !== undefined) clearTimeout(timer)
      job.outcome = 'error'
      job.error = String(error.message || error).slice(0, 500)
      job.endedAt = Date.now()
      recordJob(job)
      try {
        await deliver(sender, `❌ [Tomato AI] ${prompt.slice(0, 40)}\n任务失败：${job.error}`, contextToken)
      } catch (deliverError) {
        log.error(`work-bridge iLink tomato deliver: ${deliverError.message}`)
      }
    } finally {
      stopListener?.()
      // Keep the session durable for desktop review; dispose only the live handle.
      try { await handle?.dispose() } catch { /* already disposed */ }
    }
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