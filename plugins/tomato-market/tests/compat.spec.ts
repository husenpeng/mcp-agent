/** The market adapter renames published DeepSeek Harness plugins to the names this installation resolves. */
import { describe, expect, it } from 'vitest'
import { adaptManifest, isRewrittenFile, mapPackageName, mapSpecifier, normalizeHarnessMetadata, rewriteText } from '../src/host/compat.ts'

describe('DeepSeek Harness → Tomato package adaptation', () => {
  it('maps package names through the Tomato rescope table', () => {
    expect(mapPackageName('@deepseek-ai/dsh')).toBe('@tomato/cli')
    expect(mapPackageName('@deepseek-ai/dsh-brand')).toBe('@tomato/branded')
    expect(mapPackageName('@deepseek-ai/dsh-root')).toBe('@tomato/harness')
    expect(mapPackageName('@deepseek-ai/dsh-subagent-dsh-sdk')).toBe('@tomato/subagent-sdk')
    expect(mapPackageName('@deepseek-ai/dshx')).toBe('@tomato/x')
    expect(mapPackageName('@deepseek-ai/dsh-client-ui-primitives')).toBe('@tomato/client-ui-primitives')
    expect(mapPackageName('@deepseek-ai/cordis')).toBe('@tomato/cordis')
    expect(mapPackageName('@deepseek-ai/schemastery')).toBe('@tomato/schemastery')
    expect(mapPackageName('@cordisjs/plugin-loader')).toBe('@tomato/cordis-plugin-loader')
    expect(mapPackageName('@cordisjs/plugin-custom')).toBe('@tomato/cordis-plugin-custom')
    expect(mapPackageName('@deepseek-ai/libreoffice-kit')).toBe('@deepseek-ai/libreoffice-kit')
    expect(mapPackageName('@deepseek-ai/libreoffice-kit-darwin-arm64')).toBe('@deepseek-ai/libreoffice-kit-darwin-arm64')
    expect(mapPackageName('react')).toBe('react')
  })

  it('keeps subpaths and leaves unknown packages alone', () => {
    expect(mapSpecifier('@deepseek-ai/dsh-session/types')).toBe('@tomato/session/types')
    expect(mapSpecifier('@deepseek-ai/dsh-client-ui-primitives')).toBe('@tomato/client-ui-primitives')
    expect(mapSpecifier('@deepseek-ai/libreoffice-kit/style.css')).toBe('@deepseek-ai/libreoffice-kit/style.css')
    expect(mapSpecifier('node:fs')).toBe('node:fs')
    expect(mapSpecifier('./local.js')).toBe('./local.js')
  })

  it('rewrites imports, YAML rows, and JSON, but not repository URLs', () => {
    const text = [
      "import { Context } from '@deepseek-ai/cordis'",
      "const schema = require('@deepseek-ai/schemastery')",
      "    - name: '@deepseek-ai/dsh-session'",
      '{"peer": "@deepseek-ai/dsh-client-locale"}',
      'https://github.com/deepseek-ai/deepseek-harness',
    ].join('\n')
    const rewritten = rewriteText(text)
    expect(rewritten).toContain("from '@tomato/cordis'")
    expect(rewritten).toContain("require('@tomato/schemastery')")
    expect(rewritten).toContain("name: '@tomato/session'")
    expect(rewritten).toContain('"@tomato/client-locale"')
    expect(rewritten).toContain('https://github.com/deepseek-ai/deepseek-harness')
    expect(rewriteText(rewritten)).toBe(rewritten)
  })

  it('maps the client injects and profile bundles of harness metadata', () => {
    const normalized = normalizeHarnessMetadata({
      bundle: { patch: './cordis.patch.yml' },
      client: { platform: 'web', inject: ['@deepseek-ai/dsh-client-locale'], external: ['@deepseek-ai/dsh-api-remotes'] },
      profile: { bundles: ['@deepseek-ai/dsh-x', '@tomato/base'] },
    })
    expect(normalized.client).toMatchObject({ inject: ['@tomato/client-locale'], external: ['@tomato/api-remotes'] })
    expect(normalized.profile).toMatchObject({ bundles: ['@tomato/x', '@tomato/base'] })
  })

  it('produces an installable Tomato manifest', () => {
    const { manifest } = adaptManifest({
      name: 'dsh-demo',
      version: '1.0.0',
      engines: { dsh: '>=0.2.1-rc.2', node: '>=22' },
      peerDependencies: { '@deepseek-ai/cordis': '*', react: '^18' },
      dependencies: { '@deepseek-ai/dsh-session': '^0.2.0', 'left-pad': '^1' },
      dsh: { bundle: { patch: './cordis.patch.yml' }, client: { platform: 'web', inject: ['@deepseek-ai/dsh-client-locale'] } },
    })
    expect(manifest.dsh).toBeUndefined()
    expect(manifest.tomato).toMatchObject({ client: { inject: ['@tomato/client-locale'] } })
    expect(manifest.peerDependencies).toEqual({ '@tomato/cordis': '*', react: '^18', '@tomato/session': '^0.2.0' })
    expect(manifest.dependencies).toEqual({ 'left-pad': '^1' })
    expect(manifest.engines).toEqual({ node: '>=22', tomato: '>=0.2.1-rc.2' })
  })

  it('keeps an existing Tomato manifest and refuses what cannot load', () => {
    const already = adaptManifest({ name: 'demo', tomato: { bundle: { patch: './p.yml' } } })
    expect(already.manifest.tomato).toEqual({ bundle: { patch: './p.yml' } })
    expect(() => adaptManifest({ name: 'demo' })).toThrow(/neither dsh nor tomato/u)
    expect(() => adaptManifest({ name: 'demo', dsh: { client: { platform: 'web' } } })).toThrow(/no bundle patch/u)
    expect(() => adaptManifest(null)).toThrow(/not a JSON object/u)
  })

  it('rewrites code and metadata text only', () => {
    expect(isRewrittenFile('package/lib/client.js')).toBe(true)
    expect(isRewrittenFile('package/cordis.patch.yml')).toBe(true)
    expect(isRewrittenFile('package/package.json')).toBe(true)
    expect(isRewrittenFile('package/logo.png')).toBe(false)
  })
})
