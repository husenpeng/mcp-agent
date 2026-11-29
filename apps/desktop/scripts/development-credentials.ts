/** Model key references for the disposable development Harness home. */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { dump, load } from 'js-yaml'

/** File name of the credential store inside a Harness home directory. */
export const CREDENTIALS_FILENAME = '.credentials.yaml'

/** Parsed credential store: named key references under `refs`, per-plugin records under `records`. */
type CredentialDocument = Record<string, unknown>

/** Which references a copy wrote and which it left alone. */
export interface CopiedCredentialRefs {
  /** Reference names written into the target store. */
  readonly copied: readonly string[]
  /** Reference names the target already stored; their values were not replaced. */
  readonly kept: readonly string[]
}

function isRecord(value: unknown): value is CredentialDocument {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readDocument(path: string): CredentialDocument | undefined {
  if (!existsSync(path)) return undefined
  const parsed: unknown = load(readFileSync(path, 'utf8'))
  if (!isRecord(parsed)) throw new Error(`development credentials: ${path} is not a credential document`)
  return parsed
}

function stringRefs(document: CredentialDocument | undefined, path: string): Record<string, string> {
  const refs: unknown = document?.refs
  if (refs === undefined) return {}
  if (!isRecord(refs)) throw new Error(`development credentials: ${path} has a refs entry that is not a mapping`)
  for (const [name, value] of Object.entries(refs)) {
    if (typeof value !== 'string') throw new Error(`development credentials: ${path} stores reference ${name} with a non-string value`)
  }
  return { ...(refs as Record<string, string>) }
}

/**
 * Names of the key references one Harness home stores.
 * @param home - Harness home directory.
 * @returns Sorted reference names; empty when the store is absent or holds no references.
 * @throws when the store cannot be parsed as a credential document.
 */
export function credentialRefNames(home: string): string[] {
  return Object.keys(stringRefs(readDocument(join(home, CREDENTIALS_FILENAME)), join(home, CREDENTIALS_FILENAME))).sort()
}

/**
 * Copy every stored key reference from an installed Harness home into a development home.
 * The target keeps its own `version` and `records`; a reference it already stores keeps the target value.
 * Values never appear in the returned result.
 * @param options - Installed home holding the keys, and the development home that receives their references.
 * @returns The reference names written and the names left as the target stored them.
 * @throws when the source store is unreadable or holds no references, or the target store is not a credential document.
 */
export function copyCredentialRefs(options: { readonly source: string; readonly target: string }): CopiedCredentialRefs {
  const sourcePath = join(options.source, CREDENTIALS_FILENAME)
  const refs = stringRefs(readDocument(sourcePath), sourcePath)
  const names = Object.keys(refs).sort()
  if (names.length === 0) throw new Error(`development credentials: ${sourcePath} holds no key references`)
  const targetPath = join(options.target, CREDENTIALS_FILENAME)
  const target = readDocument(targetPath)
  const existing = stringRefs(target, targetPath)
  const copied = names.filter(name => !(name in existing))
  if (copied.length > 0) {
    mkdirSync(dirname(targetPath), { recursive: true, mode: 0o700 })
    const next: CredentialDocument = {
      version: 1, ...target, refs: { ...Object.fromEntries(copied.map(name => [name, refs[name]])), ...existing },
    }
    const temporary = `${targetPath}.tmp-development`
    writeFileSync(temporary, dump(next, { lineWidth: 120, noRefs: true }), { mode: 0o600 })
    renameSync(temporary, targetPath)
  }
  return { copied, kept: names.filter(name => name in existing) }
}

/**
 * The launch notice for a development home that cannot reach any model.
 * @param home - Development Harness home directory.
 * @returns The notice, or undefined when the home stores at least one key reference.
 * @throws when the store cannot be parsed as a credential document.
 */
export function developmentCredentialsNotice(home: string): string | undefined {
  if (credentialRefNames(home).length > 0) return undefined
  return `desktop development: ${home} stores no model keys, so no session can reach a model; `
    + 'rerun with --copy-credentials to copy the key references of the installed Harness home, '
    + 'then configure the model providers of this home'
}
