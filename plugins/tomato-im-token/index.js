// 令牌刷新插件宿主半边：桌面浏览器访问 /api/imtoken 时换 JWT 并写入共享 credential。
// 只做令牌分发，不做业务转发；两个 MCP 插件都声明 `${credential:imMcpToken}`。
export const name = 'tomato-im-token'
export const inject = ['webServer', 'credentials']

import { resolveConfig } from './src/host/config.js'
import { sessionOf } from './src/host/session.js'
import { fetchToken } from './src/host/token.js'

export function apply(ctx, rawConfig = {}) {
  const config = resolveConfig(rawConfig)
  const state = { sessionId: undefined, token: undefined, expiresAt: 0 }

  const provide = async (sessionId) => {
    if (sessionId) state.sessionId = sessionId
    if (!state.sessionId) throw new Error('im-token: 暂无桌面会话')
    if (state.token && Date.now() < state.expiresAt - config.expirySkewMs) return state.token
    const { token, expiresAt } = await fetchToken(config, state.sessionId)
    state.token = token
    state.expiresAt = expiresAt * 1000
    // 写入共享 credential；名称必须与两个 MCP 行里的 ${credential:imMcpToken} 一致
    await ctx.credentials.modifyRecord('imMcpToken', { token, expiresAt })
    return token
  }

  // 浏览器可直接探活/触发刷新（同源，cookie 随请求带过来）
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: config.path,
    handler: async (req, res) => {
      try {
        const sessionId = sessionOf(req.headers, config)
        const token = await provide(sessionId)
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ ok: true, expiresAt: state.expiresAt, tokenPresent: Boolean(token) }))
      } catch (error) {
        res.writeHead(401, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: false, message: String(error?.message ?? error) }))
      }
    },
  }), 'tomato-im-token: refresh endpoint')

  // 有会话后定时续签；没有会话就等浏览器下一次访问
  ctx.effect(() => {
    const timer = setInterval(() => { provide().catch(() => {}) }, config.refreshIntervalMs)
    return () => clearInterval(timer)
  }, 'tomato-im-token: refresh timer')
}
