/**
 * Dual-trigger primary -> fallback model selector and single-step vision coordinate grounding helper.
 * @module @tomato/cua-live/fallback
 */
import { Buffer } from 'node:buffer'
import type { AttachmentStore, TransientImageHandle } from '@tomato/attachment'
import { registerDriverFrame } from '@tomato/cua/driver'
import { BlockAssembler, createUserMessage, type ContentBlock, type LlmRuntime } from '@tomato/llm'
import type RealtimeLlmService from '@tomato/realtime-llm'
import type { CuaLiveModelRoute, CuaLiveRouteMode, LiveHotFramePayload } from './types.ts'

/** Grounding result returned by a secondary strong vision model after repeated missed targets. */
export interface GroundingResult {
  readonly found: boolean
  readonly x?: number | undefined
  readonly y?: number | undefined
  readonly normalized: boolean
  readonly confidence: number
  readonly note: string
  readonly route: CuaLiveModelRoute
}

const GROUNDING_SYSTEM_PROMPT = [
  'You are a precision UI coordinate grounder for macOS desktop automation.',
  'Given the latest screen frame description/target and the primary agent miss history, return ONLY one JSON object:',
  '{"found":true|false,"x":0.0..1.0,"y":0.0..1.0,"confidence":0.0..1.0,"note":"short explanation"}',
  'Coordinates x and y MUST be normalized in [0, 1] relative to the full display width and height.',
].join('\n')

/** Tracks route failure cooldowns and selects the next healthy route across `primary` and `fallback[]`. */
export class LiveRouteSelector {
  private readonly cooldownUntil = new Map<string, number>()

  constructor(private readonly cooldownMs: number = 60_000) {}

  private key(route: CuaLiveModelRoute): string {
    return `${route.provider}::${route.model}`
  }

  /**
   * Record one route failure and start its cooldown.
   * @param route - Failed route identity.
   * @param nowMs - Current wall-clock time in milliseconds.
   */
  markFailed(route: CuaLiveModelRoute, nowMs: number = Date.now()): void {
    this.cooldownUntil.set(this.key(route), nowMs + this.cooldownMs)
  }

  /**
   * Report whether a route is still inside its failure cooldown.
   * @param route - Route identity to test.
   * @param nowMs - Current wall-clock time in milliseconds.
   * @returns True while the route remains cooling down.
   */
  isCoolingDown(route: CuaLiveModelRoute, nowMs: number = Date.now()): boolean {
    const until = this.cooldownUntil.get(this.key(route))
    if (until === undefined) return false
    if (nowMs >= until) {
      this.cooldownUntil.delete(this.key(route))
      return false
    }
    return true
  }

  /**
   * Clear a route's recorded cooldown after a successful connection.
   * @param route - Route identity to re-enable.
   */
  clearCooldown(route: CuaLiveModelRoute): void {
    this.cooldownUntil.delete(this.key(route))
  }

  /**
   * Resolve the ordered candidate list with their transport mode (`primary-realtime`, `fallback-realtime`, `fallback-vision-http`).
   * @param primary - Preferred route when configured and healthy.
   * @param fallbacks - Ordered backup routes.
   * @param realtimeLlm - Realtime provider registry deciding each route's transport.
   * @param nowMs - Current wall-clock time in milliseconds.
   * @returns Healthy candidates in attempted connection order.
   */
  resolveCandidates(
    primary: CuaLiveModelRoute | undefined,
    fallbacks: readonly CuaLiveModelRoute[],
    realtimeLlm: RealtimeLlmService | undefined,
    nowMs: number = Date.now(),
  ): Array<{ route: CuaLiveModelRoute; mode: CuaLiveRouteMode }> {
    const isRealtime = (route: CuaLiveModelRoute): boolean =>
      realtimeLlm?.getProvider(route.provider) !== undefined
    const ordered: Array<{ route: CuaLiveModelRoute; mode: CuaLiveRouteMode }> = []
    if (primary !== undefined && !this.isCoolingDown(primary, nowMs)) {
      ordered.push({
        route: primary,
        mode: isRealtime(primary) ? 'primary-realtime' : 'fallback-vision-http',
      })
    }
    for (const backup of fallbacks) {
      if (this.isCoolingDown(backup, nowMs)) continue
      if (ordered.some(item => item.route.provider === backup.provider && item.route.model === backup.model)) continue
      ordered.push({
        route: backup,
        mode: isRealtime(backup) ? 'fallback-realtime' : 'fallback-vision-http',
      })
    }
    return ordered
  }
}

/**
 * Capability fallback (Trigger B): invoke a strong vision HTTP model in `fallback[]` for single-step coordinate grounding
 * when the primary realtime model produces consecutive no-op actions without screen change.
 * @param options - Model router, candidate routes, target description, latest frame, limits, and cancellation.
 * @returns Grounding coordinates from the first answering route, or undefined when none answers.
 */
export async function groundTargetWithFallback(options: {
  readonly llm: LlmRuntime | undefined
  readonly fallbacks: readonly CuaLiveModelRoute[]
  readonly targetDescription: string
  readonly frame: LiveHotFramePayload
  /** Attachment store owning request-local transient screenshot bytes. */
  readonly attachments?: AttachmentStore | undefined
  readonly timeoutMs: number
  readonly signal: AbortSignal
}): Promise<GroundingResult | undefined> {
  if (options.llm === undefined || options.fallbacks.length === 0) return undefined
  const timeout = AbortSignal.timeout(options.timeoutMs)
  const combined = AbortSignal.any([options.signal, timeout])

  for (const route of options.fallbacks) {
    let handle: TransientImageHandle | undefined
    try {
      const prompt = [
        `Locate UI target on display (${options.frame.pixelWidth}x${options.frame.pixelHeight}, digest ${options.frame.digest}):`,
        `Target description: ${options.targetDescription}`,
        `Frame metadata: displayId=${options.frame.displayId}, bounds=${JSON.stringify(options.frame.bounds)}`,
      ].join('\n')
      const content: ContentBlock[] = []
      if (options.attachments !== undefined) {
        const registered = await registerDriverFrame(options.attachments, {
          data: Buffer.from(options.frame.data, 'base64'),
          mediaType: options.frame.mimeType,
          width: options.frame.pixelWidth,
          height: options.frame.pixelHeight,
        }, 'screenshot')
        handle = registered.handle
        content.push({ type: 'image', attachment: handle.ref })
      }
      content.push({ type: 'text', text: prompt })
      const call = await options.llm.prepareCall({
        provider: route.provider,
        model: route.model,
        maxTokens: 256,
      }, combined)
      const assembler = new BlockAssembler()
      for await (const chunk of call.stream({
        ...call.config,
        system: GROUNDING_SYSTEM_PROMPT,
        messages: [createUserMessage({
          content,
          source: { kind: 'cua-live-grounding' },
        })],
        purpose: 'cua-live-grounding',
        signal: combined,
      })) {
        assembler.push(chunk)
      }
      const text = assembler.blocks()
        .filter((b): b is { type: 'text'; text: string } => b.type === 'text' && typeof b.text === 'string')
        .map(b => b.text)
        .join('\n')
      const match = text.match(/\{[\s\S]*\}/u)
      if (match === null) continue
      const parsed = JSON.parse(match[0]) as { found?: unknown; x?: unknown; y?: unknown; confidence?: unknown; note?: unknown }
      if (parsed.found === true && typeof parsed.x === 'number' && typeof parsed.y === 'number'
        && parsed.x >= 0 && parsed.x <= 1 && parsed.y >= 0 && parsed.y <= 1) {
        return {
          found: true,
          x: parsed.x,
          y: parsed.y,
          normalized: true,
          confidence: typeof parsed.confidence === 'number' ? parsed.confidence : 0.8,
          note: typeof parsed.note === 'string' ? parsed.note : 'Grounded by fallback vision model',
          route,
        }
      }
      return {
        found: false,
        normalized: true,
        confidence: typeof parsed.confidence === 'number' ? parsed.confidence : 0,
        note: typeof parsed.note === 'string' ? parsed.note : 'Target not found by fallback model',
        route,
      }
    } catch {
      continue
    } finally {
      handle?.release()
    }
  }
  return undefined
}

declare module '@tomato/llm' {
  interface MessageSourceMap {
    'cua-live-grounding': { kind: 'cua-live-grounding' }
  }
  interface LlmRequestPurposeMap {
    'cua-live-grounding': true
  }
}
