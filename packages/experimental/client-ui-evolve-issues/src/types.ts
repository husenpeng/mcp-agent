/** Issue worklist payloads shared by this package's Host and Client halves. */

/** Lifecycle states a listed row can carry; only these two are visible to a person. */
export type IssueViewState = 'open' | 'regression'

/** One visible issue row as the panel lists it. */
export interface IssueViewItem {
  /** Global identity shared across Sessions and workspaces. */
  readonly signature: string
  /** Lifecycle state after the newest occurrence. */
  readonly state: IssueViewState
  /** Tool that failed, or `''` for a turn-ending anomaly. */
  readonly tool: string
  /** Structured failure code, or `''`. */
  readonly code: string
  /** Bounded normalized first line that separates causes inside one code. */
  readonly detail: string
  /** Occurrences inside the current window. */
  readonly count: number
  /** Sessions that hit the signature inside the current window. */
  readonly sessions: number
  /** Newest workspace directory that hit the signature, or `''`. */
  readonly workspace: string
  /** Newest occurrence, in epoch milliseconds. */
  readonly lastSeen: number
  /** Detector-rendered one-line summary. */
  readonly line: string
  /** Short human title the curator wrote, when it has written one. */
  readonly title?: string | undefined
  /** Suspected cause the curator wrote, when it has written one. */
  readonly suspectedCause?: string | undefined
  /** Suggested fix direction the curator wrote, when it has written one. */
  readonly suggestedFix?: string | undefined
}

/** Issue list answer; `available` is false while the detector's storage domain is not open. */
export interface IssueListResult {
  /** Whether the detector's issue rows could be read. */
  readonly available: boolean
  /** Visible rows, newest occurrence first. */
  readonly issues: readonly IssueViewItem[]
}

/** Identity of the issue row an action changes. */
export interface IssueRequest {
  /** Global issue signature. */
  readonly signature: string
}

/** Why an action left the row unchanged. */
export type IssueActionCode = 'not-found' | 'not-visible'

/** `ignore` outcome: the row left the visible list, or stayed as it was. */
export type IssueIgnoreResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: IssueActionCode }

/** `fix` outcome: the first prompt of the fix Session and the workspace the row belongs to. */
export type IssueFixResult =
  | { readonly ok: true; readonly prompt: string; readonly workspacePath: string }
  | { readonly ok: false; readonly code: IssueActionCode }
