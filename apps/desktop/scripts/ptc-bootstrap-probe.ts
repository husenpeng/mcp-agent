/** Prove the shipped program-worker bootstrap loads where the packaged file policy confines it. */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'

/**
 * Text the worker bootstraps throw when they load without an inherited control channel.
 * Reaching it proves the entry executed, past every module it imports.
 */
const MISSING_CONTROL_CHANNEL = 'subprocess control channel was not inherited'

/** Inputs that identify one packaged installation. */
export interface PtcBootstrapProbe {
  /** Packaged executable that runs Node programs. */
  readonly executable: string
  /** Sealed installation archive the file policy refuses to the worker. */
  readonly archive: string
  /** Bootstrap shipped outside the archive. */
  readonly bootstrap: string
  /** Host platform; only the macOS seatbelt can express the archive read denial. */
  readonly platform?: NodeJS.Platform
}

function run(executable: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    })
    let output = ''
    const collect = (chunk: Buffer): void => { output = (output + chunk.toString('utf8')).slice(-4000) }
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)
    child.on('error', reject)
    child.on('close', () => { resolve(output) })
  })
}

/**
 * Start the shipped worker under the packaged file policy and require its own entry to run.
 * @param probe - packaged executable, sealed archive, and shipped bootstrap.
 * @returns Resolves when the bootstrap is present and loads without reading the archive.
 */
export async function probePtcBootstrap(probe: PtcBootstrapProbe): Promise<void> {
  if (!existsSync(probe.bootstrap)) {
    throw new Error(`desktop smoke: the packaged runtime ships no program-worker bootstrap at ${probe.bootstrap}`)
  }
  if ((probe.platform ?? process.platform) !== 'darwin') return
  const profile = `(version 1)(allow default)(deny file-read* (subpath "${probe.archive}"))`
  const output = await run('sandbox-exec', ['-p', profile, probe.executable, probe.bootstrap, '0'])
  if (/FILE_ERROR_ACCESS_DENIED|MODULE_NOT_FOUND/u.test(output)) {
    throw new Error(`desktop smoke: ${probe.bootstrap} still loads through the sealed archive: ${output}`)
  }
  if (!output.includes(MISSING_CONTROL_CHANNEL)) {
    throw new Error(`desktop smoke: ${probe.bootstrap} did not run its own entry: ${output}`)
  }
}
