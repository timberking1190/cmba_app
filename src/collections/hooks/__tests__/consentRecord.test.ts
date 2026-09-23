import { describe, expect, it, vi } from 'vitest'

import { logConsentRecord } from '../users'

/*
 * ConsentRecords is the league's evidence that a member agreed to something. Before
 * the member card photo work, the hook only fired on acceptedAt or a policy version
 * change, so toggling a granular opt-in changed the user row and left no audit trail.
 * Photo consent is exactly such a toggle: it is what permits a coach's headshot to be
 * stored and shown at a gym, and withdrawing it has to be evidenced too.
 */

const ACCEPTED_AT = '2026-01-15T00:00:00.000Z'

const baseConsents = {
  termsVersion: '1.0',
  privacyVersion: '1.0',
  acceptedAt: ACCEPTED_AT,
  acceptedIp: '198.51.100.7',
  marketingOptIn: false,
  photoOptIn: false,
  recognitionSurfacing: false,
  progressSharing: false,
  appearOnLeaderboard: false,
}

function run(opts: {
  consents: Record<string, unknown>
  previousConsents?: Record<string, unknown>
  operation?: 'create' | 'update'
}) {
  const create = vi.fn(async (args: { collection: string; data: Record<string, unknown> }) => ({ ...args }))
  const req = { payload: { create, logger: { error: vi.fn() } } }
  const hook = logConsentRecord as unknown as (args: {
    doc: unknown
    previousDoc: unknown
    req: unknown
    operation: string
  }) => Promise<unknown>
  return hook({
    doc: { id: 7, isMinor: false, consents: opts.consents },
    previousDoc: opts.previousConsents ? { consents: opts.previousConsents } : undefined,
    req,
    operation: opts.operation ?? 'update',
  }).then(() => create)
}

describe('consent audit on a granular opt-in change', () => {
  it('writes a record when photo consent is granted', async () => {
    const create = await run({
      consents: { ...baseConsents, photoOptIn: true },
      previousConsents: baseConsents,
    })
    expect(create).toHaveBeenCalledTimes(1)
    expect(create.mock.calls[0]![0]).toMatchObject({
      collection: 'consent-records',
      data: { user: 7, kind: 'reconsent', photoOptIn: true },
    })
  })

  it('writes a record when photo consent is WITHDRAWN', async () => {
    const create = await run({
      consents: { ...baseConsents, photoOptIn: false },
      previousConsents: { ...baseConsents, photoOptIn: true },
    })
    expect(create).toHaveBeenCalledTimes(1)
    expect(create.mock.calls[0]![0].data.photoOptIn).toBe(false)
  })

  it('does NOT rewrite acceptedAt, so a photo consent is not mistaken for re-accepting the terms', async () => {
    const create = await run({
      consents: { ...baseConsents, photoOptIn: true },
      previousConsents: baseConsents,
    })
    expect(create.mock.calls[0]![0].data.acceptedAt).toBe(ACCEPTED_AT)
  })

  it.each(['marketingOptIn', 'recognitionSurfacing', 'progressSharing', 'appearOnLeaderboard'])(
    'also audits %s',
    async (key) => {
      const create = await run({
        consents: { ...baseConsents, [key]: true },
        previousConsents: baseConsents,
      })
      expect(create).toHaveBeenCalledTimes(1)
    },
  )

  it('still writes on the original acceptance and on a policy version bump', async () => {
    expect(await run({ consents: baseConsents, operation: 'create' })).toHaveBeenCalledTimes(1)
    const bumped = await run({
      consents: { ...baseConsents, privacyVersion: '2.0' },
      previousConsents: baseConsents,
    })
    expect(bumped).toHaveBeenCalledTimes(1)
  })

  it('writes nothing when nothing about consent changed', async () => {
    const create = await run({ consents: baseConsents, previousConsents: baseConsents })
    expect(create).not.toHaveBeenCalled()
  })

  it('writes nothing for a user who has never accepted anything', async () => {
    const create = await run({ consents: { ...baseConsents, acceptedAt: undefined } })
    expect(create).not.toHaveBeenCalled()
  })
})
