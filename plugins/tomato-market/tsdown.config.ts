import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig } from 'tsdown'

/**
 * Embed the reviewed marketing catalog into the bundled host half.
 *
 * A Desktop package set installs this plugin into a profile whose
 * `node_modules` lives inside the application archive, and the archive only
 * holds the entries the build wrote — a JSON file next to `lib/` is not one of
 * them. `src/host/marketing-catalog.json` stays the one reviewed file
 * (`scripts/refresh-marketing-catalog.mjs` edits it, not this bundle).
 *
 * The bundle never carries a marker to find: the bundler constant-folds every
 * spelling of a marker into a plain string literal. The substitution targets the
 * one stable call instead — `readMarketingFile()` inside
 * `validateMarketingCatalog(...)` — and replaces it with an inline literal. A
 * bundle that still calls the loader keeps its source-tree fallback, and a
 * checkout build keeps reading the file.
 *
 * @returns the plugin that inlines the catalog after the bundle is written.
 */
function embedMarketingCatalog() {
  return {
    name: 'tomato-market:embed-marketing-catalog',
    generateBundle(_options: unknown, bundle: Record<string, { type: string, code: string }>) {
      const literal = `JSON.parse(${JSON.stringify(readFileSync(join('.', 'src', 'host', 'marketing-catalog.json'), 'utf8'))})`
      const call = 'validateMarketingCatalog(readMarketingFile())'
      for (const output of Object.values(bundle)) {
        if (output.type !== 'chunk' || !output.code.includes(call)) continue
        output.code = output.code.replaceAll(call, `validateMarketingCatalog(${literal})`)
      }
    },
  }
}

export default defineConfig(({ env }) => env?.TOMATO_BUILD_FACE === 'client' ? [] : [{
  entry: ['lib/types/index.js'],
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  fixedExtension: false,
  dts: false,
  clean: false,
  plugins: [embedMarketingCatalog()],
}])