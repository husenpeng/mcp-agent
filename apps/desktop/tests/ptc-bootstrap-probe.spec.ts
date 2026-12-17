import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { probePtcBootstrap } from '../scripts/ptc-bootstrap-probe.ts'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

async function scratch(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'ptc-bootstrap-'))
  roots.push(root)
  return root
}

describe('packaged program-worker bootstrap probe', () => {
  it('refuses a runtime that ships no bootstrap beside the archive', async () => {
    const root = await scratch()
    await expect(probePtcBootstrap({
      executable: process.execPath,
      archive: join(root, 'app.asar'),
      bootstrap: join(root, 'runtime', 'ptc', 'process.mjs'),
      platform: 'darwin',
    })).rejects.toThrow('ships no program-worker bootstrap')
  })

  it.runIf(process.platform === 'darwin')('rejects a bootstrap the sealed archive still supplies', async () => {
    const root = await scratch()
    await mkdir(join(root, 'app.asar'))
    // The seatbelt compares the spelling it is given, so a temporary directory under
    // /var must be named as /private/var the way the packaged archive is named.
    const archive = join(await realpath(root), 'app.asar')
    const bootstrap = join(archive, 'process.mjs')
    await writeFile(bootstrap, 'console.log("loaded")\n')
    await expect(probePtcBootstrap({
      executable: process.execPath,
      archive,
      bootstrap,
      platform: 'darwin',
    })).rejects.toThrow('still loads through the sealed archive')
  })

  it('leaves the archive denial to the platforms whose profile language can express it', async () => {
    const root = await scratch()
    const bootstrap = join(root, 'process.mjs')
    await writeFile(bootstrap, '')
    await expect(probePtcBootstrap({
      executable: process.execPath,
      archive: join(root, 'app.asar'),
      bootstrap,
      platform: 'win32',
    })).resolves.toBeUndefined()
  })
})
