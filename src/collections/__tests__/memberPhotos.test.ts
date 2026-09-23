import { describe, expect, it } from 'vitest'

import { MemberPhotos } from '../MemberPhotos'
import { Media } from '../Media'

/*
 * A coach headshot is personal information under PIPEDA, and this is a child safety
 * credential system, so the access boundary is asserted directly rather than assumed
 * from the collection reading correctly.
 *
 * Payload access functions return either a boolean or a Where. Returning a Where is
 * how a read is SCOPED: Payload ands it into the query, so `{ owner: { equals: 7 } }`
 * means coach 7 can only ever see rows they own, whether they ask for a list, a
 * single id, or the file endpoint. That is what these tests check.
 */

type Access = NonNullable<NonNullable<typeof MemberPhotos.access>['read']>

const coach = (id: number) => ({ id, roles: ['coach'] })
const superAdmin = { id: 1, roles: ['super_admin'] }
const clubAdmin = { id: 2, roles: ['club_admin'] }
const leagueOfficial = { id: 3, roles: ['league_official'] }
const official = { id: 4, roles: ['official'] }

const call = (fn: Access, user: unknown) => fn({ req: { user } } as never)

describe('member photo read access', () => {
  const read = MemberPhotos.access!.read as Access

  it('scopes a coach to the photos they own', () => {
    expect(call(read, coach(7))).toEqual({ owner: { equals: 7 } })
  })

  it('never gives one coach an unscoped read of another coach\'s photo', () => {
    const scope = call(read, coach(7)) as { owner: { equals: number } }
    // Not `true`, which would be every row, and pinned to the caller's own id.
    expect(scope).not.toBe(true)
    expect(scope.owner.equals).toBe(7)
    expect(scope.owner.equals).not.toBe(8)
  })

  it('denies an anonymous caller outright', () => {
    expect(call(read, null)).toBe(false)
    expect(call(read, undefined)).toBe(false)
  })

  it('lets a super admin read every photo', () => {
    expect(call(read, superAdmin)).toBe(true)
  })

  it.each([
    ['club admin', clubAdmin],
    ['league official', leagueOfficial],
    ['official', official],
  ])('scopes a %s to their own photos, matching the certificate-files posture', (_label, user) => {
    expect(call(read, user)).toEqual({ owner: { equals: (user as { id: number }).id } })
  })
})

describe('member photo write access', () => {
  it('lets any signed-in member create their own', () => {
    const create = MemberPhotos.access!.create as Access
    expect(call(create, coach(7))).toBe(true)
    expect(call(create, null)).toBe(false)
  })

  it.each(['update', 'delete'] as const)('scopes %s to the owner', (op) => {
    const fn = MemberPhotos.access![op] as Access
    expect(call(fn, coach(7))).toEqual({ owner: { equals: 7 } })
    expect(call(fn, superAdmin)).toBe(true)
    expect(call(fn, null)).toBe(false)
  })
})

describe('member photo ownership is server-forced', () => {
  const beforeChange = MemberPhotos.hooks!.beforeChange![0] as unknown as (args: {
    req: { user: unknown }
    data: Record<string, unknown>
  }) => Record<string, unknown>

  it('overwrites an owner a coach tried to set to someone else', () => {
    const out = beforeChange({ req: { user: coach(7) }, data: { owner: 8 } })
    expect(out.owner).toBe(7)
  })

  it('stamps the owner when none was sent', () => {
    expect(beforeChange({ req: { user: coach(7) }, data: {} }).owner).toBe(7)
  })

  it('lets a super admin set ownership explicitly', () => {
    expect(beforeChange({ req: { user: superAdmin }, data: { owner: 8 } }).owner).toBe(8)
  })
})

describe('member photos are not in the public bucket', () => {
  it('is a different collection from the public media one', () => {
    expect(MemberPhotos.slug).toBe('member-photos')
    expect(MemberPhotos.slug).not.toBe(Media.slug)
  })

  it('keeps Payload access control on, unlike media', () => {
    // media is registered with disablePayloadAccessControl and a public read.
    expect((Media.access!.read as () => boolean)()).toBe(true)
    // member-photos has no public read at all.
    expect(call(MemberPhotos.access!.read as Access, null)).toBe(false)
  })

  it('stores nothing on the serverless filesystem and accepts images only', () => {
    expect(MemberPhotos.upload).toMatchObject({ disableLocalStorage: true })
    expect((MemberPhotos.upload as { mimeTypes: string[] }).mimeTypes).toEqual([
      'image/png',
      'image/jpeg',
      'image/webp',
    ])
  })
})
