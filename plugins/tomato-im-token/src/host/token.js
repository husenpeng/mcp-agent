/** 向 BFF 换 im_service 用户级短期 JWT：cookie 名转换 + 最小转发。 */
export async function fetchToken(config, sessionId) {
  if (!config.baseUrl) throw new Error('im-token: baseUrl 未配置')
  if (!sessionId) throw new Error('im-token: 缺少会话，无法换取令牌')
  const response = await fetch(`${config.baseUrl}/api/v1/creator-mcp/token`, {
    method: 'POST',
    headers: { cookie: `session_id=${sessionId}`, accept: 'application/json' },
  })
  if (!response.ok) throw new Error(`im-token: BFF 返回 ${response.status}`)
  const payload = await response.json()
  const data = payload?.data ?? payload
  if (!data?.token || !data?.expiresAt) throw new Error('im-token: 响应缺 token/expiresAt')
  return { token: data.token, expiresAt: data.expiresAt }
}
