/**
 * Event-only filesystem observation policy; it registers no service. A weak owner/target map
 * records every authoritative presence/absence observation, single-slot intent listeners derive
 * guards from that state, and the provider performs the atomic freshness/no-clobber check. Without
 * this plugin, tools retain the bare provider's unconditional mutation behavior. See the package
 * README for composition rules.
 * @module @tomato/fs-observation-policy
 */

import type { Context } from '@tomato/cordis'
import z from '@tomato/schemastery'
import { FsError } from '@tomato/fs'
import type { FsObservation, FsTarget, FsVersion, FsWriteIntent } from '@tomato/fs'
import type { FsObservationActor } from './types.ts'

export type { FsObservationActor } from './types.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'fs-observation-policy'

/** Plugin config (all optional — `Config` supplies the defaults). */
export interface Config {
  /**
   * Refuse a literal `edit` of a target this owner never observed. Defaults to
   * false: a literal edit is anchored to the text it replaces, so the provider
   * matches it against current content under its own lock, while a whole-file
   * `write` can replace content the owner never saw. Enable it to require the
   * read-before-edit contract.
   */
  editRequiresObservation?: boolean
}

export const Config: z<Config> = z.object({
  editRequiresObservation: z.boolean().default(false),
})

/** Configuration after schemastery applied the defaults. */
type ResolvedConfig = Required<Config>

/**
 * Per-context observed-file state and the `fs/*` decisions over it. One
 * instance is created per `apply()` so disposal can drop all state for HMR.
 */
class ObservedStateGate {
  /**
   * Observed-file state, keyed first by the owner object (weakly held, so a
   * collected session frees its state), then by {@link FsTarget.targetKey}. An
   * entry's presence is the prior-observation record; its discriminant keeps
   * confirmed absence distinct from an unseen target.
   */
  private observed = new WeakMap<object, Map<string, FsObservation>>()

  /**
   * @param editRequiresObservation - whether an unseen target refuses a literal edit.
   */
  constructor(private readonly editRequiresObservation: boolean) {}

  /**
   * Derive the observed-state owner from the opaque event actor — normally the
   * active agent session. `undefined` when no owner can be derived (e.g. a
   * direct tool call with no agent); such calls read freely but cannot satisfy
   * the write/delete prior-observation policy.
   */
  private owner(actor: object | undefined): object | undefined {
    // tsgolint treats object as assignable to weak FsObservationActor, while tsc still requires the structural cast for property access.
    // See the analyzer-divergence consequence in .agents/notes/archived/process/2026-07-29-oxlint-linter.md.
    // oxlint-disable-next-line typescript/no-unnecessary-type-assertion -- The analyzers disagree on this weak type.
    return (actor as FsObservationActor | undefined)?.agent?.session
  }

  private get(owner: object, targetKey: string): FsObservation | undefined {
    return this.observed.get(owner)?.get(targetKey)
  }

  private set(owner: object, targetKey: string, observation: FsObservation): void {
    let byTarget = this.observed.get(owner)
    if (!byTarget) {
      byTarget = new Map()
      this.observed.set(owner, byTarget)
    }
    byTarget.set(targetKey, observation)
  }

  /** Drop all recorded state (HMR safety / disposal). */
  clear(): void {
    this.observed = new WeakMap()
  }

  /** The prior observation for this owner, or `undefined` when the target is unseen. */
  private prior(target: FsTarget, actor: object | undefined): FsObservation | undefined {
    const owner = this.owner(actor)
    return owner === undefined ? undefined : this.get(owner, target.targetKey)
  }

  /**
   * Decide the write intent: unseen or confirmed absent ⇒ `createIfAbsent`;
   * confirmed present ⇒ `replaceIfVersion` at the observed version.
   */
  writeIntent(target: FsTarget, actor: object | undefined): FsWriteIntent {
    const prior = this.prior(target, actor)
    return prior?.kind === 'present'
      ? { kind: 'replaceIfVersion', version: prior.version }
      : { kind: 'createIfAbsent' }
  }

  /**
   * Decide the edit guard: a confirmed-present observation supplies its version
   * as the CAS basis, so a target that changed since this owner last saw it
   * fails `FS_STALE_VERSION`; a confirmed-absent target rejects with
   * `FS_NOT_FOUND`; an unseen target yields no guard (the provider's
   * unconditional literal edit) unless `editRequiresObservation` is on, which
   * restores the `FS_NOT_OBSERVED` refusal.
   */
  editIntent(target: FsTarget, actor: object | undefined): { version: FsVersion } | undefined {
    const prior = this.prior(target, actor)
    if (prior === undefined) {
      if (!this.editRequiresObservation) return undefined
      throw new FsError(`edit requires reading "${target.displayPath}" first`, 'FS_NOT_OBSERVED')
    }
    if (prior.kind === 'absent') {
      throw new FsError(`cannot edit "${target.displayPath}": not found`, 'FS_NOT_FOUND')
    }
    return { version: prior.version }
  }

  /** Deletion requires the same authoritative present observation as editing. */
  deleteIntent(target: FsTarget, actor: object | undefined): { version: FsVersion } {
    return this.requirePresent(target, actor, 'delete')
  }

  private requirePresent(target: FsTarget, actor: object | undefined, verb: 'edit' | 'delete'): { version: FsVersion } {
    const prior = this.prior(target, actor)
    if (prior === undefined) {
      throw new FsError(`${verb} requires reading "${target.displayPath}" first`, 'FS_NOT_OBSERVED')
    }
    if (prior.kind === 'absent') {
      throw new FsError(`cannot ${verb} "${target.displayPath}": not found`, 'FS_NOT_FOUND')
    }
    return { version: prior.version }
  }

  /** Record an authoritative present or absent observation for this owner and target. */
  observe(target: FsTarget, observation: FsObservation, actor: object | undefined): void {
    const owner = this.owner(actor)
    if (owner) this.set(owner, target.targetKey, observation)
  }
}

/**
 * Register the four `fs/*` listeners. No `inject` — this plugin reads no
 * services; it operates only on its own `WeakMap`. The waterfalls are unbound
 * (the tool dispatches them with no `this`), so the listeners take the raw
 * `(target, actor, next)` arguments.
 */
export function apply(ctx: Context, config: Config): void {
  // schemastery (Config) has already filled every defaulted field.
  const gate = new ObservedStateGate((config as ResolvedConfig).editRequiresObservation)

  ctx.effect(() => () => {
    // Drop all recorded state on disposal so a reloaded plugin starts clean
    // (HMR safety). The WeakMap itself would be GC'd, but replacing it makes the
    // release observable and immediate for tests.
    gate.clear()
  }, 'fs-observation-policy observed-state teardown')

  // fs/write-intent: occupy the single decision slot — do NOT call next().
  // Deferred through Promise.resolve().then so the declared Promise return type
  // holds (a throw rejects, never escapes synchronously through the waterfall).
  ctx.on('fs/write-intent', (target, actor) => Promise.resolve().then(() => gate.writeIntent(target, actor)))

  // fs/edit-intent: occupy the single decision slot — do not call next().
  ctx.on('fs/edit-intent', (target, actor) => Promise.resolve().then(() => gate.editIntent(target, actor)))

  ctx.on('fs/delete-intent', (target, actor) => Promise.resolve().then(() => gate.deleteIntent(target, actor)))

  // fs/observed must remain synchronous and non-throwing: emit does not await
  // promises, and successful mutations have already committed. WeakMap.set
  // satisfies that contract for both presence and absence.
  ctx.on('fs/observed', (target, observation, actor) => {
    gate.observe(target, observation, actor)
  })
}
