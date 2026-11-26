/**
 * Owner configuration commands for the WeChat iLink channel, usable from
 * WeChat itself so the phone needs no settings UI. A command starts with "/"
 * and a known verb; anything else returns undefined and goes to the answer
 * model. Only the bound owner's messages reach this handler.
 *
 * The handler reads and writes the same `ilink.json` the host plugin owns, so
 * a change applies to the next answer without re-running the plugin entry.
 * @module tomato-work-bridge/ilink-commands
 */

import fs from 'node:fs'
import path from 'node:path'
import { groupCommand } from './ilink-groups.mjs'

const HELP = [
  '可用指令（仅绑定者本人）：',
  '/task <任务> — 派单给本地 agent 执行，结果发回微信',
  '/task@<work> <任务> — 指定 work（如 claude-code / codex）',
  '/任务 [条数] — 查看最近派单进度',
  '/人设 <内容> — 设置回答背景/人设；/人设 清空 恢复默认',
  '/模型 <名称> — 切换回答模型',
  '/地址 <url> — 切换模型网关地址（需带 /v1）',
  '/密钥 <key> — 设置 API Key；/密钥 清空 改用网关凭据',
  '/配置 — 查看当前回答配置',
  '/历史 [条数] — 查看最近对话记录（默认 5 条）',
  '/群 列表 — 查看已配置群',
  '/群 开启|关闭|人设|触发 <group_id> [值] — 配置群回复',
  '/帮助 — 显示本列表',
].join('\n')

/** Mask a stored key the way the settings card does. */
function maskKey(k) { return !k ? '' : k.length <= 8 ? '••••' : `${k.slice(0, 4)}••••${k.slice(-4)}` }

/**
 * Build the command handler bound to one profile storage root.
 * @param options - storage locations and the live history accessor.
 * @param options.configFile - the `ilink.json` path the host reads per answer.
 * @param options.history - returns recent exchanges, newest last.
 * @param options.tasks - the WeChat→work bridge; when absent, /task reports unavailable.
 * @returns an async handler: reply text for a known command, undefined otherwise.
 */
export function createIlinkCommands({ configFile, history, tasks }) {
  const read = () => {
    try {
      const parsed = JSON.parse(fs.readFileSync(configFile, 'utf8'))
      return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    } catch {
      return {}
    }
  }
  const write = config => {
    fs.mkdirSync(path.dirname(configFile), { recursive: true })
    const temporary = `${configFile}.tmp`
    fs.writeFileSync(temporary, `${JSON.stringify(config, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    fs.renameSync(temporary, configFile)
  }
  return async function command(text, meta = {}) {
    const trimmed = text.trim()
    if (!trimmed.startsWith('/')) return undefined
    const space = trimmed.search(/\s/u)
    const verb = (space === -1 ? trimmed.slice(1) : trimmed.slice(1, space)).toLowerCase()
    const arg = space === -1 ? '' : trimmed.slice(space + 1).trim()
    const config = read()
    // /task routes to Tomato AI (the harness agent). /task@<work> is reserved
    // for external CLI works and currently reports unavailable.
    if (verb.startsWith('task@') || verb === 'task' || verb === '任务') {
      if (tasks === undefined) return '派单桥接未启用（需要重启应用加载 Tomato AI 桥接）'
      if (verb === '任务') return tasks.status(Number(arg) || 5)
      if (verb.startsWith('task@')) return '外部 work 派单暂未开放，请用 /task 交给 Tomato AI'
      if (arg === '') return '用法：/task <任务内容>'
      return tasks.dispatchTask({ sender: meta.sender ?? '', contextToken: meta.contextToken ?? '', prompt: arg })
    }
    if (verb === '群' || verb === 'group') {
      const reply = groupCommand(arg, config)
      if (reply === undefined) return '用法：/群 列表 | 开启|关闭|人设|触发 <group_id> [值]'
      write(config)
      return reply
    }
    switch (verb) {
      case '帮助': case 'help': return HELP
      case '人设': case 'system': {
        config.system = arg === '清空' ? '' : arg
        write(config)
        return config.system === '' ? '人设已清空，恢复默认回答' : `人设已更新：${config.system.slice(0, 100)}${config.system.length > 100 ? '…' : ''}`
      }
      case '模型': case 'model': {
        if (arg === '') return `当前模型：${config.model || '（未设置）'}\n用法：/模型 <名称>`
        config.model = arg
        write(config)
        return `回答模型已切换为 ${arg}`
      }
      case '地址': case 'baseurl': {
        if (arg === '') return `当前地址：${config.baseUrl || '（未设置）'}\n用法：/地址 <url>`
        if (!/^https?:\/\//u.test(arg)) return '地址需要以 http(s):// 开头'
        config.baseUrl = arg.replace(/\/+$/u, '')
        write(config)
        return `模型地址已更新：${config.baseUrl}${/\/v\d+$/u.test(config.baseUrl) ? '' : '\n提示：地址通常以 /v1 结尾，请确认'}`
      }
      case '密钥': case 'key': {
        if (arg === '') return `当前密钥：${config.apiKey ? maskKey(config.apiKey) : '（使用网关凭据）'}\n用法：/密钥 <key> 或 /密钥 清空`
        config.apiKey = arg === '清空' ? '' : arg
        write(config)
        return config.apiKey === '' ? '密钥已清空，改用网关凭据' : `密钥已更新：${maskKey(config.apiKey)}`
      }
      case '配置': case 'config': {
        return [
          `模型：${config.model || '（未设置）'}`,
          `地址：${config.baseUrl || '（未设置）'}`,
          `密钥：${config.apiKey ? maskKey(config.apiKey) : '（使用网关凭据）'}`,
          `人设：${config.system ? String(config.system).slice(0, 80) + (String(config.system).length > 80 ? '…' : '') : '（默认）'}`,
        ].join('\n')
      }
      case '历史': case 'history': {
        const n = Math.min(Math.max(Number(arg) || 5, 1), 20)
        const items = history(n)
        if (items.length === 0) return '暂无对话记录'
        return items.map(e => {
          const time = new Date(e.at).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })
          const mark = e.outcome === 'answered' ? '✓' : e.outcome === 'failed' ? '✗' : '·'
          const q = (e.text || '（非文字）').slice(0, 40)
          const a = (e.reply || '').slice(0, 60)
          return `${mark} ${time} ${q}\n  → ${a}${(e.reply || '').length > 60 ? '…' : ''}`
        }).join('\n')
      }
      default: return undefined
    }
  }
}