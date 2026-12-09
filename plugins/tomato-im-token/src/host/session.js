/** 从浏览器请求取 auth_service 会话（Desktop header 优先，其次 cookie）。 */
export function readCookie(header, name) {
  if (typeof header !== 'string' || header === '') return undefined
  for (const part of header.split(';')) {
    const at = part.indexOf('=')
    if (at < 0) continue
    if (part.slice(0, at).trim() !== name) continue
    const value = part.slice(at + 1).trim()
    return value === '' ? undefined : value
  }
  return undefined
}

export function sessionOf(headers, config) {
  const raw = headers[config.sessionHeader]
  const fromHeader = Array.isArray(raw) ? raw[0] : raw
  if (fromHeader) return fromHeader
  return readCookie(headers.cookie, config.sessionCookie)
}
