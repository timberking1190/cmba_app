/*
 * Member Cards - serving a private headshot to a cross-origin front end.
 *
 * The card photo lives in the PRIVATE Supabase Storage bucket in ca-central-1, so
 * there is no public URL to hand out. Payload's own file endpoint is access
 * checked, but it authenticates from a bearer header or a cookie, and neither
 * reaches an <img> tag on a different origin.
 *
 * So the server mints a short lived presigned GET instead, per request, using the
 * same S3 credentials and endpoint the storage plugin already uses. The URL is
 * valid for PHOTO_URL_TTL_SECONDS and then stops working, the bucket itself stays
 * private, and nothing durable is ever published. The caller decides who is allowed
 * to ask: /api/v1/me/card only ever signs the caller's own photo, and the scanner
 * verdict only signs the photo of the member whose pass was just presented.
 *
 * Data residency: the presigned URL points at the ca-central-1 bucket the file is
 * already in. No byte moves and no other region is involved.
 */
import { S3Client } from '@aws-sdk/client-s3'
import { GetObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

/** Five minutes: long enough to load a card, short enough that a leaked link dies. */
export const PHOTO_URL_TTL_SECONDS = 300

export interface PrivateFileRef {
  filename?: string | null
  /** Payload's per-doc storage prefix, when a collection uses one. */
  prefix?: string | null
}

/**
 * Object key for a private upload, matching how @payloadcms/storage-s3 writes it:
 * the doc prefix (when present) joined to the filename. This repo configures no
 * collection prefix, so in practice the key is the filename.
 */
export function privateObjectKey(doc: PrivateFileRef): string | null {
  const filename = typeof doc.filename === 'string' ? doc.filename.trim() : ''
  if (!filename) return null
  const prefix = typeof doc.prefix === 'string' ? doc.prefix.replace(/^\/+|\/+$/g, '') : ''
  return prefix ? `${prefix}/${filename}` : filename
}

let cached: S3Client | null = null

/** The S3 client for the private bucket, or null when storage is not configured. */
function privateBucketClient(env: Record<string, string | undefined> = process.env): S3Client | null {
  if (!env.S3_ENDPOINT || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) return null
  if (!cached) {
    cached = new S3Client({
      region: env.S3_REGION || 'ca-central-1',
      endpoint: env.S3_ENDPOINT,
      forcePathStyle: true, // Supabase requires path-style addressing
      credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
    })
  }
  return cached
}

/** Test seam: drop the memoized client so a changed env is picked up. */
export function resetPrivateBucketClient(): void {
  cached = null
}

/**
 * Presign a GET for a private member photo. Returns null when the doc has no file
 * or storage is not configured, so a missing photo degrades to "no photo on the
 * card" rather than failing the request.
 */
export async function signedMemberPhotoUrl(
  doc: PrivateFileRef | null | undefined,
  opts: { ttlSeconds?: number; env?: Record<string, string | undefined> } = {},
): Promise<string | null> {
  if (!doc) return null
  const env = opts.env ?? process.env
  const bucket = env.S3_BUCKET_PRIVATE
  if (!bucket) return null
  const key = privateObjectKey(doc)
  if (!key) return null
  const client = privateBucketClient(env)
  if (!client) return null
  try {
    return await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), {
      expiresIn: opts.ttlSeconds ?? PHOTO_URL_TTL_SECONDS,
    })
  } catch {
    // A signing failure must never take down a card or a gym scan verdict.
    return null
  }
}

/**
 * Resolve a `users.memberPhoto` relation (an id or an already-populated doc) and
 * presign it. Used by the scanner verdict, where the pass query does not populate
 * deeply enough to carry the filename. Returns null when there is no photo.
 */
export async function signedPhotoUrlForRelation(
  payload: { findByID: (args: { collection: 'member-photos'; id: number | string; depth: number; overrideAccess: boolean }) => Promise<unknown> },
  rel: unknown,
  opts: { ttlSeconds?: number; env?: Record<string, string | undefined> } = {},
): Promise<string | null> {
  if (rel == null) return null
  if (typeof rel === 'object') {
    return signedMemberPhotoUrl(rel as PrivateFileRef, opts)
  }
  const doc = await payload
    .findByID({ collection: 'member-photos', id: rel as number, depth: 0, overrideAccess: true })
    .catch(() => null)
  return signedMemberPhotoUrl(doc as PrivateFileRef | null, opts)
}
