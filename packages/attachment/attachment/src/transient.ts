/**
 * Owner-scoped in-memory JPEG registry used by attachment stores that accept
 * request-local screenshots without writing them to durable storage.
 * @module @tomato/attachment/transient
 */
import { AttachmentId, ImageVariantId } from './brand.ts'
import type { ImageAttachmentRef, RequestImageAttachment } from './types.ts'

/** Validated opaque JPEG bytes registered for model requests without persistence. */
export interface TransientJpegInput {
  /** Encoded 8-bit sRGB JPEG bytes, without alpha. */
  data: Uint8Array
  /** Intrinsic encoded width in pixels. */
  width: number
  /** Intrinsic encoded height in pixels. */
  height: number
  /** Optional display label carried on the request reference. */
  name?: string
}

/** One registered transient image; releasing removes its bytes from memory immediately. */
export interface TransientImageHandle {
  readonly ref: ImageAttachmentRef
  /** Idempotent removal; later reads of this reference behave like an unknown attachment. */
  release(): void
}

/** Process-local transient image bytes owned by one attachment store instance. */
export class TransientImageRegistry {
  private sequence = 0
  private readonly images = new Map<string, { data: Uint8Array; width: number; height: number }>()

  /**
   * Register JPEG bytes as an in-memory image usable in one model request.
   * @param input - Encoded JPEG bytes and their encoded pixel dimensions.
   * @returns Handle whose reference is valid while registered; release after the request settles.
   */
  register(input: TransientJpegInput): TransientImageHandle {
    if (input.data.byteLength === 0) throw new Error('A transient JPEG requires encoded bytes')
    if (!Number.isSafeInteger(input.width) || !Number.isSafeInteger(input.height) || input.width <= 0 || input.height <= 0) {
      throw new Error('A transient JPEG requires positive integer pixel dimensions')
    }
    this.sequence += 1
    const id = `transient-jpeg-${this.sequence.toString(36)}-${Math.random().toString(36).slice(2, 10)}`
    const ref: ImageAttachmentRef = {
      attachmentId: AttachmentId(id),
      mediaType: 'image/jpeg',
      bytes: input.data.byteLength,
      width: input.width,
      height: input.height,
      ...input.name === undefined ? {} : { name: input.name },
    }
    this.images.set(id, { data: input.data, width: input.width, height: input.height })
    let released = false
    return {
      ref,
      release: () => {
        if (released) return
        released = true
        this.images.delete(id)
      },
    }
  }

  /**
   * Resolve a registered transient JPEG reference to provider-neutral request bytes.
   * @param ref - Image reference appearing in the request content.
   * @returns A prepared immutable request image, or `undefined` for durable or unknown references.
   */
  read(ref: ImageAttachmentRef): RequestImageAttachment | undefined {
    const entry = this.images.get(ref.attachmentId)
    if (entry === undefined || ref.mediaType !== 'image/jpeg') return undefined
    return {
      variantId: ImageVariantId(`transient:${ref.attachmentId}`),
      attachment: ref,
      data: entry.data,
      mediaType: 'image/jpeg',
      bytes: entry.data.byteLength,
      width: entry.width,
      height: entry.height,
      depth: 'uchar',
      space: 'srgb',
      hasAlpha: false,
    }
  }
}
