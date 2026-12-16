/** Browser controls for the provider's application decisions and native permission work. */
import type { Context } from '@tomato/cordis'
import type {} from '@tomato/config-editor'
import type {} from '@tomato/ptc-runtime'
import { resolvePersistentExecution } from '@tomato/ptc-runtime-node/configuration'
import { Remote, TypertRemoteService } from '@tomato/typert-protocol'
import { ApplicationAccess, type AccessOptions } from './application-access.ts'
import type { JsonValue } from '@tomato/util-values'
import { z } from 'zod'
import { ApplicationIcon } from './protocol.ts'
import { NativeClient, type NativeClientConfig, type NativeChannelFactory } from './native-client.ts'
import type { CuaApplicationId, CuaApplicationState, CuaLiveControlStatus, CuaSystemPermission, CuaSystemPermissionState } from './access-types.ts'
export { ApplicationAuthorizationResult } from './application-access.ts'
export type * from './access-types.ts'

/** Minimal Host service contract registered by `@tomato/cua-live` so `cuaAccess` can bridge browser launch controls. */
export interface CuaLiveControlBridge {
  getControlStatus(): CuaLiveControlStatus
  startFromRemote(sessionId?: string, instruction?: string): Promise<CuaLiveControlStatus>
  stopFromRemote(reason?: string): Promise<CuaLiveControlStatus>
  toggleFromRemote(sessionId?: string): Promise<CuaLiveControlStatus>
}

declare module '@tomato/cordis' {
  interface Context {
    /** Optional CUA Live control bridge registered by `@tomato/cua-live`. */
    cuaLiveControl?: CuaLiveControlBridge
  }
}

interface ControlOptions extends AccessOptions {
  native: NativeClientConfig
  createChannel: NativeChannelFactory
  permissionParameters: (method: 'requestPermission' | 'openPermissionSettings', permission: CuaSystemPermission, locale: string) => Record<string, JsonValue>
}
type Control = (method: string, params: Record<string, JsonValue>) => Promise<JsonValue>
const permissionProcess = z.object({ path: z.string().optional(), name: z.string().optional() })
const macPermissionProcess = permissionProcess.extend({ pid: z.number().int().positive() })
const systemPermissions = z.discriminatedUnion('platform', [z.object({
  platform: z.literal('darwin'), accessibility: z.boolean(), screenRecording: z.boolean(),
  microphone: z.boolean().optional(),
  helper: macPermissionProcess, parent: macPermissionProcess,
  launchApplication: z.object({ name: z.string().min(1), path: z.string().min(1), icon: ApplicationIcon.optional() }).optional(),
}), z.object({
  platform: z.literal('windows'), sessionLocked: z.boolean().nullable(), captureAvailable: z.boolean(),
  elevated: z.boolean(), helper: permissionProcess,
})])

declare module '@tomato/cordis' {
  interface Context {
    /** Native permission controls and executor-owned application consent. */
    cuaAccess: CuaAccess
  }
}

/** Browser controls for provider-owned native permission and application decisions. */
export class CuaAccess extends TypertRemoteService {
  /**
   * @param ctx Provider context.
   * @param policy Application decision owner.
   * @param control Serialized native permission dispatch.
   * @param permissionParameters Provider-owned native parameters for the selected action and Client language.
   */
  constructor(ctx: Context, private readonly policy: ApplicationAccess,
    private readonly control: Control, private readonly permissionParameters: ControlOptions['permissionParameters']) {
    super(ctx, 'cuaAccess')
  }

  /** Read PTC execution state separately from native permission checks.
   * @returns Whether the shared runtime retains memory and has an editable profile entry.
   */
  @Remote
  ptcConfiguration(): { persistent: boolean; writable: boolean } {
    const runtime = this.ctx.get('ptcRuntime')
    return {
      persistent: runtime?.retainsState === true,
      writable: this.ctx.get('configEditor')?.entries().some(entry => entry.options.id === 'ptc-runtime') ?? false,
    }
  }

  /** Persist in-memory PTC execution through the existing profile editor and Loader lifecycle.
   * @returns Completion after the shared runtime reload; already-persistent runtimes are left intact.
   */
  @Remote
  async enablePersistentPtc(): Promise<void> {
    if (this.ptcConfiguration().persistent) return
    const editor = this.ctx.get('configEditor')
    const entry = editor?.entries().find(entry => entry.options.id === 'ptc-runtime')
    if (editor === undefined || entry === undefined) throw new Error('PTC runtime has no editable profile entry')
    await editor.edit(entry, current => ({ ...current, ...resolvePersistentExecution(this.ctx.get('ptcRuntime')?.programFormat) }))
  }

  /**
   * Read fresh stored application decisions without issuing a native request.
   * @returns Saved grants, refused applications and durable-storage availability.
   */
  @Remote
  applications(): Promise<CuaApplicationState> { return this.policy.status() }

  /**
   * Inspect system privileges independently of application decisions and icons.
   * @returns Platform-tagged access observations and native process metadata.
   */
  @Remote
  async systemStatus(): Promise<CuaSystemPermissionState> {
    return systemPermissions.parse(await this.control('permissionStatus', {}))
  }

  /**
   * Load presentation icons separately from application decisions.
   * @returns Optional native PNG icons keyed by executable path; applications without paths are skipped.
   */
  @Remote
  async applicationIcons(): Promise<Record<string, string>> {
    const state = await this.policy.status()
    const paths = [...new Set([...state.allowedApps, ...state.blockedApps]
      .flatMap(app => app.executablePath === undefined ? [] : [app.executablePath]))]
    return paths.length === 0 ? {} : z.record(z.string(), ApplicationIcon).parse(await this.control('applicationIcons', { paths }))
  }

  /**
   * Request the selected system privilege through the native provider.
   * @param permission macOS privilege to request.
   * @param locale Current Client language for provider-owned permission UI.
   * @returns Current permission observations; requesting does not establish consent.
   */
  @Remote
  async requestPermission(permission: CuaSystemPermission, locale: string): Promise<CuaSystemPermissionState> {
    return systemPermissions.parse(await this.control('requestPermission',
      this.permissionParameters('requestPermission', permission, locale)))
  }

  /**
   * Open the macOS privacy pane selected by the user.
   * @param permission Corresponding system privilege.
   * @param locale Current Client language for provider-owned recovery instructions.
   * @returns Completion after macOS accepted the open request.
   */
  @Remote
  async openSettings(permission: CuaSystemPermission, locale: string): Promise<void> {
    z.object({ opened: z.literal(true) }).parse(await this.control('openPermissionSettings',
      this.permissionParameters('openPermissionSettings', permission, locale)))
  }

  /**
   * Remove saved and session access and join affected operations.
   * @param id Application identity displayed on the permission page.
   * @returns Completion after persistence and cancellation; dispatched input cannot be undone.
   */
  @Remote
  revoke(id: CuaApplicationId): Promise<void> { return this.policy.revoke(id) }

  /**
   * Clear this application's refusals across sessions so each session may ask for access again.
   * @param id Refused or revoked application displayed on the permission page.
   * @returns Completion after clearing refusals; no permission is granted and no action is replayed.
   */
  @Remote
  async retryApproval(id: CuaApplicationId): Promise<void> { await this.policy.retryApproval(id) }

  /**
   * Read the current CUA Live status; returns `supported: false` when `@tomato/cua-live` is unmounted.
   * @returns Browser-facing CUA Live control status snapshot.
   */
  @Remote
  liveStatus(): CuaLiveControlStatus {
    const live = this.ctx.get('cuaLiveControl')
    if (live === undefined) {
      return { supported: false, active: false, degraded: false, preempted: false, muted: false, cursorSpeed: 1 }
    }
    return live.getControlStatus()
  }

  /**
   * Start a CUA Live real-time desktop session bound to the named or most recent Session.
   * @param sessionId Optional target Session id.
   * @param instruction Optional initial natural-language instruction.
   * @returns Updated CUA Live status snapshot.
   */
  @Remote
  async liveStart(sessionId?: string, instruction?: string): Promise<CuaLiveControlStatus> {
    const live = this.ctx.get('cuaLiveControl')
    if (live === undefined) throw new Error('CUA Live is unavailable on this host')
    return live.startFromRemote(sessionId, instruction)
  }

  /**
   * Stop the active CUA Live real-time desktop session.
   * @param reason Optional stop reason recorded in `plugin:cua-live/run`.
   * @returns Updated CUA Live status snapshot.
   */
  @Remote
  async liveStop(reason?: string): Promise<CuaLiveControlStatus> {
    const live = this.ctx.get('cuaLiveControl')
    if (live === undefined) {
      return { supported: false, active: false, degraded: false, preempted: false, muted: false, cursorSpeed: 1 }
    }
    return live.stopFromRemote(reason)
  }

  /**
   * Toggle CUA Live on or off (used by Desktop Cmd+Shift+L global hotkey, menu bar, and composer button).
   * @param sessionId Optional target Session id when starting.
   * @returns Updated CUA Live status snapshot.
   */
  @Remote
  async liveToggle(sessionId?: string): Promise<CuaLiveControlStatus> {
    const live = this.ctx.get('cuaLiveControl')
    if (live === undefined) throw new Error('CUA Live is unavailable on this host')
    return live.toggleFromRemote(sessionId)
  }
}

/**
 * Install human-facing controls while keeping executor capabilities private to the provider.
 * @param ctx Provider context that owns decisions and operation lifetimes.
 * @param options Native transport and profile persistence.
 * @returns Consent selection, guarded dispatch, and task cleanup capabilities.
 */
export function installCuaAccess(ctx: Context, options: ControlOptions): Pick<ApplicationAccess, 'select' | 'run' | 'forget' | 'dispose'> {
  const policy = new ApplicationAccess(ctx, options)
  const lifetime = new AbortController()
  let client: NativeClient | undefined
  let tail: Promise<unknown> = Promise.resolve()
  const control: Control = (method, params) => {
    lifetime.signal.throwIfAborted()
    const perform = async () => {
      lifetime.signal.throwIfAborted()
      if (client?.disposed) {
        const previous = client
        try { await previous.dispose() } finally { client = undefined }
      }
      lifetime.signal.throwIfAborted()
      if (!client || client.disposed) client = new NativeClient(ctx, options.native, options.createChannel)
      return client.request(method, params, lifetime.signal)
    }
    const operation = tail.then(perform, perform)
    tail = operation
    return operation
  }
  const dispose = ctx.effect(() => async () => {
    lifetime.abort()
    await Promise.allSettled([policy.dispose(), tail])
    await client?.dispose()
  }, 'cua-access.dispose')
  new CuaAccess(ctx, policy, control, options.permissionParameters)
  return { select: policy.select.bind(policy), run: policy.run.bind(policy), forget: policy.forget.bind(policy), dispose }
}
