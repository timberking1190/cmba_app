import { APIError } from 'payload'
import sharp from 'sharp'

/*
 * Strip EXIF and GPS metadata from an uploaded image, in memory, BEFORE it is
 * stored. Used by the private photo collections (scoresheets, incident photos).
 *
 * Important: Payload builds the buffer it persists in generateFileData, which runs
 * BEFORE the beforeChange hooks, and for an upload collection with no imageSizes or
 * format options Payload does NOT re-encode the image. So the strip must run either
 * in a beforeOperation hook (which runs before generateFileData and can mutate
 * req.file.data) or on the raw buffer in the upload route before payload.create.
 * We do both, so every upload path (the v1 route, the native REST endpoint, and the
 * admin panel) stores a metadata-free image. sharp re-encodes and drops all
 * metadata by default; rotate() bakes the EXIF orientation into the pixels first.
 */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024 // 8 MB

export async function stripImageBuffer(data: Buffer, maxBytes: number = MAX_IMAGE_BYTES): Promise<Buffer> {
  if (data.length > maxBytes) {
    throw new APIError('That image is too large. The limit is 8 MB.', 400)
  }
  try {
    return await sharp(data).rotate().toBuffer() // bakes orientation, drops EXIF and GPS
  } catch {
    throw new APIError('That file could not be read as an image. Please upload a JPG, PNG, or WebP.', 400)
  }
}

type UploadFile = { data?: Buffer; size?: number; mimetype?: string; name?: string; filename?: string }

export async function stripImageMetadata(req: { file?: UploadFile }, maxBytes: number = MAX_IMAGE_BYTES): Promise<void> {
  const file = req.file
  if (!file || !file.data) return // no new file on this write (metadata-only update)
  const cleaned = await stripImageBuffer(file.data, maxBytes)
  file.data = cleaned
  file.size = cleaned.length
}

/*
 * Member card headshot normalization.
 *
 * Same EXIF and GPS guarantee as stripImageBuffer, plus two things a card photo
 * specifically needs: a bounded pixel size (a 12 MP phone photo is pointless on a
 * 96px card avatar and is just more personal information sitting in the bucket),
 * and a single output format so the stored object never depends on what the phone
 * chose to send. sharp decodes and re-encodes, so the stored bytes are produced
 * here rather than passed through from the upload.
 */
export const MEMBER_PHOTO_MAX_EDGE = 800
export const MEMBER_PHOTO_MIME = 'image/jpeg'
export const MEMBER_PHOTO_EXT = 'jpg'

export async function normalizeMemberPhotoBuffer(
  data: Buffer,
  maxBytes: number = MAX_IMAGE_BYTES,
): Promise<Buffer> {
  if (data.length > maxBytes) {
    throw new APIError('That image is too large. The limit is 8 MB.', 400)
  }
  try {
    return await sharp(data)
      .rotate() // bake EXIF orientation into the pixels before the metadata is dropped
      .resize(MEMBER_PHOTO_MAX_EDGE, MEMBER_PHOTO_MAX_EDGE, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 82, mozjpeg: true })
      .toBuffer()
  } catch {
    throw new APIError('That file could not be read as an image. Please upload a JPG, PNG, or WebP.', 400)
  }
}

/** In-place variant for the collection beforeOperation hook. */
export async function normalizeMemberPhoto(
  req: { file?: UploadFile },
  maxBytes: number = MAX_IMAGE_BYTES,
): Promise<void> {
  const file = req.file
  if (!file || !file.data) return // no new file on this write (metadata-only update)
  const cleaned = await normalizeMemberPhotoBuffer(file.data, maxBytes)
  file.data = cleaned
  file.size = cleaned.length
  file.mimetype = MEMBER_PHOTO_MIME
}
