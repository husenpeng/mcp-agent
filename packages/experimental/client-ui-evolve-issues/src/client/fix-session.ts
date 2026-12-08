/** Start the fix Session of one issue through the Workspace and Session services. */
import type { WorkspaceId } from '@tomato/api-workspace-controller/client'
import type { SessionId } from '@tomato/session/types'
import type { IssueActionCode, IssueFixResult } from '../types.ts'

/** What the Fix button reports back to the panel. */
export type FixIssueOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: IssueActionCode | 'launch-failed' }

/** Services the launch reads; the apply closure passes its ctx-bound members. */
export interface FixLaunchServices {
  /** Registered Workspace id of one directory, or undefined while it is not registered. */
  readonly workspaceIdOf: (path: string) => WorkspaceId | undefined
  /** Resolve the blank Session of a registered Workspace, creating one when none is reusable. */
  readonly connectWorkspace: (workspaceId: WorkspaceId) => Promise<SessionId>
  /** Show a Session as the main view. */
  readonly openSession: (sessionId: SessionId) => void
  /** Queue one text prompt in a Session; false when the Session is not addressable or the Host refused. */
  readonly prompt: (sessionId: SessionId, text: string) => Promise<boolean>
  /** Report a failure that kept the prompt from being queued. */
  readonly warn: (message: string) => void
}

/** The Host's fix answer: the first prompt and the workspace the row belongs to. */
export type FixLaunchInput = Extract<IssueFixResult, { readonly ok: true }>

/** A refused or failed launch, as the panel reads it. */
const LAUNCH_FAILED: FixIssueOutcome = { ok: false, code: 'launch-failed' }

/**
 * Queue the fix prompt in the issue's own Workspace when that Workspace is
 * registered, otherwise in the current Session behind a note naming the
 * directory. Every failure is reported through `warn` and answered as
 * `launch-failed`, so the panel never sees a rejection.
 * @param services - Workspace and Session operations.
 * @param fix - the Host's fix answer.
 * @param currentSessionId - Session viewing the panel, the fallback target.
 * @param fallbackPrefix - localized note that precedes the prompt in the fallback.
 * @returns whether a Session accepted the prompt.
 */
export async function launchFix(
  services: FixLaunchServices,
  fix: FixLaunchInput,
  currentSessionId: SessionId,
  fallbackPrefix: string,
): Promise<FixIssueOutcome> {
  try {
    const workspaceId = services.workspaceIdOf(fix.workspacePath)
    if (workspaceId === undefined) {
      return await queue(services, currentSessionId, `${fallbackPrefix}\n${fix.prompt}`)
    }
    const sessionId = await services.connectWorkspace(workspaceId)
    services.openSession(sessionId)
    return await queue(services, sessionId, fix.prompt)
  } catch (error: unknown) {
    services.warn(`evolve issues: fix Session launch failed: ${error instanceof Error ? error.message : String(error)}`)
    return LAUNCH_FAILED
  }
}

/**
 * Queue one prompt and report a refusal.
 * @param services - Session operations.
 * @param sessionId - target Session.
 * @param text - prompt text.
 * @returns whether the Session accepted the prompt.
 */
async function queue(services: FixLaunchServices, sessionId: SessionId, text: string): Promise<FixIssueOutcome> {
  if (!await services.prompt(sessionId, text)) {
    services.warn('evolve issues: the fix prompt was refused')
    return LAUNCH_FAILED
  }
  return { ok: true }
}
