/** Client-safe Computer Use permission observations and saved application decisions. */
import type { CuaApplicationGrant } from './application-types.ts'
export type { CuaApplicationGrant, CuaApplicationId } from './application-types.ts'

/** macOS privileges used by the native provider. */
export type CuaSystemPermission = 'accessibility' | 'screenRecording' | 'microphone'
/** Observed macOS process; the helper and its parent may differ from the TCC owner. */
export interface CuaPermissionProcess {
  pid: number
  path?: string | undefined
  name?: string | undefined
}
/** Native access observations tagged with the provider's CUA platform; distinct from Node process.platform values. */
export type CuaSystemPermissionState = {
  platform: 'darwin'
  accessibility: boolean
  screenRecording: boolean
  /** Optional microphone grant for CUA Live voice interaction; omitted by older helper builds. */
  microphone?: boolean | undefined
  helper: CuaPermissionProcess
  parent: CuaPermissionProcess
  /** Application macOS reports as responsible for the helper, captured at startup; absent when it cannot be identified. */
  launchApplication?: { name: string; path: string; icon?: string | undefined } | undefined
} | {
  platform: 'windows'
  sessionLocked: boolean | null
  captureAvailable: boolean
  elevated: boolean
  helper: Omit<CuaPermissionProcess, 'pid'>
}
/** Saved grants and refused applications, independent of native permission checks and icons. */
export interface CuaApplicationState {
  allowedApps: readonly CuaApplicationGrant[]
  /** Refusals from any session, excluding saved grants; other sessions may still hold session access. */
  blockedApps: readonly CuaApplicationGrant[]
  persistentAvailable: boolean
}

/** Browser-facing status snapshot of CUA Live real-time desktop control. */
export interface CuaLiveControlStatus {
  readonly supported: boolean
  readonly active: boolean
  readonly degraded: boolean
  readonly preempted: boolean
  readonly muted: boolean
  readonly cursorSpeed: number
  readonly routeLabel?: string | undefined
  readonly sessionId?: string | undefined
}
