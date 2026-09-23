import { describe, expect, it, vi } from 'vitest'

import { canScan } from '@/access/index'

import { ensureScannerDevice } from './verifyRoute'

/*
 * The scanner device registry (D9) and the roles allowed to scan. The standalone
 * scanner sends x-device-id on every verify call; these are the two gates behind it.
 */

function fakePayload(device: { id: number; revokedAt?: string | null } | undefined) {
  const created: unknown[] = []
  const updated: unknown[] = []
  return {
    created,
    updated,
    payload: {
      find: async () => ({ docs: device ? [device] : [] }),
      create: async (args: unknown) => {
        created.push(args)
        return {}
      },
      update: async (args: unknown) => {
        updated.push(args)
        return {}
      },
      logger: { error: vi.fn() },
    } as never,
  }
}

describe('scanner device registry', () => {
  it('rejects a REVOKED device', async () => {
    const f = fakePayload({ id: 3, revokedAt: '2026-09-01T00:00:00.000Z' })
    expect(await ensureScannerDevice(f.payload, 7, 'device-abc')).toBe('revoked')
    // A revoked device is not silently re-registered or touched.
    expect(f.created).toHaveLength(0)
    expect(f.updated).toHaveLength(0)
  })

  it('accepts a known, non-revoked device and refreshes lastSeen', async () => {
    const f = fakePayload({ id: 3, revokedAt: null })
    expect(await ensureScannerDevice(f.payload, 7, 'device-abc')).toBe('ok')
    expect(f.updated).toHaveLength(1)
  })

  it('registers an unknown device to the official who presented it', async () => {
    const f = fakePayload(undefined)
    expect(await ensureScannerDevice(f.payload, 7, 'device-new', 'Pixel 9')).toBe('ok')
    expect(f.created).toHaveLength(1)
    expect(f.created[0]).toMatchObject({
      collection: 'scanner-devices',
      data: { deviceId: 'device-new', user: 7, label: 'Pixel 9' },
    })
  })
})

describe('who may operate the scanner', () => {
  it.each([
    ['official', ['official']],
    ['league official', ['league_official']],
    ['club admin', ['club_admin']],
    ['super admin', ['super_admin']],
  ])('%s can scan', (_label, roles) => {
    expect(canScan({ id: 1, roles: roles as never })).toBe(true)
  })

  it.each([
    ['coach', ['coach']],
    ['participant', ['participant']],
    ['parent', ['parent']],
    ['scheduler', ['scheduler']],
  ])('%s cannot scan', (_label, roles) => {
    expect(canScan({ id: 1, roles: roles as never })).toBe(false)
  })

  it('denies an anonymous caller', () => {
    expect(canScan(null)).toBe(false)
    expect(canScan(undefined)).toBe(false)
  })
})
