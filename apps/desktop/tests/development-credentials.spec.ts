import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { load } from 'js-yaml'
import {
  copyCredentialRefs, credentialRefNames, CREDENTIALS_FILENAME, developmentCredentialsNotice,
} from '../scripts/development-credentials.ts'

const roots: string[] = []

function home(): string {
  const root = mkdtempSync(join(tmpdir(), 'tomato-development-credentials-'))
  roots.push(root)
  return root
}

function store(homeDirectory: string, text: string): string {
  const path = join(homeDirectory, CREDENTIALS_FILENAME)
  writeFileSync(path, text, { mode: 0o600 })
  return path
}

const installed = [
  'version: 1',
  'records:',
  '  client-connection/browser-session:',
  '    kind: grant',
  '    payload:',
  '      version: 1',
  '      secret: installed-browser-secret',
  'refs:',
  '  BLUEAI_API_KEY: installed-blueai',
  '  GPT_API_KEY: installed-gpt',
  '',
].join('\n')

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('development credential references', () => {
  it('lists the sorted reference names of a home', () => {
    const directory = home()
    store(directory, installed)
    expect(credentialRefNames(directory)).toEqual(['BLUEAI_API_KEY', 'GPT_API_KEY'])
  })

  it('reports an absent or reference-free store as empty', () => {
    const absent = home()
    expect(credentialRefNames(absent)).toEqual([])
    expect(developmentCredentialsNotice(absent)).toContain('--copy-credentials')
    const referenceFree = home()
    store(referenceFree, 'version: 1\nrecords: {}\n')
    expect(credentialRefNames(referenceFree)).toEqual([])
    expect(developmentCredentialsNotice(referenceFree)).toContain('stores no model keys')
  })

  it('stays silent once the home stores a reference', () => {
    const directory = home()
    store(directory, installed)
    expect(developmentCredentialsNotice(directory)).toBeUndefined()
  })

  it('copies references into an existing store and keeps its version and records', () => {
    const source = home()
    store(source, installed)
    const target = home()
    const path = store(target, [
      'version: 1',
      'records:',
      '  client-connection/browser-session:',
      '    kind: grant',
      '    payload:',
      '      version: 1',
      '      secret: development-browser-secret',
      'refs:',
      '  GPT_API_KEY: development-gpt',
      '',
    ].join('\n'))
    const result = copyCredentialRefs({ source, target })
    expect(result).toEqual({ copied: ['BLUEAI_API_KEY'], kept: ['GPT_API_KEY'] })
    expect(JSON.stringify(result)).not.toContain('installed')
    const written = load(readFileSync(path, 'utf8')) as {
      version: unknown
      refs: Record<string, string>
      records: Record<string, { payload: { secret: string } }>
    }
    expect(written.refs).toEqual({ BLUEAI_API_KEY: 'installed-blueai', GPT_API_KEY: 'development-gpt' })
    expect(written.version).toBe(1)
    expect(written.records['client-connection/browser-session']?.payload.secret).toBe('development-browser-secret')
    expect(statSync(path).mode & 0o777).toBe(0o600)
  })

  it('creates the store, and its directory, before the first development launch', () => {
    const source = home()
    store(source, installed)
    const target = join(home(), 'not-yet-created')
    expect(copyCredentialRefs({ source, target })).toEqual({ copied: ['BLUEAI_API_KEY', 'GPT_API_KEY'], kept: [] })
    const path = join(target, CREDENTIALS_FILENAME)
    expect((load(readFileSync(path, 'utf8')) as { refs: Record<string, string> }).refs)
      .toEqual({ BLUEAI_API_KEY: 'installed-blueai', GPT_API_KEY: 'installed-gpt' })
    expect(statSync(path).mode & 0o777).toBe(0o600)
  })

  it('leaves the target store untouched when it already holds every reference', () => {
    const source = home()
    store(source, installed)
    const target = home()
    const path = store(target, installed)
    const before = readFileSync(path, 'utf8')
    expect(copyCredentialRefs({ source, target })).toEqual({ copied: [], kept: ['BLUEAI_API_KEY', 'GPT_API_KEY'] })
    expect(readFileSync(path, 'utf8')).toBe(before)
  })

  it('refuses a source that holds no reference, is malformed, or stores a non-string value', () => {
    const empty = home()
    store(empty, 'version: 1\nrecords: {}\n')
    expect(() => copyCredentialRefs({ source: empty, target: home() })).toThrow('holds no key references')
    const malformed = home()
    store(malformed, '- not\n- a mapping\n')
    expect(() => credentialRefNames(malformed)).toThrow('is not a credential document')
    const wrongRefs = home()
    store(wrongRefs, 'version: 1\nrefs: not-a-mapping\n')
    expect(() => credentialRefNames(wrongRefs)).toThrow('refs entry that is not a mapping')
    const nonString = home()
    store(nonString, 'version: 1\nrefs:\n  BLUEAI_API_KEY:\n    nested: value\n')
    expect(() => copyCredentialRefs({ source: nonString, target: home() }))
      .toThrow('stores reference BLUEAI_API_KEY with a non-string value')
  })
})
