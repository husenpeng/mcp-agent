/** Shared Host and client types of the Tomato Rbot page. */

import type {
  Robot, RobotCapabilityCatalog, RobotHireRequest, RobotSpec, RobotSpecRef, RobotSpecRevision,
  RobotTemplate, RobotTemplateText, RobotConversationOpened, RobotConversationPrepared,
} from '@tomato/api-robot-controller/client'
import type { DirectoryListing } from '@tomato/api-remotes/client'
import type { SessionReference } from '@tomato/api-session-controller/client'
import type { RemoteResult } from '@tomato/typert-protocol'
import type { SessionId } from '@tomato/session/types'
import type { RobotRunsSource } from '@tomato/api-robot-controller/client'
import type { RobotPageInstance } from './store.ts'
import type { RobotModelCatalog } from './model-catalog.ts'

/** Identity one robot contributes to its conversation surface. */
export interface RobotIdentity {
  /** Display name shown beside the conversation. */
  readonly name: string
  /** Skill ids selecting the avatar artwork. */
  readonly skills: readonly string[]
}

/** One row of the robot's conversation rail. */
export interface RobotConversationRow {
  /** Session that holds the conversation. */
  readonly sessionId: SessionId
  /** Session title; absent while the Session is blank. */
  readonly title: string | undefined
  /** Epoch milliseconds of the latest Session activity. */
  readonly updatedAt: number
  /** Whether an Agent of the Session is running. */
  readonly running: boolean
  /** Whether the Session has not started its first turn. */
  readonly blank: boolean
  /** A legacy run Session without the robot preset; its composer is read-only. */
  readonly legacy: boolean
}

/** Registry and control actions the page drives. */
export interface RobotPageActions {
  readonly publish: (request: { spec: RobotSpec; previous?: RobotSpecRef }) => Promise<RemoteResult<RobotSpecRevision>>
  readonly instantiate: (request: { ref: RobotSpecRef }) => Promise<RemoteResult<Robot>>
  readonly rebind: (request: { robotId: Robot['id']; ref: RobotSpecRef }) => Promise<RemoteResult<Robot>>
  /** Verify the declared dependencies of the robot's bound revision. */
  readonly install: (request: { robotId: Robot['id'] }) => Promise<RemoteResult<Robot>>
  /** Delete the robot instance, keeping its specifications and conversations. */
  readonly remove: (request: { robotId: Robot['id'] }) => Promise<RemoteResult<void>>
  /** Publish and instantiate a user-owned copy of one template. */
  readonly hire: (request: RobotHireRequest) => Promise<RemoteResult<Robot>>
  /**
   * Resolve and register the hidden composition a robot's conversations run,
   * so a cold conversation's next message already has its preset mounted.
   * @param request - robot to prepare.
   * @returns the hidden preset id, or the business/transport failure.
   */
  readonly prepareConversation: (request: { robotId: Robot['id'] }) => Promise<RemoteResult<RobotConversationPrepared>>
  /**
   * Open one new conversation Session bound to the robot's hidden preset.
   * @param request - robot whose conversation to open.
   * @returns the created Session, or the business/transport failure.
   */
  readonly openConversation: (request: { robotId: Robot['id'] }) => Promise<RemoteResult<RobotConversationOpened>>
  /**
   * Retain one conversation Session for the Conversation bound around the
   * child slot, re-reading the Host catalog once when the Client holds no row.
   * @param sessionId - Session the rail row names.
   * @returns the owned reference, or undefined while the Session stays unresolvable.
   */
  readonly retainSession: (sessionId: SessionId) => Promise<SessionReference | undefined>
  /**
   * Raise or clear one Session's composer block through the Conversation owner.
   * @param sessionId - Session whose composer is affected.
   * @param reason - localized placeholder, or undefined to clear the block.
   */
  readonly setComposerBlock: (sessionId: SessionId, reason: string | undefined) => void
}

/** One selectable reference option (permission preset). */
export interface RobotReferenceOption {
  readonly value: string
  readonly label: string
}

/** Host-provided option lists the specification editor offers as references. */
export interface RobotReferenceData {
  readonly presets: readonly RobotReferenceOption[]
  /** Local skills, tools, MCP servers, and Workspace directories. */
  readonly capabilities: RobotCapabilityCatalog
  /**
   * Model routes the deployment advertises, grouped by configured provider.
   * Omitted when the catalog could not be read, so the editor still opens with
   * the deployment default as its only choice.
   */
  readonly models?: RobotModelCatalog
  /**
   * Workspace directory the page is viewing. A new robot and a rootless
   * template hire start in it, and the editor fills an empty root list from it.
   */
  readonly defaultWorkspaceRoot?: string
}

/** Injected face of the robot page and sidebar registrations. */
export interface RobotInjected {
  readonly hooks: {
    /** Page selection snapshot source. */
    readonly robotPage: RobotPageInstance
    /** Registry snapshot source. */
    readonly registry: RobotRunsSource
  }
  readonly registryActions: RobotPageActions
  /** Open a new Session carrying the robot-creation skill and its interview prompt. */
  readonly createWithConversation: () => void
  /** Load option lists from the Host; failures degrade to empty lists. */
  readonly references: () => Promise<RobotReferenceData>
  /** Active locale id used to pick template copy and the hire's language. */
  readonly locale: () => string
  /** Template copy for the active locale. */
  readonly templateText: (template: RobotTemplate) => RobotTemplateText
  /** List one Host directory level for the editor's folder picker. */
  readonly listDirectory: (path?: string, signal?: AbortSignal) => Promise<DirectoryListing>
  /** Open the Host's own folder chooser for the editor's folder picker. */
  readonly pickDirectory: () => Promise<string | null>
}
