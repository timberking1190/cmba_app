import { NextResponse } from 'next/server'

import { authenticateRequest } from '@/lib/api/auth'
import { safeClientError } from '@/lib/api/handler'
import { getPayloadClient } from '@/lib/auth'
import { signedMemberPhotoUrl } from '@/lib/memberCards/photo'
import { checkRateLimit } from '@/lib/rateLimit'
import { MAX_IMAGE_BYTES, MEMBER_PHOTO_EXT, MEMBER_PHOTO_MIME, normalizeMemberPhotoBuffer } from '@/lib/uploads/exif'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/*
 * POST /api/v1/me/photo - the signed-in member uploads their OWN card headshot.
 *
 * Multipart form:
 *   file          the image (PNG, JPEG, or WebP), 8 MB ceiling
 *   photoConsent  optional "true" to grant consents.photoOptIn in the same request
 *
 * Like GET /api/v1/me/card this takes no selector: the owner is always the
 * authenticated caller, forced again by the collection's beforeChange hook, so
 * there is no request shape that writes a photo onto another member's account.
 *
 * Privacy work done before a byte is stored:
 *   - consent. A card photo is only stored when consents.photoOptIn is on. A member
 *     may grant it here with photoConsent=true, which writes a ConsentRecords entry
 *     through the existing users afterChange hook.
 *   - EXIF and GPS stripped. Phone photos routinely carry the coach's home
 *     coordinates. sharp re-encodes the pixels, so the stored bytes are produced
 *     server side rather than trusted from the upload.
 *   - the private ca-central-1 bucket, owner and super admin read only. The response
 *     carries a short lived signed URL so the front end can show the new photo
 *     immediately without the object ever being public.
 */
export async function POST(req: Request) {
  const payload = await getPayloadClient()
  const user = await authenticateRequest(payload, req)
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  // Reject an oversize body from Content-Length BEFORE buffering it into memory
  // (App Router routes have no default body-size limit). Allow multipart overhead.
  const declared = Number(req.headers.get('content-length') || '0')
  if (declared && declared > MAX_IMAGE_BYTES + 1024 * 1024) {
    return NextResponse.json({ error: 'That image is too large. The limit is 8 MB.' }, { status: 413 })
  }

  const rl = await checkRateLimit(payload, { bucket: 'member-photo', subject: String(user.id), limit: 10, windowMs: 60_000 })
  if (!rl.ok) return NextResponse.json({ error: 'Too many uploads. Please slow down.' }, { status: 429 })

  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return NextResponse.json({ error: 'A multipart form with a file is required.' }, { status: 400 })
  }
  const file = form.get('file')
  if (!(file instanceof Blob)) return NextResponse.json({ error: 'A file is required.' }, { status: 400 })

  const grantConsent = String(form.get('photoConsent') ?? '').toLowerCase() === 'true'
  const consents = (user as { consents?: { photoOptIn?: boolean | null } | null }).consents ?? {}
  if (!consents.photoOptIn && !grantConsent) {
    return NextResponse.json(
      {
        error:
          'Photo consent is required before a card photo can be stored. Send photoConsent=true, or turn on the photo permission in your account.',
        code: 'photo_consent_required',
      },
      { status: 403 },
    )
  }

  try {
    const raw = Buffer.from(await file.arrayBuffer())
    if (raw.length > MAX_IMAGE_BYTES) {
      return NextResponse.json({ error: 'That image is too large. The limit is 8 MB.' }, { status: 413 })
    }

    /*
     * Re-encode here as well as in the collection hook. Doing it on the raw buffer
     * means the bytes handed to Payload are already clean whichever path stored
     * them, and it also validates that the upload really decodes as an image before
     * anything touches the database.
     */
    const clean = await normalizeMemberPhotoBuffer(raw)

    if (grantConsent && !consents.photoOptIn) {
      /*
       * Grant photo consent BEFORE the photo exists, so an interrupted request can
       * never leave a stored headshot with no consent behind it. The users
       * afterChange hook writes the ConsentRecords audit row; acceptedAt is left
       * alone so this does not masquerade as a fresh acceptance of the terms.
       */
      await payload.update({
        collection: 'users',
        id: user.id,
        data: { consents: { ...consents, photoOptIn: true } } as never,
        overrideAccess: true,
      })
    }

    const created = await payload.create({
      collection: 'member-photos',
      // The member's own auth context, so the collection's access + ownership hooks
      // run rather than being bypassed.
      overrideAccess: false,
      user,
      data: {} as never,
      file: { data: clean, name: `member-${user.id}.${MEMBER_PHOTO_EXT}`, mimetype: MEMBER_PHOTO_MIME, size: clean.length },
    })

    const previous = (user as { memberPhoto?: unknown }).memberPhoto
    const previousId = previous == null ? null : typeof previous === 'object' ? (previous as { id?: number }).id ?? null : Number(previous)

    await payload.update({
      collection: 'users',
      id: user.id,
      data: { memberPhoto: created.id } as never,
      overrideAccess: true,
    })

    // Remove the replaced headshot: keeping old photographs of coaches around is
    // personal information nobody asked us to retain.
    if (previousId != null && previousId !== created.id) {
      await payload
        .delete({ collection: 'member-photos', id: previousId, overrideAccess: true })
        .catch(() => {})
    }

    const photoUrl = await signedMemberPhotoUrl(created as { filename?: string | null })
    return NextResponse.json({ ok: true, photoId: created.id, photoUrl }, { status: 201, headers: { 'Cache-Control': 'no-store, private' } })
  } catch (err) {
    const { status, message } = safeClientError(err)
    if (status >= 500) payload.logger.error(`[api] member photo upload: ${String(err)}`)
    return NextResponse.json({ error: message }, { status })
  }
}
