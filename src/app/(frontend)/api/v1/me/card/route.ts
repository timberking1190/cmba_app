import { NextResponse } from 'next/server'

import { authenticateRequest } from '@/lib/api/auth'
import { getPayloadClient } from '@/lib/auth'
import { buildMemberCardView } from '@/lib/memberCards/cardView'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/*
 * GET /api/v1/me/card - the signed-in member's own Digital ID card.
 *
 * Powers the standalone coach card front end. Returns the display facts, a freshly
 * minted short lived QR token, and the requirement breakdown behind the coach
 * pathway, all built by src/lib/memberCards/cardView.ts (no member card logic is
 * reimplemented here).
 *
 * The security property that matters most: this endpoint takes NO selector. It
 * reads nothing from the query string, the body, or any header other than the
 * Authorization bearer token, and it hands buildMemberCardView the user object that
 * payload.auth() resolved. There is no id, email, or filter a caller could supply
 * to reach another coach's card, and no admin override path either: an admin
 * calling this gets their OWN card, the same as anyone else.
 *
 * Authenticate with `Authorization: JWT <accessToken>`. Cookies are CSRF rejected
 * for headless callers, so a cross-origin caller must use the bearer form.
 */
export async function GET(req: Request) {
  const payload = await getPayloadClient()
  const user = await authenticateRequest(payload, req)
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  const card = await buildMemberCardView(payload, user)
  // The token is minted per request and short lived; never let a proxy or the
  // browser keep a copy of it.
  return NextResponse.json(card, {
    headers: { 'Cache-Control': 'no-store, private' },
  })
}
