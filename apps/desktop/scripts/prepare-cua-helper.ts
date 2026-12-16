/** Prepare the macOS Computer Use helper for an unsigned Desktop package. */
import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, rename, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { CUA_APPLICATION, readCuaApplication } from '../../../scripts/cua-helper/payload.ts'
import { isEntry } from '../../../scripts/release/process.ts'

const APP_ROOT = resolve(import.meta.dirname, '..')
const REPOSITORY_ROOT = resolve(APP_ROOT, '..', '..')
const CUA_PACKAGE_ROOT = join(REPOSITORY_ROOT, 'packages', 'experimental', 'cua-macos')

/** Architecture selectors shared by Desktop packaging and the provider receipt. */
export type CuaHelperArchitecture = 'arm64' | 'x64'

/** One helper build rooted in the provider package. */
export interface PrepareCuaHelperOptions {
  /** Provider package that owns `native/bin`. */
  packageRoot: string
  /** Desktop target architecture. */
  architecture: CuaHelperArchitecture
  /** Process launcher; tests replace the Swift toolchain. */
  run?: (command: string, args: readonly string[]) => Promise<void>
}

function runCommand(command: string, args: readonly string[]): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { stdio: 'inherit' })
    child.once('error', reject)
    child.once('close', (code, signal) => {
      if (code === 0) resolvePromise()
      else reject(new Error(`prepare-cua-helper: ${command} exited with ${String(code ?? signal)}`))
    })
  })
}

/**
 * Build and ad-hoc sign one architecture's helper into `native/bin`.
 * The new build replaces existing helper generations only after its receipt validates,
 * so a failed compilation leaves the previous helper intact.
 * @param options - Provider location, target architecture and process launcher.
 * @returns Absolute path of the selected application.
 * @throws When compilation, signing or receipt validation fails.
 */
export async function prepareCuaHelper(options: PrepareCuaHelperOptions): Promise<string> {
  const native = join(options.packageRoot, 'native')
  const staging = join(native, '.build', `package-${options.architecture}`)
  const directory = join(staging, `darwin-${options.architecture}`)
  await rm(staging, { recursive: true, force: true })
  await (options.run ?? runCommand)('/usr/bin/xcrun', [
    'python3', join(native, 'build_app.py'),
    '--arch', options.architecture === 'x64' ? 'x86_64' : 'arm64',
    '--scratch-path', join(native, '.build', `runtime-${options.architecture}`),
    '--output-directory', directory,
    '--identity', '-',
  ])
  const { bundle } = readCuaApplication(directory)
  const bin = join(native, 'bin')
  await rm(bin, { recursive: true, force: true })
  await rename(staging, bin)
  return join(bin, `darwin-${options.architecture}`, bundle, CUA_APPLICATION)
}

/**
 * Require one architecture's packaged helper before a Desktop build consumes it.
 *
 * A signed build stages the helper from CI instead of compiling it here, so a
 * missing stage would otherwise ship an installer whose Computer Use provider
 * fails on first launch with "helper application is missing from …" — the
 * service then never registers and the Client cannot read application icons.
 * @param options - Provider location and Desktop target architecture.
 * @returns Absolute path of the packaged helper executable.
 * @throws When the receipt or the executable is absent or not executable.
 */
export async function assertCuaHelperPayload(options: {
  packageRoot: string
  architecture: CuaHelperArchitecture
}): Promise<string> {
  const directory = join(options.packageRoot, 'native', 'bin', `darwin-${options.architecture}`)
  const { bundle } = readCuaApplication(directory)
  const executable = join(directory, bundle, CUA_APPLICATION, 'Contents', 'MacOS', 'tomato-cua-native')
  await access(executable, constants.X_OK)
  return executable
}

if (isEntry(import.meta.url)) {
  const { values } = parseArgs({ options: { arch: { type: 'string' } }, allowPositionals: false })
  if (values.arch !== 'arm64' && values.arch !== 'x64') {
    throw new Error('usage: prepare-cua-helper.ts --arch <arm64|x64>')
  }
  const application = await prepareCuaHelper({ packageRoot: CUA_PACKAGE_ROOT, architecture: values.arch })
  console.log(`CUA helper: ${application}`)
}
