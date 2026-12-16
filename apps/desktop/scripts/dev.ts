/** Build and launch the unpackaged Electron shell against the current workspace. */

import { spawn, execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs, parseEnv } from 'node:util'
import { DESKTOP_HOST_PROTOCOL_VERSION } from '../src/host-protocol.ts'
import { DEVELOPMENT_RELAUNCH_ARGUMENT } from '../src/development-relaunch.ts'
import type { DesktopRelease } from '../src/release.ts'
import { developmentRuntimeDirectory, resolveDesktopBuildTarget } from './desktop-build-paths.mjs'
import { copyCredentialRefs, developmentCredentialsNotice } from './development-credentials.ts'
import { prepareDevelopmentProject } from './development-project.ts'
import { prepareDevelopmentApp } from './development-app.ts'
import { pnpmInvocation } from '../../../scripts/pnpm-invocation.ts'
import { findStaleArtifacts, formatStaleReport } from '../../../scripts/verify-artifact-freshness.ts'
import { preparePrimaryRuntime } from './prepare-primary-runtime.ts'
import { developmentLoginEnvironment, withoutHostLogin } from './development-login.ts'
import { withoutHarnessSession, withoutReleaseSettings } from './development-environment.ts'

const APP_ROOT = resolve(import.meta.dirname, '..')
const REPOSITORY_ROOT = resolve(APP_ROOT, '..', '..')
const BUILD_ROOT = join(APP_ROOT, '.desktop-build')
const DEVELOPMENT_ROOT = join(BUILD_ROOT, 'development')
const DEVELOPMENT_ENV = join(APP_ROOT, 'config', 'development.env')

/**
 * Load the development command's defaults without changing an exported personal value.
 * Values exported by the launching shell win; the file fills only the names it declares.
 * @param fileEnvironment - Parsed development env file.
 */
function applyEnvironmentDefaults(fileEnvironment: Readonly<NodeJS.Dict<string>>): void {
  for (const [name, value] of Object.entries(fileEnvironment)) {
    // An empty file value means "no configured value", not an empty override.
    if (value === undefined || value.trim() === '' || process.env[name] !== undefined) continue
    process.env[name] = value
  }
}

interface PackageManifest {
  readonly version?: string
}

function packageVersion(path: string, subject: string): string {
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as PackageManifest
  if (typeof manifest.version !== 'string') throw new Error(`desktop development: ${subject} has no version`)
  return manifest.version
}

function debugPort(name: string, fallback: number): number {
  const value = process.env[name]
  if (value === undefined || value === '') return fallback
  const port = Number(value)
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`desktop development: ${name} must be an integer from 1 through 65535`)
  }
  return port
}

async function run(command: string, args: readonly string[], cwd: string, environment = process.env): Promise<void> {
  await new Promise<void>((resolvePromise, reject) => {
    const child = spawn(command, args, { cwd, env: environment, stdio: 'inherit' })
    child.once('error', reject)
    child.once('exit', (code, signal) => {
      if (code === 0) resolvePromise()
      else reject(new Error(`desktop development: ${args.join(' ')} exited with ${String(code ?? signal)}`))
    })
  })
}

async function runPackageScript(script: string, cwd: string): Promise<void> {
  if (process.env.npm_execpath === undefined || process.env.npm_execpath === '') {
    throw new Error('desktop development: invoke this launcher through pnpm run dev:desktop or start:desktop')
  }
  const { command, args } = pnpmInvocation(['run', script])
  await run(command, args, cwd)
}

/** Inputs the launcher computes before it starts the development shell. */
interface LaunchOptions {
  /** Copy the key references of the installed Harness home into the development home before launching. */
  readonly copyCredentials: boolean
}

async function launchElectron(options: LaunchOptions): Promise<void> {
  const require = createRequire(import.meta.url)
  const electron: unknown = require('electron')
  if (typeof electron !== 'string') throw new Error('desktop development: electron executable is unavailable')
  const mainPort = debugPort('TOMATO_DESKTOP_MAIN_INSPECT_PORT', 9229)
  const rendererPort = debugPort('TOMATO_DESKTOP_RENDERER_DEBUG_PORT', 9222)
  const hostPort = debugPort('TOMATO_DESKTOP_HOST_INSPECT_PORT', 9230)
  const home = resolve(process.env.TOMATO_HOME ?? join(DEVELOPMENT_ROOT, 'home'))
  if (options.copyCredentials) {
    const copied = copyCredentialRefs({ source: join(homedir(), '.tomato'), target: home })
    console.log(`desktop development: key references in ${home}: copied ${copied.copied.length} (${copied.copied.join(', ')})`
      + (copied.kept.length === 0 ? '' : `; already stored ${copied.kept.length} (${copied.kept.join(', ')})`))
  }
  const credentialsNotice = developmentCredentialsNotice(home)
  if (credentialsNotice !== undefined) console.warn(credentialsNotice)
  const userData = resolve(process.env.TOMATO_DESKTOP_USER_DATA_DIR ?? join(DEVELOPMENT_ROOT, 'electron-user-data'))
  const loginFile = DEVELOPMENT_ENV
  const login = developmentLoginEnvironment(
    existsSync(loginFile) ? parseEnv(readFileSync(loginFile, 'utf8')) : {},
    process.env,
  )
  const environment: NodeJS.ProcessEnv = {
    ...withoutHostLogin(withoutReleaseSettings(process.env)),
    ...login,
    TOMATO_DESKTOP_DEV_APP: '1',
    TOMATO_HOME: home,
    TOMATO_DESKTOP_PRIMARY_RUNTIME_DIR: process.env.TOMATO_DESKTOP_PRIMARY_RUNTIME_DIR ?? developmentRuntimeDirectory(),
    TOMATO_DESKTOP_HOST_INSPECT_PORT: String(hostPort),
    TOMATO_DESKTOP_OPEN_DEVTOOLS: process.env.TOMATO_DESKTOP_OPEN_DEVTOOLS ?? '1',
    ELECTRON_ENABLE_LOGGING: process.env.ELECTRON_ENABLE_LOGGING ?? '1',
  }
  console.log(`desktop development: TOMATO_HOME=${home}`)
  console.log(`desktop development: userData=${userData}`)
  console.log(`desktop development: inspectors main=${String(mainPort)}, renderer=${String(rendererPort)}, host=${String(hostPort)}`)
  // A running development shell restarts into these artifacts instead of keeping the
  // previous build; it acknowledges this request so the launch cannot pass silently.
  const relaunch = `${DEVELOPMENT_RELAUNCH_ARGUMENT}${randomUUID()}`
  if (process.platform === 'darwin') {
    const executable = prepareDevelopmentApp({ electron, appRoot: APP_ROOT, directory: DEVELOPMENT_ROOT, home, userData,
      mainPort, rendererPort, hostPort, openDevtools: environment.TOMATO_DESKTOP_OPEN_DEVTOOLS! })
    await run(executable, [relaunch], APP_ROOT, environment)
    return
  }
  await run(electron, [
    `--inspect=127.0.0.1:${String(mainPort)}`,
    `--remote-debugging-port=${String(rendererPort)}`,
    `--user-data-dir=${userData}`,
    APP_ROOT,
    relaunch,
  ], APP_ROOT, environment)
}

async function main(): Promise<void> {
  // Dropped before the development file applies, so that file can still supply TOMATO_HOME.
  const projection = withoutHarnessSession(process.env)
  for (const name of projection.dropped) delete process.env[name]
  if (projection.dropped.length > 0) console.log(`desktop development: dropped inherited launcher variables: ${projection.dropped.join(', ')}`)
  const developmentFile = existsSync(DEVELOPMENT_ENV) ? parseEnv(readFileSync(DEVELOPMENT_ENV, 'utf8')) : {}
  applyEnvironmentDefaults(developmentFile)
  const { values } = parseArgs({ options: {
    'skip-build': { type: 'boolean', default: false },
    'copy-credentials': { type: 'boolean', default: false },
  } })
  if (!values['skip-build']) {
    await runPackageScript('build:artifacts', REPOSITORY_ROOT)
    await runPackageScript('build', APP_ROOT)
  } else {
    // The reused artifact tree can predate the packages the shell loads, so a plugin edit silently
    // runs its previous build. Report it; the launch itself is the developer's call.
    const stale = formatStaleReport(findStaleArtifacts(REPOSITORY_ROOT))
    if (stale !== '') console.warn(stale)
  }
  for (const path of [
    join(APP_ROOT, 'lib', 'main.js'),
    join(REPOSITORY_ROOT, 'apps', 'desktop-host', 'lib', 'index.js'),
  ]) {
    if (!existsSync(path)) throw new Error(`desktop development: missing built artifact ${path}`)
  }
  const version = packageVersion(join(APP_ROOT, 'package.json'), 'desktop package')
  const pnpmVersion = packageVersion(join(APP_ROOT, 'node_modules', 'pnpm', 'package.json'), 'pnpm package')
  const release: DesktopRelease = {
    schemaVersion: 1,
    version,
    hostProtocolVersion: DESKTOP_HOST_PROTOCOL_VERSION,
    nodeVersion: execFileSync(createRequire(import.meta.url)('electron') as string, ['-p', 'process.versions.node'],
      { encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }).trim(),
    pnpmVersion,
  }
  prepareDevelopmentProject({
    projectDir: join(DEVELOPMENT_ROOT, 'project'),
    cliDir: join(REPOSITORY_ROOT, 'apps', 'cli'),
    hostDir: join(REPOSITORY_ROOT, 'apps', 'desktop-host'),
    dependencyDir: join(REPOSITORY_ROOT, 'node_modules', '.pnpm', 'node_modules'),
    release,
    target: resolveDesktopBuildTarget(),
  })
  await preparePrimaryRuntime()
  await launchElectron({ copyCredentials: values['copy-credentials'] === true })
}

await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
