/**
 * Deterministic Stage-1 screening shared by the CUA HTTP driver and CUA Live.
 * The rules need no network and only flag irreversible or high-risk actions for
 * confirmation; safe actions remain allowed synchronously.
 * @module @tomato/cua/driver/safety
 */

/** Control or field labels that indicate sending, deleting, paying, or granting access. */
export const DRIVER_SENSITIVE_LABELS = new RegExp(
  '\\b(send|submit|delete|remove|trash|erase|pay|purchase|checkout|transfer|'
  + 'confirm payment|merge|publish|deploy|approve|grant|allow all)\\b|'
  + '发送|提交|删除|永久删除|清空|付款|支付|转账|确认下单|合并|发布|授权',
  'iu',
)

/** Application names whose ordinary input can change sensitive state. */
export const DRIVER_HIGH_RISK_APPS = /\b(terminal|iterm|warp|keychain|passwords|1password|bitwarden|stripe|bank|wallet)\b|钥匙串|密码|钱包/iu

/** Normalized action categories recognized by the Stage-1 rules. */
export type DriverSafetyActionKind =
  | 'click'
  | 'drag'
  | 'scroll'
  | 'move'
  | 'pressKey'
  | 'typeText'
  | 'paste'
  | 'focusApp'
  | 'other'

/** Action facts and optional inspected target metadata for Stage-1 screening. */
export interface DriverSafetyInput {
  readonly action: DriverSafetyActionKind
  /** Model-declared irreversibility flag, when the transport exposes one. */
  readonly irreversible?: boolean
  /** Pressed key name for `pressKey`. */
  readonly key?: string
  /** Modifier names for `pressKey`. */
  readonly modifiers?: readonly string[]
  /** Literal text typed or pasted by the action. */
  readonly text?: string
  /** Whether single-point inspection found a target element. */
  readonly inspected?: boolean
  /** Application display name of the inspected target or selected application. */
  readonly appName?: string
  /** Target element title, description, help, and value strings. */
  readonly targetLabels?: readonly (string | undefined)[]
  /** Precomputed human-readable target summary for messages. */
  readonly targetSummary?: string
}

/** Stage-1 risk decision. */
export interface DriverSafetyResult {
  readonly risk: 'low' | 'medium' | 'high'
  readonly decision: 'allow' | 'require_confirm'
  readonly reason: string
}

/**
 * Screen one action with deterministic local rules, before any network call.
 * @param input - Action identity, key/text details, and inspected target metadata.
 * @returns Low-risk allow or a confirmation requirement with a readable reason.
 */
export function screenDriverAction(input: DriverSafetyInput): DriverSafetyResult {
  if (input.irreversible === true) {
    return { risk: 'high', decision: 'require_confirm', reason: 'Model marked this action as irreversible' }
  }

  if (input.action === 'pressKey') {
    const key = typeof input.key === 'string' ? input.key.toLowerCase() : ''
    const modifiers = (input.modifiers ?? []).map(modifier => modifier.toLowerCase())
    const hasCommand = modifiers.includes('command') || modifiers.includes('cmd')
    if (hasCommand && (key === 'backspace' || key === 'delete')) {
      return { risk: 'high', decision: 'require_confirm', reason: 'Destructive delete shortcut (Cmd+Backspace/Delete)' }
    }
    if (hasCommand && (key === 'return' || key === 'enter')) {
      return { risk: 'medium', decision: 'require_confirm', reason: 'Message/form submission shortcut (Cmd+Return)' }
    }
  }

  if ((input.action === 'typeText' || input.action === 'paste') && typeof input.text === 'string' && /[\r\n]/u.test(input.text)) {
    return {
      risk: 'high',
      decision: 'require_confirm',
      reason: 'Typed text contains a line break (presses Return mid-text)',
    }
  }

  if (input.inspected === true) {
    const labelText = (input.targetLabels ?? [])
      .filter((value): value is string => typeof value === 'string' && value.trim() !== '')
      .join(' ')
    if (DRIVER_SENSITIVE_LABELS.test(labelText)) {
      return {
        risk: 'high',
        decision: 'require_confirm',
        reason: `Target control matches sensitive action label (${input.targetSummary ?? labelText.slice(0, 60)})`,
      }
    }
    if (input.appName !== undefined && DRIVER_HIGH_RISK_APPS.test(input.appName)) {
      if (input.action === 'click' || input.action === 'pressKey' || input.action === 'paste' || input.action === 'typeText') {
        return {
          risk: 'medium',
          decision: 'require_confirm',
          reason: `Action targets high-sensitivity application (${input.appName})`,
        }
      }
    }
  }

  return { risk: 'low', decision: 'allow', reason: 'Passed local Stage 1 screening' }
}
