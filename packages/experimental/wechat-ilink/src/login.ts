/**
 * QR login engine: starts one `get_bot_qrcode` handle, polls `get_qrcode_status`
 * until the bound account confirms or the handle expires, and reports each
 * transition through a caller-supplied listener. It performs no I/O of its own
 * beyond the client calls and stops on an abort signal or a terminal status.
 * @module @tomato/wechat-ilink/login
 */

import type { IlinkClient, QrLoginConfirmation, QrLoginStatus } from './protocol.ts'

/** One observable login step. */
export interface LoginProgress {
  readonly status: QrLoginStatus
  /** Scannable page URL while login is pending. */
  readonly qrcodeUrl: string
}

/** Values that start one login. */
export interface LoginOptions {
  readonly client: IlinkClient
  /** Registration lifetime; aborting stops polling between polls. */
  readonly signal: AbortSignal
  /** How many scan handles may be requested after one expires. */
  readonly maxRefreshes?: number
  /** Polls to run per scan handle; one poll may already block for the gateway window. */
  readonly pollsPerHandle?: number
  readonly onProgress?: (progress: LoginProgress) => void
}

/** Terminal outcome of one login attempt. */
export type LoginOutcome =
  | { readonly kind: 'confirmed'; readonly confirmation: QrLoginConfirmation }
  | { readonly kind: 'expired' }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'failed'; readonly error: Error }

const DEFAULT_MAX_REFRESHES = 3
const DEFAULT_POLLS_PER_HANDLE = 2

/**
 * Drive one QR login to a terminal outcome.
 * @param options - client, lifetime signal, refresh and poll bounds, and progress listener.
 * @returns the terminal outcome; never throws for a gateway failure.
 */
export async function runLogin(options: LoginOptions): Promise<LoginOutcome> {
  const maxRefreshes = options.maxRefreshes ?? DEFAULT_MAX_REFRESHES
  const pollsPerHandle = options.pollsPerHandle ?? DEFAULT_POLLS_PER_HANDLE
  try {
    for (let refreshes = 0; refreshes <= maxRefreshes; refreshes++) {
      const { qrcode, qrcodeUrl } = await options.client.startLogin()
      options.onProgress?.({ status: 'wait', qrcodeUrl })
      for (let poll = 0; poll < pollsPerHandle; poll++) {
        if (options.signal.aborted) return { kind: 'cancelled' }
        const outcome = await options.client.pollLogin(qrcode)
        if (outcome.confirmed !== undefined) {
          return { kind: 'confirmed', confirmation: outcome.confirmed }
        }
        options.onProgress?.({ status: outcome.status, qrcodeUrl })
        if (outcome.status === 'expired') break
      }
    }
    return { kind: 'expired' }
  } catch (error: unknown) {
    if (options.signal.aborted) return { kind: 'cancelled' }
    return { kind: 'failed', error: error instanceof Error ? error : new Error(String(error)) }
  }
}
