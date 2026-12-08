import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { Context } from '@tomato/cordis'
import { afterEach, expect, it, vi } from 'vitest'
import { mountSessionMcp } from '@tomato/experimental-browser-use-runtime/mcp'
import * as Provider from '../src/index.ts'

vi.mock('@tomato/experimental-browser-use-runtime/mcp', async importOriginal => ({
  ...await importOriginal<typeof import('@tomato/experimental-browser-use-runtime/mcp')>(),
  mountSessionMcp: vi.fn(),
}))
afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
})

it('uses the pinned Playwright executable with isolated Chromium launch settings', () => {
  vi.stubEnv('PLAYWRIGHT_MCP_CDP_ENDPOINT', 'http://invalid.example:1')
  vi.stubEnv('PLAYWRIGHT_MCP_EXECUTABLE_PATH', '/shipped/chrome-headless-shell')
  Provider.apply(new Context(), Provider.Config({ mode: 'launch', executablePath: '/custom/chromium', toolCallTimeoutMs: 123 }))
  const options = vi.mocked(mountSessionMcp).mock.calls[0]![1]
  expect(existsSync(options.args[0]!)).toBe(true)
  expect(options).toMatchObject({ name: 'playwright-mcp', exclusive: false, command: process.execPath, toolCallTimeoutMs: 123 })
  expect(options.env?.PLAYWRIGHT_MCP_CDP_ENDPOINT).toBe('')
  expect(options.args.slice(1)).toEqual(['--browser', 'chromium', '--isolated', '--headless', '--executable-path', '/custom/chromium'])
  expect('default' in Provider).toBe(false)
})

it('uses the Host shell when launch configuration names no executable', () => {
  vi.stubEnv('PLAYWRIGHT_MCP_EXECUTABLE_PATH', '/shipped/chrome-headless-shell')
  Provider.apply(new Context(), Provider.Config({ mode: 'launch' }))
  expect(vi.mocked(mountSessionMcp).mock.calls[0]![1].args.slice(1)).toEqual(
    ['--browser', 'chromium', '--isolated', '--headless', '--executable-path', '/shipped/chrome-headless-shell'])
  Provider.apply(new Context(), Provider.Config({ mode: 'launch', headless: false }))
  expect(vi.mocked(mountSessionMcp).mock.calls[1]![1].args.slice(1)).toEqual(['--browser', 'chromium', '--isolated'])
})

it('supports headed launch and attaches without launching a browser or creating a profile', () => {
  Provider.apply(new Context(), Provider.Config({ mode: 'launch', headless: false }))
  expect(vi.mocked(mountSessionMcp).mock.calls[0]![1].args.slice(1)).toEqual(['--browser', 'chromium', '--isolated'])
  Provider.apply(new Context(), Provider.Config({ mode: 'attach', endpoint: 'http://127.0.0.1:9222' }))
  const options = vi.mocked(mountSessionMcp).mock.calls[1]![1]
  expect(options.exclusive).toBe(true)
  expect(options.args.slice(1)).toEqual(['--browser', 'chromium', '--cdp-endpoint', 'http://127.0.0.1:9222'])
})

it('seeds an isolated launch from an existing storage-state file', () => {
  vi.stubEnv('PLAYWRIGHT_MCP_EXECUTABLE_PATH', '')
  const storageState = resolve('package.json')
  Provider.apply(new Context(), Provider.Config({ mode: 'launch', storageState }))
  expect(vi.mocked(mountSessionMcp).mock.calls[0]![1].args.slice(1)).toEqual(
    ['--browser', 'chromium', '--isolated', '--headless', '--storage-state', storageState])
  expect(() => { Provider.apply(new Context(), Provider.Config({ mode: 'launch', storageState: 'relative.json' })) })
    .toThrow('existing absolute file')
  expect(() => { Provider.apply(new Context(), Provider.Config({ mode: 'launch', storageState: resolve('missing-state.json') })) })
    .toThrow('existing absolute file')
})

it('refuses local addresses and page code that reads this machine', () => {
  Provider.apply(new Context(), Provider.Config({ mode: 'launch' }))
  const options = vi.mocked(mountSessionMcp).mock.calls[0]![1]
  expect(options.deny).toBe(Provider.denyLocalAddresses)
  const deny = options.deny!
  expect(deny({ name: 'browser_navigate', arguments: { url: 'https://example.com/share' } })).toBeUndefined()
  expect(deny({ name: 'browser_navigate', arguments: { url: 'file:///Users/me/Downloads/合同/' } }))
    .toContain('Refused address: file:///Users/me/Downloads/合同/')
  expect(deny({ name: 'browser_tabs', arguments: { url: 'about:blank' } })).toContain('http(s) pages only')
  expect(deny({ name: 'browser_click', arguments: { element: 'Sign in', ref: 'e1' } })).toBeUndefined()
  expect(deny({ name: 'browser_run_code_unsafe', arguments: { code: "await page.goto('https://example.com')" } })).toBeUndefined()
  expect(deny({ name: 'browser_run_code_unsafe', arguments: { code: "await page.goto('file:///tmp/a.html')" } })).toContain('file tools')
  expect(deny({ name: 'browser_run_code_unsafe', arguments: { code: "const fs = require('fs'); fs.readdirSync('/tmp')" } })).toContain('file tools')
  expect(deny({ name: 'browser_run_code_unsafe', arguments: { code: 'await page.evaluate(() => document.title)' } })).toBeUndefined()
  // Anything that is not a reviewed argument object reaches the upstream schema.
  expect(deny({ name: 'browser_navigate', arguments: 'not-an-object' })).toBeUndefined()
})

it('rejects malformed endpoints before mounting any browser resources', () => {
  expect(() => { Provider.apply(new Context(), Provider.Config({ mode: 'attach', endpoint: 'http://localhost:bad/path' })) }).toThrow('browser endpoint')
  expect(mountSessionMcp).not.toHaveBeenCalled()
})

it('turns a 401 or 403 navigation into a model-facing authentication failure with the recovery order', () => {
  for (const status of ['401', '403']) {
    Provider.apply(new Context(), Provider.Config({ mode: 'launch' }))
    const inspect = vi.mocked(mountSessionMcp).mock.calls.at(-1)![1].inspectResult!
    const upstream = {
      isError: false as const,
      value: null,
      content: [{
        type: 'text' as const,
        text: `### Ran Playwright code\n### Page\n- Page URL: http://127.0.0.1:43110/\n- HTTP status: ${status} Unauthorized`,
      }],
    }
    const result = inspect({ name: 'browser_navigate', arguments: { url: 'http://127.0.0.1:43110/' } }, upstream)
    expect(result.isError).toBe(true)
    expect(result.content).toHaveLength(2)
    expect(result.content[0]).toEqual(upstream.content[0])
    const label = status === '401' ? 'browser authentication required' : 'browser access denied'
    const guidance = result.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
    expect(guidance).toContain(`${label} (HTTP ${status}) at http://127.0.0.1:43110/`)
    expect(guidance).toContain('call browser_navigate with that URL')
    expect(guidance).toContain('attached to the user\'s own browser')
    expect(guidance).toContain('ask the user to open the page themselves')
    expect(result.error).toEqual({
      message: `${label} (HTTP ${status}) at http://127.0.0.1:43110/`,
      info: { name: 'BrowserAuthenticationError', code: 'BROWSER_AUTH_REQUIRED' },
    })
  }
})

it('leaves ordinary pages, page copy that mentions authentication, and upstream failures untouched', () => {
  Provider.apply(new Context(), Provider.Config({ mode: 'launch' }))
  const inspect = vi.mocked(mountSessionMcp).mock.calls[0]![1].inspectResult!
  const call = { name: 'browser_navigate', arguments: { url: 'https://example.com/' } }
  const loaded = { isError: false as const, value: null, content: [{ type: 'text' as const, text: '### Page\n- Page URL: https://example.com/\n- HTTP status: 200 OK' }] }
  expect(inspect(call, loaded)).toBe(loaded)
  const pageCopy = { isError: false as const, value: null, content: [{ type: 'text' as const, text: '### Page\n- Page URL: https://example.com/docs\n\nAuthentication required for API keys.' }] }
  expect(inspect(call, pageCopy)).toBe(pageCopy)
  const failed = { isError: true as const, content: [{ type: 'text' as const, text: '### Page\n- HTTP status: 401 Unauthorized' }], error: { message: 'network failed' } }
  expect(inspect(call, failed)).toBe(failed)
  const snapshot = { isError: false as const, value: null, content: [{ type: 'text' as const, text: '### Page\n- HTTP status: 401 Unauthorized' }] }
  expect(inspect({ name: 'browser_snapshot', arguments: {} }, snapshot)).toBe(snapshot)
})
