/** 令牌插件的配置归一化：BFF 源、cookie 名、刷新周期。 */
export const DEFAULT_PATH = '/api/imtoken'
export const DEFAULT_COOKIE = 'tomato_session'
export const DEFAULT_HEADER = 'x-tomato-session'

export function normalizeOrigin(value) {
  if (typeof value !== 'string' || value.trim() === '') return ''
  try {
    const url = new URL(value.trim())
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : ''
  } catch { return '' }
}

export function resolveConfig(raw = {}, env = process.env) {
  return {
    baseUrl: normalizeOrigin(raw.baseUrl ?? env.TOMATO_WEB_URL ?? 'https://test.tomatoai.vip'),
    path: typeof raw.path === 'string' && raw.path.startsWith('/') ? raw.path.replace(/\/$/, '') : DEFAULT_PATH,
    sessionCookie: raw.sessionCookie || DEFAULT_COOKIE,
    sessionHeader: raw.sessionHeader || DEFAULT_HEADER,
    refreshIntervalMs: Number(raw.refreshIntervalMs) > 0 ? Number(raw.refreshIntervalMs) : 600000,
    expirySkewMs: Number(raw.expirySkewMs) > 0 ? Number(raw.expirySkewMs) : 60000,
  }
}
