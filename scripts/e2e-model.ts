/**
 * Resolve the model route the repository's live tests use, and feed it to the names they already read.
 *
 * The root `.env` is the primary source. When it names a relay (`BLUE_BASE_URL` with `BLUE_API_KEY`),
 * every live test sends its model requests there; without it, the route falls back to the DeepSeek names.
 * A `TOMATO_E2E_*` variable overrides one field or the whole source. The route then supplies the
 * conventional names existing specs, overlays, and provider defaults read, so a spec follows `.env`
 * without changes of its own.
 *
 * @module scripts/e2e-model
 */

/**
 * Origin of the official DeepSeek API; only an endpoint there serves the official-only behaviors.
 * It is the origin of `PUBLIC_BASE_URL` in `@tomato/llm-deepseek`; the spec keeps the two equal, because this
 * module runs before a Vitest configuration can resolve workspace packages.
 */
const OFFICIAL_ORIGIN = 'https://api.deepseek.com'

/** Model ids the two sources serve: the relay spells its DeepSeek catalog with capitals. */
const ROUTE_MODELS = {
  relay: { model: 'DeepSeek-V4-Flash', modelPro: 'DeepSeek-V4-Pro' },
  deepseek: { model: 'deepseek-v4-flash', modelPro: 'deepseek-v4-pro' },
} as const

/** Where a route's endpoint and credential come from. */
export type E2eModelSource = 'relay' | 'deepseek'

/** Variables that select the source or override one field of the route. */
export const E2E_MODEL_OVERRIDE = {
  source: 'TOMATO_E2E_MODEL_SOURCE',
  apiKeyEnv: 'TOMATO_E2E_API_KEY_ENV',
  baseURL: 'TOMATO_E2E_BASE_URL',
  model: 'TOMATO_E2E_MODEL',
  modelPro: 'TOMATO_E2E_MODEL_PRO',
} as const

/** Variables the resolved route publishes for specs, overlays, and child processes. */
export const E2E_MODEL_PUBLISHED = {
  enabled: 'TOMATO_E2E_MODEL_ENABLED',
  official: 'TOMATO_E2E_MODEL_OFFICIAL',
} as const

/** The model route of one test run. */
export interface E2eModelRoute {
  /** Whether a live route exists; a spec without one skips. */
  readonly enabled: boolean
  /** Source of the endpoint and credential, or `none` when no route exists. */
  readonly source: E2eModelSource | 'none'
  /** Whether requests reach the official DeepSeek API, which alone serves the official-only behaviors. */
  readonly official: boolean
  /** Environment variable that holds the credential. */
  readonly apiKeyEnv: string
  /** Messages endpoint root; `undefined` leaves the provider on its public default. */
  readonly baseURL: string | undefined
  /** Model id of the flash tier. */
  readonly model: string
  /** Model id of the pro tier. */
  readonly modelPro: string
}

type Environment = Record<string, string | undefined>

/** Read a defined, non-empty variable. */
function value(env: Environment, name: string): string | undefined {
  const raw = env[name]
  return raw === undefined || raw === '' ? undefined : raw
}

/** Select the source: an explicit choice, else `.env`'s relay, else the DeepSeek names. */
function selectSource(env: Environment): E2eModelSource | 'none' {
  const chosen = value(env, E2E_MODEL_OVERRIDE.source)
  if (chosen !== undefined && chosen !== 'none') {
    if (chosen !== 'relay' && chosen !== 'deepseek') {
      throw new Error(`${E2E_MODEL_OVERRIDE.source} must be relay or deepseek, got ${JSON.stringify(chosen)}`)
    }
    if (chosen === 'relay' && (value(env, 'BLUE_BASE_URL') === undefined || value(env, 'BLUE_API_KEY') === undefined)) {
      throw new Error(`${E2E_MODEL_OVERRIDE.source}=relay needs BLUE_BASE_URL and BLUE_API_KEY`)
    }
    return chosen
  }
  if (value(env, 'BLUE_BASE_URL') !== undefined && value(env, 'BLUE_API_KEY') !== undefined) return 'relay'
  return value(env, 'DEEPSEEK_API_KEY') === undefined ? 'none' : 'deepseek'
}

/** Whether an endpoint root is the official API; a root without an http(s) origin is a misconfiguration. */
function officialOrigin(baseURL: string): boolean {
  const parsed = tryParseHttpUrl(baseURL)
  return parsed !== undefined && parsed.origin === OFFICIAL_ORIGIN
}

/** Parse an absolute http(s) URL, or name the misconfiguration. */
function tryParseHttpUrl(baseURL: string): URL | undefined {
  const invalid = () => new Error(`the test model endpoint must be an absolute http(s) URL, got ${JSON.stringify(baseURL)}`)
  let parsed: URL
  try {
    parsed = new URL(baseURL)
  } catch {
    throw invalid()
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw invalid()
  return parsed
}

/**
 * Resolve the model route of one test run.
 * @param env - Environment to read; the root `.env` is loaded into it before this call.
 * @returns The route, disabled when no source names a credential.
 * @throws when an explicit source is unknown or names the relay without its two variables.
 */
export function resolveE2eModel(env: Environment = process.env): E2eModelRoute {
  const source = selectSource(env)
  const base = source === 'relay'
    ? { apiKeyEnv: 'BLUE_API_KEY', baseURL: value(env, 'BLUE_BASE_URL'), ...ROUTE_MODELS.relay }
    : { apiKeyEnv: 'DEEPSEEK_API_KEY', baseURL: value(env, 'DEEPSEEK_BASE_URL'), ...ROUTE_MODELS.deepseek }
  const baseURL = value(env, E2E_MODEL_OVERRIDE.baseURL) ?? base.baseURL?.replace(/\/+$/u, '')
  const official = baseURL === undefined || officialOrigin(baseURL)
  return {
    enabled: source !== 'none',
    source,
    official,
    apiKeyEnv: value(env, E2E_MODEL_OVERRIDE.apiKeyEnv) ?? base.apiKeyEnv,
    baseURL,
    model: value(env, E2E_MODEL_OVERRIDE.model) ?? base.model,
    modelPro: value(env, E2E_MODEL_OVERRIDE.modelPro) ?? base.modelPro,
  }
}

/**
 * Publish the route under the names specs, overlays, and provider defaults read.
 *
 * A relay route also rewrites `DEEPSEEK_API_KEY` and `DEEPSEEK_BASE_URL` in `env`: the API-key adapter
 * resolves its credential and endpoint through them when a composition names neither, and `.env` wins over
 * a DeepSeek key exported beside it. The write reaches this process and its children only.
 * @param env - Environment to read and write; the root `.env` is loaded into it before this call.
 * @returns The resolved route.
 */
export function applyE2eModel(env: Environment = process.env): E2eModelRoute {
  const route = resolveE2eModel(env)
  if (route.source === 'relay') {
    env.DEEPSEEK_API_KEY = env[route.apiKeyEnv]
    env.DEEPSEEK_BASE_URL = route.baseURL
  }
  env[E2E_MODEL_OVERRIDE.model] = route.model
  env[E2E_MODEL_OVERRIDE.modelPro] = route.modelPro
  env[E2E_MODEL_PUBLISHED.enabled] = route.enabled ? '1' : '0'
  env[E2E_MODEL_PUBLISHED.official] = route.official ? '1' : '0'
  env[E2E_MODEL_OVERRIDE.source] = route.source
  return route
}

/**
 * Whether a run reaches the official DeepSeek API.
 * @param env - Environment of the running test process.
 * @returns True only for the official endpoint; the relay and keyless runs answer false.
 */
export function isOfficialE2eModel(env: Environment = process.env): boolean {
  return env[E2E_MODEL_PUBLISHED.official] === '1'
}
