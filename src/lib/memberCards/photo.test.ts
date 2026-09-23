import { afterEach, describe, expect, it } from 'vitest'

import {
  PHOTO_URL_TTL_SECONDS,
  privateObjectKey,
  resetPrivateBucketClient,
  signedMemberPhotoUrl,
} from './photo'

/*
 * Signed URLs for a private coach headshot. The bucket stays private; a viewer on
 * another origin gets a link that expires. Everything here runs offline: presigning
 * is a local HMAC over the request, so no call leaves the machine.
 */

const S3_ENV = {
  S3_ENDPOINT: 'https://pdwautioosstdgbbblxl.supabase.co/storage/v1/s3',
  S3_REGION: 'ca-central-1',
  S3_ACCESS_KEY_ID: 'test-access-key',
  S3_SECRET_ACCESS_KEY: 'test-secret-key',
  S3_BUCKET_PRIVATE: 'cmba-private',
} as Record<string, string | undefined>

afterEach(() => resetPrivateBucketClient())

describe('privateObjectKey', () => {
  it('is the filename when the collection uses no prefix, which is this repo', () => {
    expect(privateObjectKey({ filename: 'member-7.jpg' })).toBe('member-7.jpg')
  })

  it('joins a per-doc prefix when one is present', () => {
    expect(privateObjectKey({ filename: 'member-7.jpg', prefix: 'photos' })).toBe('photos/member-7.jpg')
    expect(privateObjectKey({ filename: 'member-7.jpg', prefix: '/photos/' })).toBe('photos/member-7.jpg')
  })

  it('is null without a filename, so nothing is ever signed for an empty doc', () => {
    expect(privateObjectKey({})).toBeNull()
    expect(privateObjectKey({ filename: '' })).toBeNull()
    expect(privateObjectKey({ filename: '   ' })).toBeNull()
  })
})

describe('signedMemberPhotoUrl', () => {
  it('presigns a GET against the PRIVATE bucket in ca-central-1', async () => {
    const url = await signedMemberPhotoUrl({ filename: 'member-7.jpg' }, { env: S3_ENV })
    expect(url).toBeTruthy()
    const parsed = new URL(url!)
    expect(parsed.pathname).toContain('/cmba-private/member-7.jpg')
    expect(parsed.searchParams.get('X-Amz-Algorithm')).toBe('AWS4-HMAC-SHA256')
    expect(parsed.searchParams.get('X-Amz-Credential')).toContain('ca-central-1')
  })

  it('expires, and defaults to five minutes', async () => {
    const url = await signedMemberPhotoUrl({ filename: 'member-7.jpg' }, { env: S3_ENV })
    expect(new URL(url!).searchParams.get('X-Amz-Expires')).toBe(String(PHOTO_URL_TTL_SECONDS))
    expect(PHOTO_URL_TTL_SECONDS).toBeLessThanOrEqual(300)
  })

  it('honours a shorter explicit TTL', async () => {
    const url = await signedMemberPhotoUrl({ filename: 'member-7.jpg' }, { env: S3_ENV, ttlSeconds: 60 })
    expect(new URL(url!).searchParams.get('X-Amz-Expires')).toBe('60')
  })

  it('never leaks the secret access key into the URL', async () => {
    const url = await signedMemberPhotoUrl({ filename: 'member-7.jpg' }, { env: S3_ENV })
    expect(url).not.toContain('test-secret-key')
  })

  it('returns null rather than throwing when there is no photo', async () => {
    expect(await signedMemberPhotoUrl(null, { env: S3_ENV })).toBeNull()
    expect(await signedMemberPhotoUrl(undefined, { env: S3_ENV })).toBeNull()
    expect(await signedMemberPhotoUrl({ filename: null }, { env: S3_ENV })).toBeNull()
  })

  it('returns null when storage is not configured, so a card still renders', async () => {
    expect(await signedMemberPhotoUrl({ filename: 'member-7.jpg' }, { env: {} as Record<string, string | undefined> })).toBeNull()
    const noBucket = { ...S3_ENV, S3_BUCKET_PRIVATE: undefined } as Record<string, string | undefined>
    expect(await signedMemberPhotoUrl({ filename: 'member-7.jpg' }, { env: noBucket })).toBeNull()
  })
})
