/** Shared types for the deterministic evolution signals. @module */

/** One finished tool call as the detector sees it. */
export interface DetectorCall {
  /** Tool that ran. */
  readonly tool: string
  /** Stable identity of what the call aimed at, when the tool names one. */
  readonly target: string
  /** Whether the call failed. */
  readonly failed: boolean
  /** Failure signature id (`code:<CODE>` or `text:<normalized>`), present exactly when the call failed. */
  readonly signature: string
  /** Model-facing failure message, present exactly when the call failed. */
  readonly message: string
}

/** One signature that failed repeatedly inside a Session and never succeeded on its target. */
export interface UnresolvedFailure {
  /** Signature id shared by every failure in the group. */
  readonly signature: string
  /** Tool every failure in the group ran. */
  readonly tool: string
  /** Distinct targets the failures hit. */
  readonly targets: readonly string[]
  /** How many times the signature failed. */
  readonly count: number
  /** The newest failure message. */
  readonly lastMessage: string
}

/** Per-turn outcome of one skill that was loaded during that turn. */
export interface SkillTurnOutcome {
  /** Skill name as the `skill` tool received it. */
  readonly skill: string
  /** Session whose turn loaded the skill. */
  readonly sessionId: string
  /** Turn number inside that Session. */
  readonly turn: number
  /** Tool calls the turn made after the skill loaded. */
  readonly toolCalls: number
  /** Failed tool calls among them. */
  readonly failures: number
  /** Whether the turn ended by cancellation rather than completion. */
  readonly aborted: boolean
}

/** A skill load the detector recorded for the current turn. */
export interface SkillLoad {
  /** Skill name as the `skill` tool received it. */
  readonly skill: string
  /** Session whose turn loaded it. */
  readonly sessionId: string
  /** Turn number at load time. */
  readonly turn: number
  /** Zero-based position the load occupied among the turn's tool calls; calls after it count toward this skill. */
  readonly index: number
}

/** Result of one unresolved-failure scan over a Session's calls. */
export interface UnresolvedScan {
  /** Signatures at or above the threshold, newest failure first. */
  readonly unresolved: readonly UnresolvedFailure[]
  /** Whether the scan dropped groups to stay within the per-Session cap. */
  readonly capped: boolean
}
