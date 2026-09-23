import type { Access, CollectionConfig } from 'payload'

import { isSuperAdmin, superAdminFieldOnly } from '../access/index'
import { normalizeMemberPhoto } from '../lib/uploads/exif'

/*
 * MemberPhotos - PRIVATE headshots printed on the member card and shown to a
 * scanner at the gym.
 *
 * Why this is not the public `media` collection: a coach photograph is personal
 * information under PIPEDA, and `media` is served straight from the public
 * Supabase bucket with Payload access control disabled, which makes every object
 * publicly addressable to anyone who learns the filename. Card photos follow the
 * CertificateFiles posture instead: the private bucket in ca-central-1, Payload
 * access control kept ON, owner and super admin only. Cross-origin viewers get a
 * short lived signed URL minted per request (src/lib/memberCards/photo.ts), never
 * a durable public link.
 *
 * Every upload is re-encoded server side by sharp before it is stored, which both
 * drops EXIF and GPS (a phone photo routinely carries the coach's home location)
 * and proves the bytes really are an image rather than trusting the declared
 * content type.
 */
const ownerOrSuperAdmin: Access = ({ req: { user } }) => {
  if (!user) return false
  if (isSuperAdmin(user)) return true
  return { owner: { equals: user.id } }
}

export const MemberPhotos: CollectionConfig = {
  slug: 'member-photos',
  access: {
    read: ownerOrSuperAdmin,
    create: ({ req: { user } }) => Boolean(user),
    update: ownerOrSuperAdmin,
    delete: ownerOrSuperAdmin,
  },
  admin: {
    group: 'Member Cards',
    useAsTitle: 'filename',
    hidden: ({ user }) => !isSuperAdmin(user),
    description: 'Private member card photos. Downloads are access-controlled; never public.',
  },
  upload: {
    // Private bucket only - no local copy on the serverless filesystem.
    disableLocalStorage: true,
    mimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
  },
  hooks: {
    /*
     * Re-encode + strip metadata BEFORE generateFileData captures the buffer Payload
     * persists. beforeOperation is the only hook that runs early enough: beforeChange
     * is too late, the bytes are already captured by then. The v1 upload route also
     * normalizes the raw buffer itself, so the admin panel, the REST endpoint, and
     * the route all store a clean image.
     */
    beforeOperation: [
      async ({ args, operation, req }) => {
        if (operation === 'create') await normalizeMemberPhoto(req)
        return args
      },
    ],
    beforeChange: [
      ({ req, data }) => {
        const user = req.user
        // Nobody but a super admin can own, or reassign, someone else's photo.
        if (user && !isSuperAdmin(user)) return { ...data, owner: user.id }
        return data
      },
    ],
  },
  fields: [
    {
      name: 'owner',
      type: 'relationship',
      relationTo: 'users',
      required: true,
      index: true,
      access: { update: superAdminFieldOnly },
      admin: { description: 'The member this card photo belongs to. Set at upload and locked.' },
    },
  ],
}
