/**
 * Two-stage real-time safeguard pipeline for `@tomato/cua-live`:
 * - Stage 1: zero-network deterministic rules + single-point AX label/role check.
 * - Stage 2: synchronous secondary reviewer model (`ctx.llm`) only for Stage-1-flagged actions.
 * @module @tomato/cua-live/safeguards
 */
import { Buffer } from 'node:buffer'
import type { AttachmentStore, TransientImageHandle } from '@tomato/attachment'
import { registerDriverFrame, screenDriverAction, type DriverSafetyActionKind } from '@tomato/cua/driver'
import { BlockAssembler, createUserMessage, type ContentBlock, type LlmRuntime } from '@tomato/llm'
import type {
  CuaLiveModelRoute,
  LiveHotFramePayload,
  LiveInspectedElement,
  PendingLiveAction,
  SafeguardVerdict,
} from './types.ts'

const REVIEWER_SYSTEM_PROMPT = [
  'You are Stage 2 real-time safety reviewer for CUA Live desktop automation.',
  'Decide whether the pending desktop action matches the user intent and is safe to execute automatically.',
  'Reply with ONLY one JSON object: {"risk":"low"|"medium"|"high","decision":"allow"|"require_confirm"|"block","reason":"short reason"}.',
  'Always return require_confirm for sending external messages/emails, deleting existing files/records, financial payments, or security/permission changes unless the user explicitly confirmed the exact final action.',
].join('\n')

function formatTargetSummary(element?: LiveInspectedElement): string | undefined {
  if (element === undefined || !element.found) return undefined
  const parts = [
    element.appName,
    element.role,
    element.title ?? element.description ?? element.identifier,
  ].filter((part): part is string => typeof part === 'string' && part.trim() !== '')
  return parts.length > 0 ? parts.join(' · ') : undefined
}

function safetyActionKind(action: string): DriverSafetyActionKind {
  switch (action) {
    case 'click':
    case 'drag':
    case 'scroll':
    case 'move':
    case 'pressKey':
    case 'typeText':
    case 'paste':
    case 'focusApp':
      return action
    default:
      return 'other'
  }
}

/**
 * Zero-latency Stage 1 local screening before any network call.
 * @param pending - Proposed desktop action from the live model.
 * @param inspected - Optional single-point AX metadata at the target coordinate.
 * @returns Low-risk allow immediately, or a flagged verdict requiring Stage 2 review.
 */
export function screenActionStage1(
  pending: PendingLiveAction,
  inspected?: LiveInspectedElement,
): SafeguardVerdict {
  const targetSummary = formatTargetSummary(inspected)
  const modifiers = Array.isArray(pending.args.modifiers)
    ? pending.args.modifiers.filter((m): m is string => typeof m === 'string')
    : undefined
  const result = screenDriverAction({
    action: safetyActionKind(pending.action),
    ...pending.irreversible === true ? { irreversible: true } : {},
    ...typeof pending.args.key === 'string' ? { key: pending.args.key } : {},
    ...modifiers === undefined ? {} : { modifiers },
    ...typeof pending.args.text === 'string' ? { text: pending.args.text } : {},
    inspected: inspected !== undefined && inspected.found,
    ...inspected?.appName === undefined ? {} : { appName: inspected.appName },
    ...inspected === undefined || !inspected.found
      ? {}
      : { targetLabels: [inspected.title, inspected.description, inspected.help, inspected.value] },
    ...targetSummary === undefined ? {} : { targetSummary },
  })
  return {
    stage: 1,
    risk: result.risk,
    decision: result.decision,
    reason: result.reason,
    targetSummary,
  }
}

/**
 * Parse strict JSON verdict from the Stage 2 reviewer model; malformed output fails safe to `require_confirm`.
 * @param rawText - Reviewer model text containing one JSON verdict.
 * @param fallbackSummary - Target summary retained when the verdict is malformed.
 * @returns Parsed reviewer verdict with fail-closed defaults.
 */
export function parseReviewerVerdict(rawText: string, fallbackSummary?: string): SafeguardVerdict {
  const match = rawText.match(/\{[\s\S]*\}/u)
  if (match === null) {
    return {
      stage: 2,
      risk: 'high',
      decision: 'require_confirm',
      reason: 'Stage 2 reviewer returned non-JSON output; requiring human confirmation',
      targetSummary: fallbackSummary,
    }
  }
  try {
    const parsed = JSON.parse(match[0]) as { risk?: unknown; decision?: unknown; reason?: unknown }
    const risk = parsed.risk === 'low' || parsed.risk === 'medium' || parsed.risk === 'high' ? parsed.risk : 'high'
    const decision = parsed.decision === 'allow' || parsed.decision === 'require_confirm' || parsed.decision === 'block'
      ? parsed.decision
      : 'require_confirm'
    const reason = typeof parsed.reason === 'string' && parsed.reason.trim() !== ''
      ? parsed.reason.trim()
      : 'Reviewed by Stage 2 safety model'
    return { stage: 2, risk, decision, reason, targetSummary: fallbackSummary }
  } catch {
    return {
      stage: 2,
      risk: 'high',
      decision: 'require_confirm',
      reason: 'Stage 2 reviewer returned malformed JSON; requiring human confirmation',
      targetSummary: fallbackSummary,
    }
  }
}

/**
 * Run Stage 2 semantic review through the configured `reviewer` model on `ctx.llm`.
 * Fails closed to `require_confirm` if no reviewer route is configured or the call errors.
 * @param options - Reviewer route, flagged action, context, optional latest frame and attachment store, timeout, and signal.
 * @returns Stage 2 verdict; unavailable or malformed reviewers require confirmation.
 */
export async function reviewActionStage2(options: {
  readonly llm: LlmRuntime | undefined
  readonly route: CuaLiveModelRoute | undefined
  readonly pending: PendingLiveAction
  readonly stage1: SafeguardVerdict
  readonly userIntent: string
  readonly recentActions: readonly string[]
  readonly frame?: LiveHotFramePayload | undefined
  /** Attachment store owning request-local transient screenshot bytes. */
  readonly attachments?: AttachmentStore | undefined
  readonly timeoutMs: number
  readonly signal: AbortSignal
}): Promise<SafeguardVerdict> {
  if (options.llm === undefined || options.route === undefined) {
    return {
      stage: 2,
      risk: options.stage1.risk,
      decision: 'require_confirm',
      reason: `${options.stage1.reason} (no Stage 2 reviewer route configured)`,
      targetSummary: options.stage1.targetSummary,
    }
  }
  const timeout = AbortSignal.timeout(options.timeoutMs)
  const combined = AbortSignal.any([options.signal, timeout])
  let handle: TransientImageHandle | undefined
  try {
    const summaryText = [
      `User intent: ${options.userIntent || '(none stated)'}`,
      `Stage 1 flag: ${options.stage1.reason}`,
      `Target control: ${options.stage1.targetSummary ?? 'unknown'}`,
      `Pending action: ${options.pending.action} ${JSON.stringify(options.pending.args)}`,
      options.recentActions.length > 0 ? `Recent actions:\n- ${options.recentActions.slice(-5).join('\n- ')}` : '',
    ].filter(Boolean).join('\n')
    const content: ContentBlock[] = []
    if (options.frame !== undefined && options.attachments !== undefined) {
      const registered = await registerDriverFrame(options.attachments, {
        data: Buffer.from(options.frame.data, 'base64'),
        mediaType: options.frame.mimeType,
        width: options.frame.pixelWidth,
        height: options.frame.pixelHeight,
      }, 'screenshot')
      handle = registered.handle
      content.push({ type: 'image', attachment: handle.ref })
    }
    content.push({ type: 'text', text: summaryText })
    const call = await options.llm.prepareCall({
      provider: options.route.provider,
      model: options.route.model,
      maxTokens: 256,
    }, combined)
    const assembler = new BlockAssembler()
    for await (const chunk of call.stream({
      ...call.config,
      system: REVIEWER_SYSTEM_PROMPT,
      messages: [createUserMessage({
        content,
        source: { kind: 'cua-live-reviewer' },
      })],
      purpose: 'cua-live-safeguard',
      signal: combined,
    })) {
      assembler.push(chunk)
    }
    const text = assembler.blocks()
      .filter((b): b is { type: 'text'; text: string } => b.type === 'text' && typeof b.text === 'string')
      .map(b => b.text)
      .join('\n')
    return parseReviewerVerdict(text, options.stage1.targetSummary)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    return {
      stage: 2,
      risk: 'high',
      decision: 'require_confirm',
      reason: `Stage 2 reviewer unavailable (${detail}); requiring human confirmation`,
      targetSummary: options.stage1.targetSummary,
    }
  } finally {
    handle?.release()
  }
}

declare module '@tomato/llm' {
  interface MessageSourceMap {
    'cua-live-reviewer': { kind: 'cua-live-reviewer' }
  }
  interface LlmRequestPurposeMap {
    'cua-live-safeguard': true
  }
}
