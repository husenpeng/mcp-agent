/** Unsigned Desktop packaging prepares the target helper and rejects incomplete receipts. */
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { CUA_APPLICATION, cuaApplicationDigest } from '../../../scripts/cua-helper/payload.ts'
import { prepareCuaHelper } from '../scripts/prepare-cua-helper.ts'

function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), 'prepare-cua-helper-'))
  onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  return join(root, 'cua-macos')
}

function writeApplication(directory: string, executable = true): void {
  const staged = join(directory, 'staged', CUA_APPLICATION)
  for (const [path, bytes] of Object.entries({
    'Contents/Info.plist': 'identity',
    'Contents/MacOS/tomato-cua-native': 'executable',
    'Contents/Resources/TOMATOComputerUse.icns': 'icon',
    'Contents/_CodeSignature/CodeResources': 'signature',
  })) {
    mkdirSync(join(staged, path, '..'), { recursive: true })
    writeFileSync(join(staged, path), bytes)
  }
  chmodSync(join(staged, 'Contents/MacOS/tomato-cua-native'), executable ? 0o755 : 0o644)
  const bundle = cuaApplicationDigest(staged)
  renameSync(join(directory, 'staged'), join(directory, bundle))
  writeFileSync(join(directory, 'current.json'), JSON.stringify({ bundle }))
}

it('builds the target architecture into a clean native/bin', async () => {
  const packageRoot = fixture()
  mkdirSync(join(packageRoot, 'native/bin/darwin-arm64/stale'), { recursive: true })
  const calls: { command: string; args: readonly string[] }[] = []
  const application = await prepareCuaHelper({
    packageRoot,
    architecture: 'x64',
    run: async (command, args) => {
      calls.push({ command, args })
      writeApplication(args[args.indexOf('--output-directory') + 1]!)
    },
  })
  expect(calls).toEqual([{ command: '/usr/bin/xcrun', args: [
    'python3', join(packageRoot, 'native/build_app.py'), '--arch', 'x86_64',
    '--scratch-path', join(packageRoot, 'native/.build/runtime-x64'),
    '--output-directory', join(packageRoot, 'native/.build/package-x64/darwin-x64'), '--identity', '-',
  ] }])
  expect(readdirSync(join(packageRoot, 'native/bin'))).toEqual(['darwin-x64'])
  const { bundle } = JSON.parse(readFileSync(join(packageRoot, 'native/bin/darwin-x64/current.json'), 'utf8')) as { bundle: string }
  expect(application).toBe(join(packageRoot, 'native/bin/darwin-x64', bundle, CUA_APPLICATION))
})

it('rejects a helper the provider cannot execute without discarding the previous build', async () => {
  const packageRoot = fixture()
  mkdirSync(join(packageRoot, 'native/bin/darwin-arm64/stale'), { recursive: true })
  await expect(prepareCuaHelper({
    packageRoot,
    architecture: 'arm64',
    run: async (_command, args) => { writeApplication(args[args.indexOf('--output-directory') + 1]!, false) },
  })).rejects.toThrow('CUA helper is not executable')
  expect(readdirSync(join(packageRoot, 'native/bin/darwin-arm64'))).toEqual(['stale'])
})
