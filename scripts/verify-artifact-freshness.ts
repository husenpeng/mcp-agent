/**
 * Report workspace packages whose compiled entry predates the newest source file it is built from.
 *
 * A source launch reuses the existing artifact tree: plugins resolve through their package manifest
 * to `lib/`, so a source edit without a rebuild runs the previous build silently. The check compares
 * modification times and therefore reports an edit, not a semantic change; a comment-only edit is
 * reported too, because the running code no longer matches the source a reader would consult.
 *
 * `--warn` prints the report and exits 0; without it the report exits 1.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { parseArgs } from 'node:util'

/** One package whose compiled entry is older than a source file it is built from. */
export interface StaleArtifact {
  /** Package name from its manifest, or its workspace path when the manifest has no name. */
  readonly packageName: string
  /** Workspace-relative path of the compiled entry that a launch would load. */
  readonly artifact: string
  /** Workspace-relative path of the newest source file, which the artifact does not contain. */
  readonly source: string
  /** How far the source is newer than the artifact, in milliseconds. */
  readonly lagMs: number
}

/** Compiled-entry paths in a package manifest: `main`, else the default of the root export. */
function manifestEntry(manifest: { main?: unknown; exports?: unknown }): string | undefined {
  if (typeof manifest.main === 'string') return manifest.main
  const root = manifest.exports
  if (typeof root !== 'object' || root === null) return undefined
  const defaultExport = (root as Record<string, unknown>)['.']
  if (typeof defaultExport === 'string') return defaultExport
  if (typeof defaultExport !== 'object' || defaultExport === null) return undefined
  const fallback = (defaultExport as Record<string, unknown>).default
  return typeof fallback === 'string' ? fallback : undefined
}

/** The newest TypeScript source file under `<package>/src`, ignoring declaration output. */
function newestSource(packageDir: string): { path: string; mtimeMs: number } | undefined {
  const sourceRoot = join(packageDir, 'src')
  let newest: { path: string; mtimeMs: number } | undefined
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules') visit(path)
        continue
      }
      if (!/\.(?:ts|tsx|mts)$/.test(entry.name) || entry.name.endsWith('.d.ts')) continue
      const { mtimeMs } = statSync(path)
      if (newest === undefined || mtimeMs > newest.mtimeMs) newest = { path, mtimeMs }
    }
  }
  if (existsSync(sourceRoot)) visit(sourceRoot)
  return newest
}

/**
 * @param root - workspace root holding `packages/<group>/<package>/`.
 * @returns every package whose existing compiled entry is older than its newest source file.
 */
export function findStaleArtifacts(root: string): StaleArtifact[] {
  const stale: StaleArtifact[] = []
  const groups = join(root, 'packages')
  if (!existsSync(groups)) return stale
  for (const group of readdirSync(groups, { withFileTypes: true })) {
    if (!group.isDirectory()) continue
    const groupDir = join(groups, group.name)
    for (const entry of readdirSync(groupDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const packageDir = join(groupDir, entry.name)
      const manifestPath = join(packageDir, 'package.json')
      if (!existsSync(manifestPath)) continue
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { main?: unknown; exports?: unknown; name?: unknown }
      const entryPath = manifestEntry(manifest)
      if (entryPath === undefined) continue
      const artifactPath = join(packageDir, entryPath)
      if (!existsSync(artifactPath)) continue
      const source = newestSource(packageDir)
      if (source === undefined) continue
      const lagMs = source.mtimeMs - statSync(artifactPath).mtimeMs
      if (lagMs <= 0) continue
      stale.push({
        packageName: typeof manifest.name === 'string' ? manifest.name : relative(root, packageDir),
        artifact: relative(root, artifactPath),
        source: relative(root, source.path),
        lagMs,
      })
    }
  }
  return stale.sort((left, right) => right.lagMs - left.lagMs)
}

/**
 * @param stale - artifacts reported by {@link findStaleArtifacts}.
 * @returns a report naming the oldest artifacts first, or an empty string when nothing is stale.
 */
export function formatStaleReport(stale: readonly StaleArtifact[]): string {
  if (stale.length === 0) return ''
  const lines = stale.map(item =>
    `  ${item.packageName}: ${item.artifact} is older than ${item.source} (${String(Math.round(item.lagMs / 1000))}s)`)
  return [
    `${String(stale.length)} package(s) would launch with compiled code older than their source:`,
    ...lines,
    'run `pnpm run build:artifacts`, or `pnpm run dev:web` / `dev:desktop`, before launching.',
  ].join('\n')
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { warn: { type: 'boolean', default: false } } })
  const report = formatStaleReport(findStaleArtifacts(process.cwd()))
  if (report !== '') {
    console.warn(report)
    if (!values.warn) process.exitCode = 1
  }
}
