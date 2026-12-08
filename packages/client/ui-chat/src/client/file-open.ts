/** Where a file reference clicked in Chat goes: the right Sidebar beside its Session. */
import type { SessionId } from '@tomato/session/types'
import type { SidebarRightOpenResourceOptions } from '@tomato/client-ui-sidebar-right/client'
import type {} from '@tomato/client-ui-sidebar-right/client'
import type {} from '@tomato/client-ui-sidebar-documentpreview/client'
import { fileAddressFor, resolveWorkspacePath } from '@tomato/util-workspace-path'

/** The navigation and workspace facts one file gesture acts through. */
export interface FileOpenServices {
  /** The Session the right Sidebar draws; `undefined` while a global panel fills the main column and it draws none. */
  readonly onScreenSession: () => SessionId | undefined
  /** Select a Session as the Conversation the main column shows. */
  readonly revealSession: (sessionId: SessionId) => void
  /** Open on the on-screen Session's surface, for a Chat the column draws beside another Conversation. */
  readonly openResource: (address: string, options?: SidebarRightOpenResourceOptions) => void
  /** Hand an address to one Session's surface, settling it once that seat is drawn. */
  readonly openInSidebar: (sessionId: SessionId, address: string, options?: SidebarRightOpenResourceOptions) => void
}

/** The working directory the gesture resolves from. */
export interface FilePathContext {
  /** The Session's live working directory, ahead of its workspace root. */
  readonly workingDirectory?: string
  /** The workspace root the Session's file addresses are scoped to. */
  readonly cwd?: string
}

/**
 * Open one file reference from Chat in the right Sidebar beside the Session that produced it.
 *
 * A relative path resolves from the working directory at click time, which a
 * directory change can move away from the workspace root; a path inside the
 * workspace is addressed under this Session's scope, and an absolute one
 * elsewhere keeps its absolute spelling in the same Session's address.
 *
 * The Sidebar acts on the Session it draws. A Chat it draws beside another
 * Conversation — a subagent chat in a Sidebar tab — opens the file in that
 * column as it always has. A Chat it draws nowhere — the conversation the
 * robots page hosts in a global panel — reveals its own Session as the
 * Conversation first, rather than failing against a column with no surface.
 * @param services - the navigation and Sidebar facts the gesture acts through.
 * @param sessionId - the Session that produced the reference.
 * @param path - the reference path as written in the text.
 * @param context - the paths a relative reference resolves against.
 * @param line - the 1-based line the reference named, passed as navigation parameters rather than as part of the address.
 */
export function openChatFile(
  services: FileOpenServices,
  sessionId: SessionId,
  path: string,
  context: FilePathContext,
  line?: number,
): void {
  const address = fileAddressFor(sessionId, context.cwd, resolveWorkspacePath(context.workingDirectory, path))
  const params: SidebarRightOpenResourceOptions | undefined = line === undefined ? undefined : { params: { line } }
  if (services.onScreenSession() !== undefined) {
    if (params === undefined) services.openResource(address)
    else services.openResource(address, params)
    return
  }
  services.revealSession(sessionId)
  if (params === undefined) services.openInSidebar(sessionId, address)
  else services.openInSidebar(sessionId, address, params)
}
