import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { proxy } from '@/proxy'

/*
 * End to end over the real proxy, not just the pure helpers: this is the layer a
 * browser actually meets, so the two guarantees that matter most for a child safety
 * credential system are asserted against it directly.
 *
 *   1. A disallowed origin gets no Access-Control-Allow-* header.
 *   2. Admin, manage, and import routes never emit a CORS header at all.
 */

const ALLOWED = 'https://card.cmba.ca'
const HOST = 'https://connect.cmba.ca'

const call = (path: string, opts: { origin?: string; method?: string } = {}) =>
  proxy(
    new NextRequest(`${HOST}${path}`, {
      method: opts.method ?? 'GET',
      headers: opts.origin ? { origin: opts.origin } : {},
    }),
  )

const allowHeaders = (res: { headers: Headers }): string[] =>
  [...res.headers.keys()].filter((k) => k.toLowerCase().startsWith('access-control-'))

let previous: string | undefined

beforeEach(() => {
  previous = process.env.CARD_APP_ORIGINS
  process.env.CARD_APP_ORIGINS = ALLOWED
})

afterEach(() => {
  if (previous === undefined) delete process.env.CARD_APP_ORIGINS
  else process.env.CARD_APP_ORIGINS = previous
})

describe('proxy CORS: allowed origin', () => {
  it('echoes the origin on an allowlisted route', () => {
    const res = call('/api/v1/me/card', { origin: ALLOWED })
    expect(res.headers.get('access-control-allow-origin')).toBe(ALLOWED)
    expect(res.headers.get('vary')).toBe('Origin')
  })

  it('answers a preflight with 204 and the negotiated methods and headers', () => {
    const res = call('/api/v1/me/photo', { origin: ALLOWED, method: 'OPTIONS' })
    expect(res.status).toBe(204)
    expect(res.headers.get('access-control-allow-origin')).toBe(ALLOWED)
    expect(res.headers.get('access-control-allow-methods')).toBe('GET, POST, OPTIONS')
    expect(res.headers.get('access-control-allow-headers')).toContain('authorization')
    expect(res.headers.get('access-control-allow-headers')).toContain('x-device-id')
  })

  it('never sends Access-Control-Allow-Credentials, because the standalone uses bearer tokens', () => {
    for (const method of ['GET', 'POST', 'OPTIONS']) {
      const res = call('/api/v1/member-cards/verify', { origin: ALLOWED, method })
      expect(res.headers.get('access-control-allow-credentials'), method).toBeNull()
    }
  })

  it('never sends a wildcard origin', () => {
    const res = call('/api/v1/auth/login', { origin: ALLOWED, method: 'POST' })
    expect(res.headers.get('access-control-allow-origin')).not.toBe('*')
  })
})

describe('proxy CORS: disallowed origin gets no allow header', () => {
  it('rejects an origin that is not on the allowlist', () => {
    const res = call('/api/v1/me/card', { origin: 'https://evil.example' })
    expect(allowHeaders(res)).toEqual([])
    // Still varies on Origin so a cache cannot replay the allowed origin's response.
    expect(res.headers.get('vary')).toBe('Origin')
  })

  it('rejects a lookalike origin', () => {
    const res = call('/api/v1/me/card', { origin: 'https://card.cmba.ca.evil.example' })
    expect(allowHeaders(res)).toEqual([])
  })

  it('rejects a disallowed origin on preflight too', () => {
    const res = call('/api/v1/me/card', { origin: 'https://evil.example', method: 'OPTIONS' })
    expect(res.status).toBe(204)
    expect(allowHeaders(res)).toEqual([])
  })

  it('emits nothing when CARD_APP_ORIGINS is unset', () => {
    delete process.env.CARD_APP_ORIGINS
    const res = call('/api/v1/me/card', { origin: ALLOWED })
    expect(allowHeaders(res)).toEqual([])
  })
})

describe('proxy CORS: admin routes never emit CORS headers', () => {
  const adminPaths = [
    '/api/v1/admin/games',
    '/api/v1/admin/games/12/override',
    '/api/v1/admin/officials/bulk-assign',
    '/api/v1/admin/standings/recompute',
    '/api/v1/admin/schedule/generate',
    '/api/v1/admin/brackets/seed',
    '/api/v1/import/commit',
    '/api/v1/import/validate',
    '/api/admin/erase-user',
  ]

  it.each(adminPaths)('%s emits no Access-Control-* header from an allowlisted origin', (path) => {
    for (const method of ['GET', 'POST', 'OPTIONS']) {
      const res = call(path, { origin: ALLOWED, method })
      expect(allowHeaders(res), `${path} ${method}`).toEqual([])
    }
  })

  it('does not even set Vary: Origin on an admin route', () => {
    const res = call('/api/v1/admin/games', { origin: ALLOWED })
    expect(res.headers.get('vary')).toBeNull()
  })

  it('leaves other member routes same origin only', () => {
    for (const path of ['/api/v1/me/dashboard', '/api/v1/me/assignments', '/api/v1/devices']) {
      const res = call(path, { origin: ALLOWED })
      expect(allowHeaders(res), path).toEqual([])
    }
  })

  it('keeps the normal security headers on a CORS route', () => {
    const res = call('/api/v1/me/card', { origin: ALLOWED })
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('content-security-policy')).toContain("default-src 'self'")
  })
})
