import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import {
  MEMBER_PHOTO_MAX_EDGE,
  MEMBER_PHOTO_MIME,
  normalizeMemberPhoto,
  normalizeMemberPhotoBuffer,
} from '../exif'

/*
 * A coach's phone photo routinely carries GPS coordinates, which for a coach means
 * their home address. These tests build a real JPEG carrying real GPS EXIF and prove
 * the bytes that come out the other side no longer contain it.
 */

const GPS_EXIF = {
  IFD0: { Make: 'TestPhone', Model: 'GPSModel', Software: 'CoachCam 1.0' },
  IFD3: {
    GPSLatitudeRef: 'N',
    GPSLatitude: '51/1 2/1 3/1', // roughly Calgary
    GPSLongitudeRef: 'W',
    GPSLongitude: '114/1 3/1 4/1',
  },
}

async function photoWithGps(width = 1600, height = 1200): Promise<Buffer> {
  const base = await sharp({ create: { width, height, channels: 3, background: { r: 120, g: 60, b: 30 } } })
    .jpeg()
    .toBuffer()
  return sharp(base).withExif(GPS_EXIF).jpeg().toBuffer()
}

describe('member card photo normalization strips EXIF and GPS', () => {
  it('starts from an image that really does carry GPS metadata', async () => {
    const input = await photoWithGps()
    const meta = await sharp(input).metadata()
    expect(meta.exif, 'fixture should carry EXIF').toBeTruthy()
    expect((meta.exif as Buffer).length).toBeGreaterThan(0)
    expect(input.includes(Buffer.from('TestPhone'))).toBe(true)
  })

  it('removes every EXIF block, including the GPS IFD', async () => {
    const cleaned = await normalizeMemberPhotoBuffer(await photoWithGps())
    const meta = await sharp(cleaned).metadata()
    expect(meta.exif).toBeFalsy()
  })

  it('leaves no GPS or device string anywhere in the stored bytes', async () => {
    const cleaned = await normalizeMemberPhotoBuffer(await photoWithGps())
    for (const needle of ['TestPhone', 'GPSModel', 'CoachCam', 'GPSLatitude']) {
      expect(cleaned.includes(Buffer.from(needle)), needle).toBe(false)
    }
  })

  it('re-encodes rather than passing the uploaded bytes through', async () => {
    const input = await photoWithGps()
    const cleaned = await normalizeMemberPhotoBuffer(input)
    expect(cleaned.equals(input)).toBe(false)
    const meta = await sharp(cleaned).metadata()
    expect(meta.format).toBe('jpeg')
  })

  it('bounds the stored image so a 12 MP upload is not kept at full size', async () => {
    const cleaned = await normalizeMemberPhotoBuffer(await photoWithGps(4000, 3000))
    const meta = await sharp(cleaned).metadata()
    expect(meta.width).toBeLessThanOrEqual(MEMBER_PHOTO_MAX_EDGE)
    expect(meta.height).toBeLessThanOrEqual(MEMBER_PHOTO_MAX_EDGE)
  })

  it('does not enlarge an image that is already small', async () => {
    const cleaned = await normalizeMemberPhotoBuffer(await photoWithGps(200, 200))
    const meta = await sharp(cleaned).metadata()
    expect(meta.width).toBe(200)
  })

  it('normalizes the upload in place for the collection hook, and fixes the mimetype', async () => {
    const input = await photoWithGps()
    const req = { file: { data: input, size: input.length, mimetype: 'image/png' } }
    await normalizeMemberPhoto(req)
    expect(req.file.mimetype).toBe(MEMBER_PHOTO_MIME)
    expect(req.file.size).toBe(req.file.data.length)
    const meta = await sharp(req.file.data).metadata()
    expect(meta.exif).toBeFalsy()
  })

  it('does nothing when the write carries no new file', async () => {
    const req: { file?: { data?: Buffer } } = {}
    await expect(normalizeMemberPhoto(req)).resolves.toBeUndefined()
  })

  it('rejects an oversize image before decoding it', async () => {
    await expect(normalizeMemberPhotoBuffer(Buffer.alloc(9 * 1024 * 1024))).rejects.toThrow(/too large/i)
  })

  it('rejects a file that is not an image, whatever it claims to be', async () => {
    await expect(normalizeMemberPhotoBuffer(Buffer.from('%PDF-1.7 not an image'))).rejects.toThrow(/could not be read as an image/i)
  })
})
