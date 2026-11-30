import { describe, expect, it } from 'vitest'
import { PUBLIC_BASE_URL } from '@tomato/llm-deepseek'
import { E2E_MODEL_OVERRIDE, E2E_MODEL_PUBLISHED, applyE2eModel, isOfficialE2eModel, resolveE2eModel } from './e2e-model.ts'

const RELAY = 'https://relay.example.test'
type Environment = Record<string, string | undefined>
const env = (entries: Record<string, string | undefined>): Environment => ({ ...entries })

describe('resolveE2eModel', () => {
  it('stays disabled when no source names a credential', () => {
    expect(resolveE2eModel(env({}))).toEqual({
      enabled: false, source: 'none', official: true, apiKeyEnv: 'DEEPSEEK_API_KEY', baseURL: undefined,
      model: 'deepseek-v4-flash', modelPro: 'deepseek-v4-pro',
    })
  })

  it('takes the relay from the .env names and spells its DeepSeek catalog with capitals', () => {
    expect(resolveE2eModel(env({ BLUE_BASE_URL: `${RELAY}/`, BLUE_API_KEY: 'relay-key' }))).toMatchObject({
      enabled: true, source: 'relay', official: false, apiKeyEnv: 'BLUE_API_KEY', baseURL: RELAY,
      model: 'DeepSeek-V4-Flash', modelPro: 'DeepSeek-V4-Pro',
    })
  })

  it('prefers the relay over DeepSeek names exported beside it', () => {
    const route = resolveE2eModel(env({ BLUE_BASE_URL: RELAY, BLUE_API_KEY: 'relay-key', DEEPSEEK_API_KEY: 'official-key' }))
    expect(route.source).toBe('relay')
  })

  it('ignores an empty relay variable and falls back to the DeepSeek names', () => {
    const route = resolveE2eModel(env({
      BLUE_BASE_URL: '', BLUE_API_KEY: 'relay-key', DEEPSEEK_API_KEY: 'official-key', DEEPSEEK_BASE_URL: PUBLIC_BASE_URL,
    }))
    expect(route).toMatchObject({
      enabled: true, source: 'deepseek', official: true, apiKeyEnv: 'DEEPSEEK_API_KEY', model: 'deepseek-v4-flash',
    })
  })

  it('recognizes the provider public endpoint as the official API', () => {
    expect(resolveE2eModel(env({ DEEPSEEK_API_KEY: 'key', DEEPSEEK_BASE_URL: PUBLIC_BASE_URL })).official).toBe(true)
  })

  it('treats a non-official DeepSeek endpoint as a third-party route', () => {
    expect(resolveE2eModel(env({ DEEPSEEK_API_KEY: 'key', DEEPSEEK_BASE_URL: 'https://proxy.example.test/anthropic' })).official).toBe(false)
  })

  it('lets an explicit source choose the DeepSeek names while the relay is configured', () => {
    const route = resolveE2eModel(env({
      TOMATO_E2E_MODEL_SOURCE: 'deepseek', BLUE_BASE_URL: RELAY, BLUE_API_KEY: 'relay-key', DEEPSEEK_API_KEY: 'official-key',
    }))
    expect(route).toMatchObject({ source: 'deepseek', apiKeyEnv: 'DEEPSEEK_API_KEY', model: 'deepseek-v4-flash' })
  })

  it('lets an explicit source choose the relay while a DeepSeek key is exported too', () => {
    const route = resolveE2eModel(env({
      TOMATO_E2E_MODEL_SOURCE: 'relay', BLUE_BASE_URL: RELAY, BLUE_API_KEY: 'relay-key', DEEPSEEK_API_KEY: 'official-key',
    }))
    expect(route.apiKeyEnv).toBe('BLUE_API_KEY')
  })

  it('overrides one field at a time', () => {
    const route = resolveE2eModel(env({
      BLUE_BASE_URL: RELAY, BLUE_API_KEY: 'relay-key',
      [E2E_MODEL_OVERRIDE.apiKeyEnv]: 'OTHER_KEY', [E2E_MODEL_OVERRIDE.baseURL]: 'https://other.example.test',
      [E2E_MODEL_OVERRIDE.model]: 'other-flash', [E2E_MODEL_OVERRIDE.modelPro]: 'other-pro',
    }))
    expect(route).toMatchObject({
      apiKeyEnv: 'OTHER_KEY', baseURL: 'https://other.example.test', model: 'other-flash', modelPro: 'other-pro', official: false,
    })
  })

  it('refuses an unknown source and a relay without its two variables', () => {
    expect(() => resolveE2eModel(env({ [E2E_MODEL_OVERRIDE.source]: 'official' }))).toThrow('TOMATO_E2E_MODEL_SOURCE must be relay or deepseek')
    expect(() => resolveE2eModel(env({ [E2E_MODEL_OVERRIDE.source]: 'relay' }))).toThrow('TOMATO_E2E_MODEL_SOURCE=relay needs BLUE_BASE_URL and BLUE_API_KEY')
  })

  it('refuses an endpoint that is not an absolute http(s) URL', () => {
    expect(() => resolveE2eModel(env({ BLUE_BASE_URL: 'relay.example.test', BLUE_API_KEY: 'relay-key' }))).toThrow('absolute http(s) URL')
    expect(() => resolveE2eModel(env({ BLUE_BASE_URL: 'ftp://relay.example.test', BLUE_API_KEY: 'relay-key' }))).toThrow('absolute http(s) URL')
  })
})

describe('applyE2eModel', () => {
  it('rewrites the conventional names for a relay route and publishes the route', () => {
    const environment = env({
      BLUE_BASE_URL: RELAY, BLUE_API_KEY: 'relay-key', DEEPSEEK_API_KEY: 'official-key', DEEPSEEK_BASE_URL: 'https://stale.example.test',
    })
    const route = applyE2eModel(environment)
    expect(environment).toMatchObject({
      DEEPSEEK_API_KEY: 'relay-key', DEEPSEEK_BASE_URL: RELAY,
      TOMATO_E2E_MODEL: 'DeepSeek-V4-Flash', TOMATO_E2E_MODEL_PRO: 'DeepSeek-V4-Pro',
      [E2E_MODEL_PUBLISHED.enabled]: '1', [E2E_MODEL_PUBLISHED.official]: '0', TOMATO_E2E_MODEL_SOURCE: 'relay',
    })
    expect(route.enabled).toBe(true)
    expect(isOfficialE2eModel(environment)).toBe(false)
    // A second pass reads the published names and reaches the same route.
    expect(applyE2eModel(environment)).toEqual(route)
  })

  it('leaves the DeepSeek names of a DeepSeek route alone', () => {
    const environment = env({ DEEPSEEK_API_KEY: 'official-key' })
    applyE2eModel(environment)
    expect(environment).toMatchObject({
      DEEPSEEK_API_KEY: 'official-key', TOMATO_E2E_MODEL: 'deepseek-v4-flash',
      [E2E_MODEL_PUBLISHED.enabled]: '1', [E2E_MODEL_PUBLISHED.official]: '1', TOMATO_E2E_MODEL_SOURCE: 'deepseek',
    })
    expect(environment.DEEPSEEK_BASE_URL).toBeUndefined()
    expect(isOfficialE2eModel(environment)).toBe(true)
  })

  it('publishes a disabled route without touching any credential', () => {
    const environment = env({ DEEPSEEK_BASE_URL: 'https://stale.example.test' })
    const route = applyE2eModel(environment)
    expect(route.enabled).toBe(false)
    expect(environment).toMatchObject({
      DEEPSEEK_BASE_URL: 'https://stale.example.test', [E2E_MODEL_PUBLISHED.enabled]: '0', TOMATO_E2E_MODEL_SOURCE: 'none',
    })
    expect(environment.DEEPSEEK_API_KEY).toBeUndefined()
    expect(isOfficialE2eModel(environment)).toBe(false)
  })

  it('marks a keyless run on the public default as official', () => {
    const environment = env({})
    applyE2eModel(environment)
    expect(isOfficialE2eModel(environment)).toBe(true)
  })
})
