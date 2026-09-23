import { describe, expect, it } from 'vitest'

import {
  CORS_ALLOWED_HEADERS,
  CORS_ALLOWED_METHODS,
  corsDecision,
  corsHeaders,
  isCorsPath,
  parseAllowedOrigins,
  resolveCorsOrigin,
} from '../cors'

const ALLOWED = 'https://card.cmba.ca'
const env = (raw?: string) => ({ CARD_APP_ORIGINS: raw })

describe('parseAllowedOrigins', () => {
  it('reads a comma separated list and normalizes to scheme+host+port', () => {
    expect(parseAllowedOrigins('https://card.cmba.ca, https://staging.card.cmba.ca:8443/')).toEqual([
      'https://card.cmba.ca',
      'https://staging.card.cmba.ca:8443',
    ])
  })

  it('returns nothing for unset, empty, or whitespace values', () => {
    expect(parseAllowedOrigins(undefined)).toEqual([])
    expect(parseAllowedOrigins(null)).toEqual([])
    expect(parseAllowedOrigins('')).toEqual([])
    expect(parseAllowedOrigins('  ,  ,')).toEqual([])
  })

  it('drops a literal wildcard so there is no way to configure one', () => {
    expect(parseAllowedOrigins('*')).toEqual([])
    expect(parseAllowedOrigins(`*, ${ALLOWED}`)).toEqual([ALLOWED])
  })

  it('drops entries that are not absolute http(s) origins', () => {
    expect(parseAllowedOrigins('card.cmba.ca')).toEqual([])
    expect(parseAllowedOrigins('file:///etc/passwd')).toEqual([])
    expect(parseAllowedOrigins('javascript:alert(1)')).toEqual([])
    expect(parseAllowedOrigins('null')).toEqual([])
  })

  it('de-duplicates', () => {
    expect(parseAllowedOrigins(`${ALLOWED},${ALLOWED}/`)).toEqual([ALLOWED])
  })
})

describe('isCorsPath', () => {
  it('matches the standalone routes, with or without a trailing slash', () => {
    for (const p of [
      '/api/v1/auth/login',
      '/api/v1/auth/refresh',
      '/api/v1/auth/logout',
      '/api/v1/me/card',
      '/api/v1/me/photo',
      '/api/v1/member-cards/verify',
      '/api/v1/member-cards/verify-serial',
    ]) {
      expect(isCorsPath(p), p).toBe(true)
      expect(isCorsPath(`${p}/`), `${p}/`).toBe(true)
    }
  })

  it('never matches an admin, manage, or import route', () => {
    for (const p of [
      '/api/v1/admin/games',
      '/api/v1/admin/officials',
      '/api/v1/admin/standings/recompute',
      '/api/v1/admin/schedule/generate',
      '/api/v1/import/commit',
      '/api/v1/import/validate',
      '/api/v1/import/12/undo',
      '/api/admin/erase-user',
      '/admin',
      '/manage/games',
    ]) {
      expect(isCorsPath(p), p).toBe(false)
    }
  })

  it('does not fall back to prefix matching', () => {
    expect(isCorsPath('/api/v1/me')).toBe(false)
    expect(isCorsPath('/api/v1/me/dashboard')).toBe(false)
    expect(isCorsPath('/api/v1/me/card/secret')).toBe(false)
    expect(isCorsPath('/api/v1/member-cards')).toBe(false)
    expect(isCorsPath('/api/v1')).toBe(false)
    expect(isCorsPath('')).toBe(false)
  })
})

describe('resolveCorsOrigin', () => {
  it('echoes an allowlisted origin', () => {
    expect(resolveCorsOrigin(ALLOWED, [ALLOWED])).toBe(ALLOWED)
  })

  it('rejects an origin that is not on the list', () => {
    expect(resolveCorsOrigin('https://evil.example', [ALLOWED])).toBeNull()
    expect(resolveCorsOrigin('https://card.cmba.ca.evil.example', [ALLOWED])).toBeNull()
    expect(resolveCorsOrigin('http://card.cmba.ca', [ALLOWED])).toBeNull()
  })

  it('rejects everything when the allowlist is empty', () => {
    expect(resolveCorsOrigin(ALLOWED, [])).toBeNull()
  })

  it('returns null for a same origin request that sends no Origin', () => {
    expect(resolveCorsOrigin(null, [ALLOWED])).toBeNull()
    expect(resolveCorsOrigin('', [ALLOWED])).toBeNull()
  })
})

describe('corsHeaders', () => {
  it('never emits Access-Control-Allow-Credentials', () => {
    const simple = corsHeaders(ALLOWED)
    const preflight = corsHeaders(ALLOWED, { preflight: true })
    for (const h of [simple, preflight]) {
      expect(Object.keys(h).map((k) => k.toLowerCase())).not.toContain('access-control-allow-credentials')
    }
  })

  it('never emits a wildcard origin', () => {
    expect(corsHeaders(ALLOWED)['Access-Control-Allow-Origin']).toBe(ALLOWED)
    expect(corsHeaders(ALLOWED)['Access-Control-Allow-Origin']).not.toBe('*')
  })

  it('always varies on Origin', () => {
    expect(corsHeaders(ALLOWED).Vary).toBe('Origin')
  })

  it('only negotiates methods and headers on a preflight', () => {
    expect(corsHeaders(ALLOWED)['Access-Control-Allow-Methods']).toBeUndefined()
    const pf = corsHeaders(ALLOWED, { preflight: true })
    expect(pf['Access-Control-Allow-Methods']).toBe(CORS_ALLOWED_METHODS)
    expect(pf['Access-Control-Allow-Headers']).toBe(CORS_ALLOWED_HEADERS)
    expect(pf['Access-Control-Max-Age']).toBe('600')
  })

  it('allows only the methods and headers the standalone needs', () => {
    expect(CORS_ALLOWED_METHODS).toBe('GET, POST, OPTIONS')
    for (const verb of ['PUT', 'PATCH', 'DELETE']) {
      expect(CORS_ALLOWED_METHODS).not.toContain(verb)
    }
    const headers = CORS_ALLOWED_HEADERS.split(',').map((h) => h.trim())
    expect(headers).toContain('authorization')
    expect(headers).toContain('x-device-id')
    expect(headers).toContain('content-type')
    expect(headers).toContain('idempotency-key')
    expect(headers).toHaveLength(4)
  })
})

describe('corsDecision', () => {
  it('allows an allowlisted origin on an allowlisted path', () => {
    const d = corsDecision({ pathname: '/api/v1/me/card', origin: ALLOWED, method: 'GET', env: env(ALLOWED) })
    expect(d.eligible).toBe(true)
    expect(d.headers?.['Access-Control-Allow-Origin']).toBe(ALLOWED)
  })

  it('gives a DISALLOWED origin no allow header', () => {
    const d = corsDecision({ pathname: '/api/v1/me/card', origin: 'https://evil.example', method: 'GET', env: env(ALLOWED) })
    expect(d.eligible).toBe(true)
    expect(d.headers).toBeNull()
  })

  it('gives an admin route no CORS headers even from an allowlisted origin', () => {
    for (const p of ['/api/v1/admin/games', '/api/v1/import/commit', '/api/admin/erase-user']) {
      const d = corsDecision({ pathname: p, origin: ALLOWED, method: 'GET', env: env(ALLOWED) })
      expect(d.eligible, p).toBe(false)
      expect(d.headers, p).toBeNull()
    }
  })

  it('gives an admin PREFLIGHT no CORS headers either', () => {
    const d = corsDecision({ pathname: '/api/v1/admin/games', origin: ALLOWED, method: 'OPTIONS', env: env(ALLOWED) })
    expect(d.eligible).toBe(false)
    expect(d.headers).toBeNull()
  })

  it('answers a preflight on an allowed path with the negotiation headers', () => {
    const d = corsDecision({ pathname: '/api/v1/member-cards/verify', origin: ALLOWED, method: 'OPTIONS', env: env(ALLOWED) })
    expect(d.preflight).toBe(true)
    expect(d.headers?.['Access-Control-Allow-Headers']).toContain('x-device-id')
  })

  it('emits nothing when CARD_APP_ORIGINS is unset', () => {
    const d = corsDecision({ pathname: '/api/v1/me/card', origin: ALLOWED, method: 'GET', env: env(undefined) })
    expect(d.headers).toBeNull()
  })
})
