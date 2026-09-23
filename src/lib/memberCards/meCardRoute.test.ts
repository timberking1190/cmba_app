import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * GET /api/v1/me/card must return the CALLER's card and nothing else.
 *
 * The endpoint takes no selector by design, so the attack this proves is the one an
 * attacker would actually try: supply a user id anyway, in the query string, in the
 * body, and in headers, and see whether any of it reaches the database. The fake
 * Payload client below records every query the route issues, so the assertion is on
 * what was asked of the database, not merely on what came back.
 */

const VICTIM = 99
const CALLER = 7

const authenticateRequest = vi.fn()

vi.mock('@/lib/api/auth', () => ({ authenticateRequest: (...a: unknown[]) => authenticateRequest(...a) }))
vi.mock('@/lib/auth', () => ({ getPayloadClient: async () => fakePayload }))

interface RecordedFind {
  collection: string
  where?: unknown
}

let recorded: RecordedFind[] = []

/* Two members with obviously different cards, so a crossed wire is unmissable. */
const USERS: Record<number, { memberNumber: string; serial: string }> = {
  [CALLER]: { memberNumber: 'CMBA-00007', serial: 'serial-caller' },
  [VICTIM]: { memberNumber: 'CMBA-00099', serial: 'serial-victim' },
}

/** Pull the member/user id out of whatever Where the route built. */
function idFromWhere(where: unknown): number | undefined {
  const w = where as { member?: { equals?: number }; user?: { equals?: number } } | undefined
  return w?.member?.equals ?? w?.user?.equals
}

const fakePayload = {
  logger: { error: vi.fn(), info: vi.fn() },
  findGlobal: async () => ({ scannableRoles: ['coach'], serialLookupEnabled: true }),
  find: async (args: { collection: string; where?: unknown }) => {
    recorded.push({ collection: args.collection, where: args.where })
    if (args.collection === 'passes') {
      const id = idFromWhere(args.where)
      const who = id != null ? USERS[id] : undefined
      if (!who) return { docs: [] }
      return { docs: [{ serialNumber: who.serial, status: 'issued', currentJti: 'jti-1', season: '2026-27' }] }
    }
    if (args.collection === 'certification-types') {
      return { docs: [{ id: 1, name: 'Criminal record check', requiredForRoles: ['coach'], renewalUrl: 'https://example.org/crc' }] }
    }
    if (args.collection === 'certifications') {
      const id = idFromWhere(args.where)
      // Only the caller holds the credential. If the route ever read the victim's
      // row instead, the card would come back active rather than not_active.
      if (id === CALLER) return { docs: [{ type: 1, status: 'valid', expiryDate: '2030-01-01' }] }
      return { docs: [] }
    }
    return { docs: [] }
  },
}

const { GET } = await import('@/app/(frontend)/api/v1/me/card/route')

const callerUser = {
  id: CALLER,
  roles: ['coach'],
  status: 'active',
  memberNumber: USERS[CALLER].memberNumber,
  fullName: 'Caller Coach',
  email: 'caller@example.org',
}

beforeEach(() => {
  recorded = []
  authenticateRequest.mockReset()
  authenticateRequest.mockResolvedValue(callerUser)
})

/** Every id the route asked the database about. */
const queriedIds = (): number[] =>
  recorded.map((r) => idFromWhere(r.where)).filter((n): n is number => typeof n === 'number')

describe("GET /api/v1/me/card is the caller's card only", () => {
  it("returns the caller's own card on a plain request", async () => {
    const res = await GET(new Request('https://connect.cmba.ca/api/v1/me/card'))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.memberNumber).toBe('CMBA-00007')
    expect(body.passSerial).toBe('serial-caller')
    expect(queriedIds()).toEqual([CALLER, CALLER])
  })

  it('ignores a user id in the QUERY STRING', async () => {
    const res = await GET(
      new Request(`https://connect.cmba.ca/api/v1/me/card?userId=${VICTIM}&user=${VICTIM}&id=${VICTIM}&memberId=${VICTIM}`),
    )
    const body = await res.json()
    expect(body.memberNumber).toBe('CMBA-00007')
    expect(body.passSerial).not.toBe('serial-victim')
    expect(queriedIds()).not.toContain(VICTIM)
  })

  it('ignores a user id sent on a GET that carries one anyway', async () => {
    // fetch forbids a GET body, but a hand-rolled client can send one. The route
    // must not read the body under any method.
    const res = await GET(
      new Request('https://connect.cmba.ca/api/v1/me/card', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ userId: VICTIM, memberNumber: 'CMBA-00099' }),
      }),
    )
    const body = await res.json()
    expect(body.memberNumber).toBe('CMBA-00007')
    expect(queriedIds()).not.toContain(VICTIM)
  })

  it('ignores a user id in HEADERS', async () => {
    const res = await GET(
      new Request('https://connect.cmba.ca/api/v1/me/card', {
        headers: {
          'x-user-id': String(VICTIM),
          'x-member-id': String(VICTIM),
          'x-member-number': 'CMBA-00099',
          'x-impersonate': String(VICTIM),
        },
      }),
    )
    const body = await res.json()
    expect(body.memberNumber).toBe('CMBA-00007')
    expect(body.passSerial).toBe('serial-caller')
    expect(queriedIds()).not.toContain(VICTIM)
  })

  it('gives an admin their OWN card, with no override path to anyone else', async () => {
    authenticateRequest.mockResolvedValue({ ...callerUser, roles: ['coach', 'super_admin'] })
    const res = await GET(new Request(`https://connect.cmba.ca/api/v1/me/card?userId=${VICTIM}`))
    const body = await res.json()
    expect(body.memberNumber).toBe('CMBA-00007')
    expect(queriedIds()).not.toContain(VICTIM)
  })

  it('rejects an unauthenticated caller', async () => {
    authenticateRequest.mockResolvedValue(null)
    const res = await GET(new Request(`https://connect.cmba.ca/api/v1/me/card?userId=${VICTIM}`))
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Not authenticated' })
    expect(recorded).toHaveLength(0)
  })

  it('never lets a response be cached', async () => {
    const res = await GET(new Request('https://connect.cmba.ca/api/v1/me/card'))
    expect(res.headers.get('cache-control')).toContain('no-store')
  })
})
