/**
 * Screenshot normalization and request-local registration for the HTTP CUA
 * driver. Frames are flattened, capped at 1280 px on the long edge, encoded as
 * JPEG quality 70, and registered on the attachment store in memory only.
 * @module @tomato/cua/driver/image
 */
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import type { AttachmentStore, TransientImageHandle } from '@tomato/attachment'
import type { DriverFrame, DriverRawFrame } from './types.ts'

/** Longest edge, in pixels, of a normalized driver screenshot. */
export const DRIVER_FRAME_MAX_EDGE = 1280
/** JPEG quality used for normalized driver screenshots. */
export const DRIVER_FRAME_JPEG_QUALITY = 70

/**
 * Normalize one captured frame to opaque sRGB JPEG within the driver budget.
 * @param raw - PNG or JPEG bytes returned by the backend.
 * @returns Normalized JPEG bytes and their encoded pixel dimensions.
 */
export async function normalizeDriverFrame(raw: DriverRawFrame): Promise<DriverFrame> {
  const encoded = await sharp(Buffer.from(raw.data))
    .rotate()
    .flatten({ background: '#ffffff' })
    .resize({ width: DRIVER_FRAME_MAX_EDGE, height: DRIVER_FRAME_MAX_EDGE, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: DRIVER_FRAME_JPEG_QUALITY })
    .toBuffer({ resolveWithObject: true })
  return {
    data: new Uint8Array(encoded.data.buffer, encoded.data.byteOffset, encoded.data.byteLength),
    mediaType: 'image/jpeg',
    width: encoded.info.width,
    height: encoded.info.height,
  }
}

/**
 * Compute the stable change-detection digest of normalized frame bytes.
 * @param data - Encoded JPEG bytes.
 * @returns Lowercase SHA-256 hex digest.
 */
export function frameDigest(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

/** Normalized frame plus the in-memory attachment reference used in one request. */
export interface RegisteredDriverFrame {
  readonly frame: DriverFrame
  readonly handle: TransientImageHandle
}

/**
 * Normalize a raw frame and register its JPEG bytes on the attachment store in memory only.
 * @param attachments - Mounted attachment service owning the transient registry.
 * @param raw - Captured frame bytes.
 * @param name - Optional display label for the request reference.
 * @returns Normalized frame and a handle to release after the model request settles.
 */
export async function registerDriverFrame(
  attachments: AttachmentStore,
  raw: DriverRawFrame,
  name = 'screenshot',
): Promise<RegisteredDriverFrame> {
  const frame = await normalizeDriverFrame(raw)
  const handle = attachments.registerTransientJpeg({
    data: frame.data,
    width: frame.width,
    height: frame.height,
    name,
  })
  return { frame, handle }
}
