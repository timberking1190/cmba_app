/*
 * Cross-origin access for the standalone coach Digital ID front end.
 *
 * This app had no CORS layer at all before this: Payload's own `cors` config
 * covers the Payload REST API under /api/[...slug], and nothing covered the
 * hand-written route handlers under /api/v1. A browser app on another origin
 * therefore could not call them.
 *
 * The rules this module enforces, in a child safety credential system:
 *
 *  1. Origins come from CARD_APP_ORIGINS (comma separated). There is no wildcard
 *     and no way to produce one. An unlisted origin gets NO Access-Control-Allow-*
 *     header at all, so the browser blocks the response.
 *  2. Only the handful of paths in CORS_PATHS is eligible. Admin, manage, and
 *     import routes are not in the list and can never emit a CORS header, because
 *     matching is by EXACT path, not by prefix.
 *  3. Access-Control-Allow-Credentials is never sent. The standalone authenticates
 *     with `Authorization: JWT <token>` bearer tokens, not cookies, so credentialed
 *     CORS is not needed, and leaving it off means a stolen origin entry can never
 *     ride the user's session cookie.
 *  4. Vary: Origin is always set on an eligible path so a shared cache cannot serve
 *     one origin's allow header to another origin.
 *
 * Pure functions here; src/proxy.ts does the request/response wiring.
 */

/** Methods the standalone actually uses. No PUT, PATCH, or DELETE cross-origin. */
export const CORS_ALLOWED_METHODS = 'GET, POST, OPTIONS'

/*
 * Request headers the standalone actually sends:
 *   authorization   bearer access token
 *   content-type    JSON bodies and multipart photo upload
 *   x-device-id     scanner device registry (D9)
 *   idempotency-key the shared /api/v1 mutation dedupe header
 */
export const CORS_ALLOWED_HEADERS = 'authorization, content-type, x-device-id, idempotency-key'

/** Preflight cache, seconds. Ten minutes keeps a wrong allowlist from sticking. */
export const CORS_MAX_AGE = '600'

/*
 * The ONLY paths that may answer a cross-origin request. Exact match, no prefixes:
 * a prefix rule on /api/v1 would quietly cover /api/v1/admin/* the day someone adds
 * a route there. Everything absent from this set stays same origin only.
 */
export const CORS_PATHS: ReadonlySet<string> = new Set([
  // Sign in and session lifecycle for the standalone (bearer tokens, not cookies).
  '/api/v1/auth/login',
  '/api/v1/auth/refresh',
  '/api/v1/auth/logout',
  // The coach's own card and their own photo.
  '/api/v1/me/card',
  '/api/v1/me/photo',
  // The scanner.
  '/api/v1/member-cards/verify',
  '/api/v1/member-cards/verify-serial',
])

/**
 * Parse CARD_APP_ORIGINS into an allowlist. Entries are compared to the browser's
 * Origin header, which is always scheme + host + optional port with no trailing
 * slash, so normalize to that shape and drop anything that is not an absolute
 * http(s) origin. A literal '*' is dropped too: there is no wildcard path here.
 */
export function parseAllowedOrigins(raw: string | undefined | null): string[] {
  if (!raw) return []
  const out: string[] = []
  for (const part of raw.split(',')) {
    const value = part.trim()
    if (!value || value === '*') continue
    let url: URL
    try {
      url = new URL(value)
    } catch {
      continue
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') continue
    const normalized = url.origin
    if (normalized === 'null') continue
    if (!out.includes(normalized)) out.push(normalized)
  }
  return out
}

/** True when this exact path is allowed to answer cross-origin requests. */
export function isCorsPath(pathname: string): boolean {
  if (!pathname) return false
  // Next gives a normalized pathname; strip one optional trailing slash so
  // /api/v1/me/card/ is treated as the same route and nothing longer matches.
  const path = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname
  return CORS_PATHS.has(path)
}

/**
 * Echo back the request Origin only when it is on the allowlist. Returns null for
 * a same origin request (no Origin header), an unlisted origin, or an empty
 * allowlist, and null is what the caller turns into "send no CORS headers".
 */
export function resolveCorsOrigin(origin: string | null | undefined, allowed: readonly string[]): string | null {
  if (!origin || allowed.length === 0) return null
  return allowed.includes(origin) ? origin : null
}

/**
 * The response headers for an allowed cross-origin request. `preflight` adds the
 * method/header/max-age negotiation that only an OPTIONS response needs.
 *
 * Note what is NOT here: Access-Control-Allow-Credentials. Adding it would let the
 * standalone send cookies, which is exactly the CSRF surface the bearer token
 * design avoids.
 */
export function corsHeaders(allowOrigin: string, opts: { preflight?: boolean } = {}): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Origin': allowOrigin,
    Vary: 'Origin',
  }
  if (opts.preflight) {
    headers['Access-Control-Allow-Methods'] = CORS_ALLOWED_METHODS
    headers['Access-Control-Allow-Headers'] = CORS_ALLOWED_HEADERS
    headers['Access-Control-Max-Age'] = CORS_MAX_AGE
  }
  return headers
}

/**
 * Everything the proxy needs for one request, in one call. `eligible` says the path
 * is in the allowlist (so Vary: Origin should be set even when the origin is
 * rejected); `headers` is null when no CORS header may be emitted.
 */
export function corsDecision(input: {
  pathname: string
  origin: string | null
  method: string
  env?: Record<string, string | undefined>
}): { eligible: boolean; preflight: boolean; headers: Record<string, string> | null } {
  const env = input.env ?? process.env
  const eligible = isCorsPath(input.pathname)
  const preflight = input.method === 'OPTIONS'
  if (!eligible) return { eligible: false, preflight, headers: null }

  const allowOrigin = resolveCorsOrigin(input.origin, parseAllowedOrigins(env.CARD_APP_ORIGINS))
  if (!allowOrigin) return { eligible: true, preflight, headers: null }
  return { eligible: true, preflight, headers: corsHeaders(allowOrigin, { preflight }) }
}
