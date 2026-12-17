/** Request-local JPEGs resolve without touching durable attachment storage and disappear on release. */
import { Context } from '@tomato/cordis'
import { describe, expect, it } from 'vitest'
import AttachmentStore, {
  type ImageAttachmentLimits,
  type ImageAttachmentRef,
  type SaveImageAttachment,
  type StoredImageAttachment,
} from '../src/index.ts'

const LIMITS: ImageAttachmentLimits = {
  maxImageBytes: 1024,
  maxImagesPerMessage: 4,
  maxMessageImageBytes: 4096,
  maxImagePixels: 1_000_000,
  maxImageDimension: 2000,
  mediaTypes: ['image/jpeg', 'image/png'],
}

class MemoryTestStore extends AttachmentStore {
  readonly imageLimits = LIMITS
  async validateImage(): Promise<void> {}
  async saveImage(_input: SaveImageAttachment): Promise<ImageAttachmentRef> { throw new Error('must not persist transient frames') }
  async readImage(_ref: ImageAttachmentRef): Promise<StoredImageAttachment> { throw new Error('must not read durable bytes') }
}

describe('transient JPEG registry', () => {
  it('registers, resolves, and releases request-local JPEG bytes', () => {
    const store = new MemoryTestStore(new Context())
    const data = Uint8Array.of(1, 2, 3, 4)
    const handle = store.registerTransientJpeg({ data, width: 64, height: 40, name: 'screenshot' })
    expect(handle.ref).toMatchObject({ mediaType: 'image/jpeg', bytes: 4, width: 64, height: 40, name: 'screenshot' })
    expect(handle.ref.attachmentId.startsWith('transient-jpeg-')).toBe(true)
    const version = store.readTransientImageRequest(handle.ref)
    expect(version).toMatchObject({ mediaType: 'image/jpeg', bytes: 4, width: 64, height: 40, depth: 'uchar', space: 'srgb', hasAlpha: false })
    expect(version?.data).toBe(data)
    handle.release()
    expect(store.readTransientImageRequest(handle.ref)).toBeUndefined()
  })

  it('keeps separate transient registries per store instance', () => {
    const first = new MemoryTestStore(new Context())
    const second = new MemoryTestStore(new Context())
    const handle = first.registerTransientJpeg({ data: Uint8Array.of(9), width: 1, height: 1 })
    expect(first.readTransientImageRequest(handle.ref)).toBeDefined()
    expect(second.readTransientImageRequest(handle.ref)).toBeUndefined()
    handle.release()
  })
})
