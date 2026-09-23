import sharp from 'sharp'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * POST /api/v1/me/photo. Two properties matter here and neither can be left to the
 * client: a card photo is only stored with the member's photo consent on file, and
 * the photo always lands on the CALLER's own account, whatever the request says.
 */

const CALLER = 7
const VICTIM = 99

const authenticateRequest = vi.fn()
const checkRateLimit = vi.fn(async () => ({ ok: true }))

vi.mock('@/lib/api/auth', () => ({ authenticateRequest: (...a: unknown[]) => authenticateRequest(...a) }))
vi.mock('@/lib/auth', () => ({ getPayloadClient: async () => fakePayload }))
vi.mock('@/lib/rateLimit', () => ({ checkRateLimit: () => checkRateLimit() }))

interface Call {
  collection: string
  id?: unknown
  data?: unknown
  user?: unknown
  overrideAccess?: boolean
}

let creates: Call[] = []
let updates: Call[] = []
let deletes: Call[] = []

const fakePayload = {
  logger: { error: vi.fn(), info: vi.fn() },
  create: async (args: Call & { file?: { data: Buffer } }) => {
    creates.push(args)
    return { id: 555, filename: 'member-7.jpg' }
  },
  update: async (args: Call) => {
    updates.push(args)
    return {}
  },
  delete: async (args: Call) => {
    deletes.push(args)
    return {}
  },
} as never

const { POST } = await import('@/app/(frontend)/api/v1/me/photo/route')

async function jpegWithGps(): Promise<Buffer> {
  const base = await sharp({ create: { width: 300, height: 300, channels: 3, background: { r: 1, g: 2, b: 3 } } })
    .jpeg()
    .toBuffer()
  return sharp(base)
    .withExif({ IFD0: { Make: 'TestPhone' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 2/1 3/1' } })
    .jpeg()
    .toBuffer()
}

async function post(opts: { consent?: boolean; grant?: boolean; extra?: Record<string, string> } = {}) {
  const form = new FormData()
  form.set('file', new Blob([new Uint8Array(await jpegWithGps())], { type: 'image/jpeg' }), 'phone.jpg')
  if (opts.grant) form.set('photoConsent', 'true')
  for (const [k, v] of Object.entries(opts.extra ?? {})) form.set(k, v)
  return POST(new Request('https://connect.cmba.ca/api/v1/me/photo', { method: 'POST', body: form }))
}

const callerUser = (photoOptIn: boolean) => ({
  id: CALLER,
  roles: ['coach'],
  email: 'caller@example.org',
  consents: { photoOptIn },
})

beforeEach(() => {
  creates = []
  updates = []
  deletes = []
  authenticateRequest.mockReset()
  authenticateRequest.mockResolvedValue(callerUser(true))
  checkRateLimit.mockClear()
  checkRateLimit.mockResolvedValue({ ok: true })
})

describe('photo upload authentication', () => {
  it('rejects an unauthenticated caller before touching anything', async () => {
    authenticateRequest.mockResolvedValue(null)
    const res = await post()
    expect(res.status).toBe(401)
    expect(creates).toHaveLength(0)
  })

  it('rate limits per member', async () => {
    checkRateLimit.mockResolvedValue({ ok: false })
    expect((await post()).status).toBe(429)
    expect(creates).toHaveLength(0)
  })
})

describe('photo consent gate', () => {
  it('refuses to store a photo for a member who has not given photo consent', async () => {
    authenticateRequest.mockResolvedValue(callerUser(false))
    const res = await post()
    expect(res.status).toBe(403)
    expect((await res.json()).code).toBe('photo_consent_required')
    expect(creates).toHaveLength(0)
    expect(updates).toHaveLength(0)
  })

  it('accepts the upload when consent is already on file, and does not re-write it', async () => {
    const res = await post()
    expect(res.status).toBe(201)
    expect(updates.some((u) => (u.data as { consents?: unknown }).consents !== undefined)).toBe(false)
  })

  it('grants consent in the same request when photoConsent=true, BEFORE the photo exists', async () => {
    authenticateRequest.mockResolvedValue(callerUser(false))
    const res = await post({ grant: true })
    expect(res.status).toBe(201)
    const consentUpdate = updates.find((u) => (u.data as { consents?: unknown }).consents !== undefined)
    expect(consentUpdate).toBeTruthy()
    expect((consentUpdate!.data as { consents: { photoOptIn: boolean } }).consents.photoOptIn).toBe(true)
    // Consent is written before the file is created, so an interrupted request can
    // never leave a stored headshot with no consent behind it.
    expect(updates.indexOf(consentUpdate!)).toBe(0)
  })
})

describe('the photo always lands on the caller', () => {
  it('ignores an owner or user id supplied in the form', async () => {
    const res = await post({ extra: { owner: String(VICTIM), userId: String(VICTIM), user: String(VICTIM) } })
    expect(res.status).toBe(201)
    // The file is created in the caller's own auth context with no owner in data,
    // so the collection's beforeChange hook stamps the caller as owner.
    const created = creates.find((c) => c.collection === 'member-photos')!
    expect(created.overrideAccess).toBe(false)
    expect((created.user as { id: number }).id).toBe(CALLER)
    expect(created.data).toEqual({})
    // And the users row updated is the caller's.
    for (const u of updates) expect(u.id).toBe(CALLER)
  })

  it('attaches the new photo to the caller and removes the one it replaced', async () => {
    authenticateRequest.mockResolvedValue({ ...callerUser(true), memberPhoto: 111 })
    const res = await post()
    expect(res.status).toBe(201)
    expect(updates.some((u) => (u.data as { memberPhoto?: number }).memberPhoto === 555)).toBe(true)
    expect(deletes).toEqual([{ collection: 'member-photos', id: 111, overrideAccess: true }])
  })
})

describe('the stored bytes', () => {
  it('are re-encoded and carry no EXIF or GPS', async () => {
    await post()
    const created = creates.find((c) => c.collection === 'member-photos') as unknown as { file: { data: Buffer; mimetype: string } }
    const meta = await sharp(created.file.data).metadata()
    expect(meta.exif).toBeFalsy()
    expect(created.file.data.includes(Buffer.from('TestPhone'))).toBe(false)
    expect(created.file.mimetype).toBe('image/jpeg')
  })

  it('are rejected when the upload is not an image', async () => {
    const form = new FormData()
    form.set('file', new Blob([new Uint8Array(Buffer.from('%PDF-1.7 hello'))], { type: 'image/jpeg' }), 'fake.jpg')
    const res = await POST(new Request('https://connect.cmba.ca/api/v1/me/photo', { method: 'POST', body: form }))
    expect(res.status).toBe(400)
    expect(creates).toHaveLength(0)
  })

  it('are required', async () => {
    const res = await POST(new Request('https://connect.cmba.ca/api/v1/me/photo', { method: 'POST', body: new FormData() }))
    expect(res.status).toBe(400)
    expect(creates).toHaveLength(0)
  })
})
