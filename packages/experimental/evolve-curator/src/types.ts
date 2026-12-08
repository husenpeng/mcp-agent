/** Shared types for curation: the plan a model returns, the skill file it writes, and the run record. @module */

/** Scope a curated skill lives in: the shared user root, or one robot's own root. */
export type SkillOrigin = 'general' | { readonly robot: string }

/** One operation the curator's model reply asks for. */
export type CurateOp =
  /** Create a new skill file. */
  | { readonly op: 'add'; readonly name: string; readonly trigger: string; readonly procedure: readonly string[]; readonly failureModes: readonly string[]; readonly fromSignatures: readonly string[] }
  /** Replace the body of an existing skill, keeping its identity. */
  | { readonly op: 'edit'; readonly name: string; readonly trigger?: string; readonly procedure: readonly string[]; readonly failureModes: readonly string[]; readonly fromSignatures: readonly string[] }
  /** Count one more piece of evidence for an existing skill. */
  | { readonly op: 'upvote'; readonly name: string; readonly fromSignatures: readonly string[] }
  /** Count evidence against an existing skill. */
  | { readonly op: 'downvote'; readonly name: string; readonly reason: string }

/** A validated plan: every operation names a skill the chunk carried or adds a new one under the cap. */
export interface CuratePlan {
  readonly ops: readonly CurateOp[]
}

/** Frontmatter the curator writes under `metadata`, the only object the skill loader keeps verbatim. */
export interface SkillMetadata {
  /** Where the skill applies. */
  readonly origin: SkillOrigin
  /** Lifecycle state; only `active` skills reach the model catalog. */
  readonly status: 'candidate' | 'active' | 'retired'
  /** Times independent failures or outcomes supported this skill. */
  readonly evidence: number
  /** ISO date the skill was first written. */
  readonly created: string
  /** ISO date of the last change. */
  readonly updated: string
  /** Failure signatures this skill was derived from. */
  readonly fromSignatures: readonly string[]
}

/** One skill file as the curator reads it back. */
export interface SkillFile {
  /** Directory name and skill name. */
  readonly name: string
  /** Routing description. */
  readonly description: string
  /** Body without frontmatter. */
  readonly body: string
  /** Curator-owned metadata. */
  readonly metadata: SkillMetadata
  /** Whether the loader hides it from the model. */
  readonly modelInvocable: boolean
}

/** Outcome of one operation after the plan was applied. */
export type OpResult =
  | { readonly op: CurateOp['op']; readonly name: string; readonly status: 'applied'; readonly detail: string }
  | { readonly op: CurateOp['op']; readonly name: string; readonly status: 'skipped'; readonly detail: string }

/** What one curation run did. */
export interface CurateOutcome {
  /** Why a run produced nothing, or undefined when it ran. */
  readonly skipped?: string
  /** Results in plan order. */
  readonly results: readonly OpResult[]
  /** Skills the run nominated for retirement because the scope was full. */
  readonly retiredNominations: readonly string[]
}

/** Logged record of one curation run. */
export interface CurateRunRecord {
  readonly route: { readonly provider: string; readonly model: string }
  readonly system: string
  readonly input: string
  /** Raw model reply, bounded. */
  readonly reply: string
  readonly maxTokens: number
  readonly outcome: CurateOutcome
}

/** Logged record of one profile consolidation. */
export interface ProfileRunRecord {
  readonly route: { readonly provider: string; readonly model: string }
  readonly system: string
  readonly inputChars: number
  /** Raw model reply, bounded. */
  readonly reply: string
  readonly outcome: 'written' | 'unchanged' | 'failed'
  readonly reason?: string
}

/** A skill candidate announced for a person's decision. */
export interface AnnouncedSkill {
  /** Directory name and skill name. */
  readonly name: string
  /** Routing description. */
  readonly description: string
  /** `general` or the robot id. */
  readonly origin: string
  /** Signatures it was derived from. */
  readonly fromSignatures: readonly string[]
}
