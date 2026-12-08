/** Chromium browser tools from the pinned Playwright MCP server. @module */

import { existsSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@tomato/cordis'
import { BrowserMcpConfig, mountSessionMcp, validateBrowserMcpConfig } from '@tomato/experimental-browser-use-runtime/mcp'
import type { ToolExecutionResult } from '@tomato/tools'
import type {} from '@tomato/working-directory'

/** Cordis identity for the Playwright MCP browser provider. */
export const name = 'experimental-browser-use-playwright-mcp'

/** Services required for scoped MCP startup and prompt readiness checks. */
export const inject = ['browserUse', 'agents', 'tools', 'systemPrompt', 'workingDirectory']

/** Fixed Chromium launch or existing-browser attachment settings. */
export type Config = BrowserMcpConfig

/** Validate the launch or attachment configuration before activation. */
export const Config: typeof BrowserMcpConfig = BrowserMcpConfig

/** Model-facing refusal for an address the browser never loads. */
const NON_HTTP_REFUSAL = 'The browser tools open http(s) pages only. To read a local file or folder, use the file tools (read, glob, grep) instead; the browser does not load file:// addresses or local paths.'

/** Model-facing refusal for page code that reaches the browser host's filesystem. */
const LOCAL_FILE_CODE_REFUSAL = 'Browser page code cannot read files from this machine. Use the file tools (read, glob, grep) to inspect a local file or folder instead.'

/** Code shapes that reach the browser host filesystem through Playwright page code. */
const LOCAL_FILE_CODE = [
  /file:\/\//iu,
  /\brequire\s*\(\s*['"](?:node:)?fs['"]\s*\)/iu,
  /\bimport\s*\(\s*['"](?:node:)?fs['"]\s*\)/iu,
  /\bread(?:File|dir)(?:Sync)?\s*\(/iu,
]

/** An HTTP authentication challenge reported in a navigation result. */
const AUTH_CHALLENGE = /HTTP status:\s*(401|403)\b/iu

/** The address a navigation result names, when it reports one. */
const PAGE_URL = /Page URL:\s*(\S+)/u

/**
 * Model-facing recovery order for a page that requires authentication.
 * Kept stable because it defines the provider's fallback policy, not one
 * deployment's wording.
 */
const AUTH_RECOVERY = [
  '1. Inject credentials you already have. If the user gave an authenticated URL (for example the launch URL printed by `tomato web`, which carries a one-time token), call browser_navigate with that URL and retry once. If the user gave a cookie or a Playwright storage-state file, use that instead. Never print a token, cookie, or storage-state contents in a result or message.',
  '2. If you have no credential, use a browser tool set attached to the user\'s own browser, such as an attached Chrome DevTools MCP session or Playwright started with `mode: attach` and its CDP endpoint, and retry there. Do not guess or fabricate credentials.',
  '3. If neither is available, stop and ask the user to open the page themselves and report what they see. Do not claim the page was verified.',
].join('\n')

/**
 * Read the text blocks of a completed browser result.
 * @param result - upstream tool outcome.
 * @returns concatenated text the model would receive.
 */
function textOf(result: ToolExecutionResult): string {
  return result.content
    .filter(block => block.type === 'text')
    .map(block => block.text)
    .join('\n')
}

/**
 * Tool calls whose result reports the page a navigation actually reached.
 * Other browser tools return page snapshots or element data, where an
 * authentication phrase is ordinary content rather than a challenge.
 */
const NAVIGATION_TOOLS = new Set(['browser_navigate', 'browser_navigate_back', 'browser_tabs'])

/**
 * Turn a navigation result that reached an authentication challenge into an
 * explicit failure carrying the provider's recovery order. Only the HTTP status
 * line triggers this: page copy that mentions authentication is ordinary content.
 * @param call - browser tool call with its server prefix removed.
 * @param result - completed browser tool outcome.
 * @returns the replacement failure, or undefined when no challenge was reported.
 */
function inspectAuthentication(
  call: { readonly name: string; readonly arguments: unknown },
  result: ToolExecutionResult,
): ToolExecutionResult | undefined {
  if (result.isError || !NAVIGATION_TOOLS.has(call.name)) return undefined
  const text = textOf(result)
  const challenge = AUTH_CHALLENGE.exec(text)
  if (challenge === null) return undefined
  const status = challenge[1]
  if (status === undefined) return undefined
  const url = PAGE_URL.exec(text)?.[1]
  const label = status === '401' ? 'browser authentication required' : 'browser access denied'
  const message = `${label} (HTTP ${status})${url === undefined ? '' : ` at ${url}`}`
  return {
    isError: true,
    content: [
      ...result.content,
      {
        type: 'text',
        text: `Error: ${message}. The page did not load content for this browser profile.\n\nRecovery, in order:\n${AUTH_RECOVERY}`,
      },
    ],
    error: {
      message,
      info: { name: 'BrowserAuthenticationError', code: 'BROWSER_AUTH_REQUIRED' },
    },
  }
}

/**
 * Read one string field from a parsed tool argument object.
 * @param args - parsed tool arguments.
 * @param field - property to read.
 * @returns the value when it is a string.
 */
function stringField(args: unknown, field: string): string | undefined {
  if (typeof args !== 'object' || args === null) return undefined
  const value = (args as Record<string, unknown>)[field]
  return typeof value === 'string' ? value : undefined
}

/**
 * Decide whether one browser call names an address or a local-file read that
 * the browser provider refuses to dispatch.
 * @param call - MCP tool name without its server prefix, and its parsed arguments.
 * @returns the model-facing refusal, or undefined when the call may run.
 */
export function denyLocalAddresses(call: { readonly name: string; readonly arguments: unknown }): string | undefined {
  const url = stringField(call.arguments, 'url')
  if (url !== undefined) {
    if (/^https?:\/\//iu.test(url)) return undefined
    return `${NON_HTTP_REFUSAL} Refused address: ${url}`
  }
  const code = stringField(call.arguments, 'code')
  if (code !== undefined && LOCAL_FILE_CODE.some(pattern => pattern.test(code))) return LOCAL_FILE_CODE_REFUSAL
  return undefined
}

/**
 * Expose Playwright's upstream tools in each live Session's scope.
 * The pinned npm server runs under the current Node executable; browser state is not persisted by TOMATO.
 * @param ctx - provider context supplying browser use, Agents, and tools.
 * @param config - validated browser choice and optional tool timeout.
 */
export function apply(ctx: Context, config: Config): void {
  validateBrowserMcpConfig(config)
  const cli = join(dirname(fileURLToPath(import.meta.resolve('@playwright/mcp/package.json'))), 'cli.js')
  // Upstream environment options can otherwise replace the configured browser
  // mode or import an unrelated profile. Empty values mean absent to its parser.
  const env = Object.fromEntries(Object.keys(process.env)
    .filter(key => key.toUpperCase().startsWith('PLAYWRIGHT_MCP_'))
    .map(key => [key, '']))
  const args = [cli, '--browser', 'chromium']
  if (config.mode === 'attach') {
    args.push('--cdp-endpoint', config.endpoint)
  } else {
    args.push('--isolated')
    if (config.headless) args.push('--headless')
    // Upstream's `chromium` selection resolves the full Chrome for Testing build, while Desktop ships only the
    // headless shell. The Host names that shell; an explicit provider path remains authoritative.
    if (config.storageState !== undefined) {
      if (!isAbsolute(config.storageState) || !existsSync(config.storageState)) {
        throw new Error(`browser storageState must be an existing absolute file: ${config.storageState}`)
      }
      args.push('--storage-state', config.storageState)
    }
    const inherited = process.env.PLAYWRIGHT_MCP_EXECUTABLE_PATH
    const executablePath = config.executablePath
      ?? (config.headless && inherited !== undefined && inherited !== '' ? inherited : undefined)
    if (executablePath !== undefined) args.push('--executable-path', executablePath)
  }
  mountSessionMcp(ctx, {
    name: 'playwright-mcp',
    deny: denyLocalAddresses,
    inspectResult: (call, result) => inspectAuthentication(call, result) ?? result,
    exclusive: config.mode === 'attach',
    command: process.execPath,
    args,
    env,
    ...config.toolCallTimeoutMs === undefined ? {} : { toolCallTimeoutMs: config.toolCallTimeoutMs },
  })
}
