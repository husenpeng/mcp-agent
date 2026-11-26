/**
 * GUI transport execution: hand the task to an ordinary harness Agent that
 * operates the official desktop app through computer-use (cua), then capture
 * its final answer into the work-bridge ticket. Reuses the durable-session
 * pattern from ilink-tomato.mjs; the work-bridge task stays the ticket of record.
 * @module tomato-work-bridge/gui-agent
 */
import { randomUUID } from 'node:crypto'
import { createUserMessage } from '@tomato/llm'

/** Longest one GUI task may run before cancellation. */
const GUI_TIMEOUT_MS = 10 * 60_000

/**
 * Build the GUI runner bound to the plugin's Cordis context.
 * @param options - host context carrying agents/workspaceRegistry/agentDefaultModel/permissionPresets/sessionTitle, plus a logger.
 * @returns runner: `run(descriptor, task, { emit, settle })` executes one GUI task via an Agent.
 */
export function createGuiAgentRunner({ ctx, log }) {
  /**
   * Execute one GUI work task by driving the official app with computer-use.
   * @param descriptor - the GUI work descriptor (name + detect.bundle).
   * @param task - the work-bridge task of record (prompt, cwd, timeoutMs).
   * @param io - emit/settle for the work-bridge ticket.
   */
  async function run(descriptor, task, { emit, settle }) {
    emit(task, 'step', { text: `GUI 档（${descriptor.name}）：交给 Tomato AI 通过 computer-use 操作官方应用`, level: 'warn' })
    const bundle = descriptor.detect?.bundle || ''
    const prompt = [
      `你正在通过 computer-use 操作本机官方桌面应用「${descriptor.name}」${bundle ? `（bundle id: ${bundle}）` : ''}。`,
      '请使用 cua / cua_run_code 工具：激活该应用并选择一个窗口，读取界面，在对话输入框中输入下面的用户任务并发送，等待应用生成完整回答后，提取回答的完整文本。',
      '不要编造答案；若无法操作、缺少权限或应用未登录，如实报告原因。最终只输出提取到的回答文本（或失败原因）。',
      '',
      `用户任务：${task.prompt}`,
    ].join('\n')

    let handle
    let stopListener
    let timer
    try {
      const workspace = await ctx.workspaceRegistry.create(task.cwd)
      const sessionId = `gui-${task.id}-${randomUUID()}`
      handle = await ctx.agents.create({
        sessionId,
        meta: { cwd: workspace.path },
        agentOptions: ctx.agentDefaultModel.currentSelection(),
      })
      await workspace.attachSession(sessionId)
      try { ctx.permissionPresets.set(handle.agent.session, 'workspace-write') } catch { /* preset absent: keep default */ }
      try { ctx.sessionTitle.rename(handle.agent.session, `GUI: ${task.prompt.slice(0, 40)}`) } catch { /* title service optional */ }

      let text = ''
      let turnFailure
      stopListener = ctx.on('session/event', (session, event) => {
        if (session !== handle.agent.session) return
        if (event.type === 'assistant/message') {
          const chunk = event.data.message.content.filter(b => b.type === 'text').map(b => b.text).join('')
          if (chunk) { text = chunk; emit(task, 'delta', { text: chunk.slice(0, 300) }) }
        }
        if (event.type === 'turn/end') {
          const reason = event.data.reason
          if (reason.kind === 'error') turnFailure = `${reason.error.code}: ${reason.error.message}`
          else if (reason.kind !== 'completed') turnFailure = `回合以 ${reason.kind} 结束`
        }
      })
      task.abort = () => { try { handle.agent.cancel({ kind: 'user' }) } catch { /* already idle */ } }
      timer = setTimeout(() => { try { handle.agent.cancel({ kind: 'user' }) } catch { /* already idle */ } }, task.timeoutMs || GUI_TIMEOUT_MS)

      handle.agent.followup(createUserMessage({ content: [{ type: 'text', text: prompt }], source: { kind: 'user' } }))
      await handle.agent.whenIdle()
      clearTimeout(timer); timer = undefined

      if (task.cancelled) return settle(task, 'aborted')
      const ok = turnFailure === undefined && text.trim() !== ''
      if (ok) { task.resultText = text.trim(); return settle(task, 'success', { result: text.trim() }) }
      emit(task, 'error', { category: 'gui', message: turnFailure || 'computer-use 没有返回文本' })
      return settle(task, 'error', { diagnosis: turnFailure || 'computer-use 没有返回文本（检查授权与登录）' })
    } catch (error) {
      if (timer !== undefined) clearTimeout(timer)
      if (task.cancelled) return settle(task, 'aborted')
      log.error(`work-bridge gui agent: ${error.message}`)
      emit(task, 'error', { category: 'gui', message: error.message })
      return settle(task, 'error', { diagnosis: error.message })
    } finally {
      stopListener?.()
      try { await handle?.dispose() } catch { /* already disposed */ }
    }
  }
  return { run }
}