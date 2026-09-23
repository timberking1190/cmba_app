import { generateKeyPairSync } from 'node:crypto'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { buildMemberCardView, requirementState, type CardSubject } from './cardView'
import { verifyPassToken } from './token'

/*
 * The card the standalone front end renders. Built over the same
 * loadRequirementMatrix / evaluateMember / mintPassToken path the web page and the
 * gym scanner use, so what a coach sees on their phone and what an official sees at
 * the door can never drift apart.
 */

const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const PRIVATE_PEM = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()
const PUBLIC_PEM = publicKey.export({ format: 'pem', type: 'spki' }).toString()
const KID = 'card-test-key'

const keyEnv = (): Record<string, string | undefined> =>
  ({
    MEMBERCARD_SIGNING_KID: KID,
    MEMBERCARD_SIGNING_PRIVATE_KEY: PRIVATE_PEM,
    MEMBERCARD_SIGNING_PUBLIC_KEYS: JSON.stringify({ [KID]: PUBLIC_PEM }),
  }) as Record<string, string | undefined>

const CRC = { id: 1, name: 'Criminal record check', requiredForRoles: ['coach'], renewalUrl: 'https://example.org/crc' }
const SAFE = { id: 2, name: 'Safe Sport', requiredForRoles: ['coach'], renewalUrl: null }

interface FakeState {
  pass?: { serialNumber: string; status: string; currentJti?: string | null; season?: string } | null
  types?: unknown[]
  certs?: Array<{ type: number; status: string; expiryDate?: string | null }>
}

const state: FakeState = {}

const fakePayload = {
  logger: { error: vi.fn(), info: vi.fn() },
  findGlobal: async () => ({ scannableRoles: ['coach'] }),
  find: async (args: { collection: string }) => {
    if (args.collection === 'passes') return { docs: state.pass ? [state.pass] : [] }
    if (args.collection === 'certification-types') return { docs: state.types ?? [CRC, SAFE] }
    if (args.collection === 'certifications') return { docs: state.certs ?? [] }
    return { docs: [] }
  },
} as never

const coach: CardSubject = {
  id: 7,
  roles: ['coach'],
  status: 'active',
  memberNumber: 'CMBA-00007',
  fullName: 'Jordan Coach',
  preferredName: 'Jo',
  email: 'jo@example.org',
}

const NOW = new Date('2026-09-23T12:00:00.000Z')

beforeEach(() => {
  state.pass = { serialNumber: 'serial-1', status: 'issued', currentJti: 'jti-1', season: '2026-27' }
  state.types = [CRC, SAFE]
  state.certs = []
})

const build = (subject: CardSubject = coach, env: Record<string, string | undefined> = keyEnv()) =>
  buildMemberCardView(fakePayload, subject, { now: NOW, env })

describe('requirementState', () => {
  it('maps every certification status, and treats a missing record as missing', () => {
    expect(requirementState(undefined)).toBe('missing')
    expect(requirementState({ status: 'valid' })).toBe('valid')
    expect(requirementState({ status: 'expiring' })).toBe('expiring')
    expect(requirementState({ status: 'expired' })).toBe('expired')
    expect(requirementState({ status: 'pending-verification' })).toBe('pending')
  })
})

describe('requirement breakdown', () => {
  it('lists every gating credential with its state', async () => {
    state.certs = [{ type: 1, status: 'valid', expiryDate: '2030-01-01' }]
    const card = await build()
    expect(card.requirements).toHaveLength(2)
    const crc = card.requirements.find((r) => r.id === '1')!
    expect(crc).toMatchObject({ name: 'Criminal record check', state: 'valid', satisfied: true, expiresOn: '2030-01-01' })
    const safe = card.requirements.find((r) => r.id === '2')!
    expect(safe).toMatchObject({ name: 'Safe Sport', state: 'missing', satisfied: false, expiresOn: null })
    expect(card.requirementsRemaining).toBe(1)
  })

  it('reports an expiring credential as still satisfied, because it still clears the gate', async () => {
    state.certs = [
      { type: 1, status: 'expiring', expiryDate: '2026-10-01' },
      { type: 2, status: 'valid', expiryDate: null },
    ]
    const card = await build()
    expect(card.requirements.find((r) => r.id === '1')).toMatchObject({ state: 'expiring', satisfied: true })
    expect(card.status).toBe('active')
  })

  it('reports a credential awaiting admin verification as pending, not expired', async () => {
    state.certs = [{ type: 1, status: 'pending-verification', expiryDate: '2030-01-01' }]
    const card = await build()
    expect(card.requirements.find((r) => r.id === '1')).toMatchObject({ state: 'pending', satisfied: false })
  })

  it('reports a record whose stored status is stale but whose date has passed as expired', async () => {
    // The nightly status recompute has not run yet: stored status still says valid.
    state.certs = [{ type: 1, status: 'valid', expiryDate: '2020-01-01' }]
    const card = await build()
    expect(card.requirements.find((r) => r.id === '1')).toMatchObject({ state: 'expired', satisfied: false })
  })

  it('only offers an action link when the catalog has a real http(s) one', async () => {
    const card = await build()
    expect(card.requirements.find((r) => r.id === '1')!.actionUrl).toBe('https://example.org/crc')
    expect(card.requirements.find((r) => r.id === '2')!.actionUrl).toBeNull()
  })
})

describe('card status', () => {
  const complete = () => {
    state.certs = [
      { type: 1, status: 'valid', expiryDate: '2030-01-01' },
      { type: 2, status: 'valid', expiryDate: null },
    ]
  }

  it('is active when every requirement is met and the pass is issued', async () => {
    complete()
    const card = await build()
    expect(card.status).toBe('active')
    expect(card.scannable).toBe(true)
    expect(card.requirementsRemaining).toBe(0)
  })

  it('is not_active while a requirement is outstanding', async () => {
    const card = await build()
    expect(card.status).toBe('not_active')
    expect(card.token).toBeNull()
  })

  it('is revoked when the pass is revoked, even with every credential in place', async () => {
    complete()
    state.pass = { serialNumber: 'serial-1', status: 'revoked', currentJti: 'jti-1', season: '2026-27' }
    const card = await build()
    expect(card.status).toBe('revoked')
    expect(card.token).toBeNull()
  })

  it('is not_active when the pass is superseded', async () => {
    complete()
    state.pass = { serialNumber: 'serial-1', status: 'superseded', currentJti: 'jti-1', season: '2026-27' }
    const card = await build()
    expect(card.status).toBe('not_active')
    expect(card.token).toBeNull()
  })

  it('is member_inactive for a deactivated account', async () => {
    complete()
    const card = await build({ ...coach, status: 'inactive' })
    expect(card.status).toBe('member_inactive')
    expect(card.token).toBeNull()
  })

  it('is id_only for a role with no gating credentials', async () => {
    const card = await build({ ...coach, roles: ['participant'] })
    expect(card.status).toBe('id_only')
    expect(card.scannable).toBe(false)
    expect(card.requirements).toEqual([])
    expect(card.token).toBeNull()
  })

  it('is not_issued when no pass record exists yet', async () => {
    complete()
    state.pass = null
    const card = await build()
    expect(card.status).toBe('not_issued')
    expect(card.passSerial).toBeNull()
  })
})

describe('QR token', () => {
  const complete = () => {
    state.certs = [
      { type: 1, status: 'valid', expiryDate: '2030-01-01' },
      { type: 2, status: 'valid', expiryDate: null },
    ]
  }

  it('mints a token that the scanner\'s own verifier accepts', async () => {
    complete()
    const card = await build()
    expect(card.token).toBeTruthy()
    const verified = verifyPassToken(card.token!, {
      resolvePublicKeyPem: (kid) => (kid === KID ? PUBLIC_PEM : null),
      nowSeconds: Math.floor(NOW.getTime() / 1000),
    })
    expect(verified.ok).toBe(true)
    if (verified.ok) {
      expect(verified.claims.sub).toBe('serial-1')
      expect(verified.claims.jti).toBe('jti-1')
      expect(verified.claims.ch).toBe('wallet')
    }
  })

  it('reports the token expiry so a client knows when to refetch', async () => {
    complete()
    const card = await build()
    expect(card.tokenExpiresAt).toBeTruthy()
    expect(new Date(card.tokenExpiresAt!).getTime()).toBeGreaterThan(NOW.getTime())
  })

  it('carries no personal information in the token claims', async () => {
    complete()
    const card = await build()
    const claims = JSON.parse(Buffer.from(card.token!.split('.')[1], 'base64url').toString('utf8'))
    expect(Object.keys(claims).sort()).toEqual(['ch', 'exp', 'iat', 'iss', 'jti', 'sub', 'v'])
    const raw = JSON.stringify(claims)
    expect(raw).not.toContain('jo@example.org')
    expect(raw).not.toContain('CMBA-00007')
    expect(raw).not.toContain('Jordan')
  })

  it('returns the card WITHOUT a token, and flags it, when signing keys are absent', async () => {
    complete()
    const card = await build(coach, {} as Record<string, string | undefined>)
    expect(card.signingConfigured).toBe(false)
    expect(card.token).toBeNull()
    expect(card.tokenExpiresAt).toBeNull()
    // Everything else still renders, matching how issuance already behaves.
    expect(card.status).toBe('active')
    expect(card.memberNumber).toBe('CMBA-00007')
    expect(card.requirements).toHaveLength(2)
  })

  it('does not mint when the pass has no active jti', async () => {
    complete()
    state.pass = { serialNumber: 'serial-1', status: 'issued', currentJti: null, season: '2026-27' }
    const card = await build()
    expect(card.token).toBeNull()
  })
})

describe('display fields', () => {
  it('prefers the preferred name, then the full name, then the email', async () => {
    expect((await build()).displayName).toBe('Jo')
    expect((await build({ ...coach, preferredName: null })).displayName).toBe('Jordan Coach')
    expect((await build({ ...coach, preferredName: null, fullName: null })).displayName).toBe('jo@example.org')
  })

  it('returns the member number and season for the card face', async () => {
    const card = await build()
    expect(card.memberNumber).toBe('CMBA-00007')
    expect(card.season).toBe('2026-27')
    expect(card.passSerial).toBe('serial-1')
  })

  it('has no photo URL when the member has not uploaded one', async () => {
    expect((await build()).photoUrl).toBeNull()
  })
})
