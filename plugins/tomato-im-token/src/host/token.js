/** 向 BFF 换 im_service 用户级短期 JWT：cookie 名转换 + 最小转发。 */
export async function fetchToken(config, sessionId) {
  if (!config.baseUrl) throw new Error('im-token: baseUrl 未配置')
  if (!sessionId) throw new Error('im-token: 缺少会话，无法换取令牌')
  const response = await fetch(`${config.baseUrl}/api/v1/creator-mcp/token`, {
    method: 'POST',
    headers: { cookie: `session_id=${sessionId}`, accept: 'application/json' },
  })
  if (!response.ok) {
    // 保留 BFF 的错误正文（截断），否则只剩状态码无法区分“未授权/参数错误/服务故障”。
    let detail = ''
    try {
      detail = (await response.text()).slice(0, 200).replace(/\s+/g, ' ').trim()
    } catch {
      // 正文不可读时只报状态码。
    }
    throw new Error(`im-token: BFF 返回 ${response.status}${detail === '' ? '' : ` ${detail}`}`)
  }
  const payload = await response.json()
  const data = payload?.data ?? payload
  if (!data?.token || !data?.expiresAt) {
    // 带出信封形状（截断），否则只知“缺字段”不知 BFF/im_service 实际回了什么。
    throw new Error(`im-token: 响应缺 token/expiresAt: ${JSON.stringify(payload).slice(0, 300)}`)
  }
  return { token: data.token, expiresAt: data.expiresAt }
}
