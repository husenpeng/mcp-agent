/**
 * Session-log record and client projection linking one robot run to the
 * Session that executed it. The record is an experimental plugin record, so
 * readers that do not know it retain and skip it without a Session format
 * change.
 * @module @tomato/experimental-robot/session
 */

import type {} from '@tomato/session/types'
import type {} from '@tomato/session-projection/types'
import type { RobotId, RunId } from './types.ts'

/** Identity facts a run Session records about the run that drives it. */
export interface RobotRunRecord {
  /** Robot that owns the run. */
  readonly robotId: RobotId
  /** Run the Session executes. */
  readonly runId: RunId
}

/**
 * Identity fact a robot conversation Session records about its robot. The
 * record is written once when the conversation Session is created, so clients
 * can list a robot's conversations without replaying each Session log.
 */
export interface RobotConversationRecord {
  /** Robot the conversation belongs to. */
  readonly robotId: RobotId
}

declare module '@tomato/session/types' {
  interface PluginRecordMap {
    /** Link from the run record to the Session whose log records its execution. */
    'plugin:robot/run': RobotRunRecord
    /** Link from a robot conversation to the Session that holds it. */
    'plugin:robot/conversation': RobotConversationRecord
  }
}

declare module '@tomato/session-projection/types' {
  interface SessionProjectionMap {
    /** Robot run owning the projected Session; null for an ordinary Session. */
    robotRun: RobotRunRecord | null
    /** Robot conversation owning the projected Session; null for a non-robot Session. */
    robotConversation: RobotConversationRecord | null
  }
}
