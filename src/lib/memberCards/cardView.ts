/*
 * Member Cards - the single card view, shared by the web page and the API.
 *
 * /account/card built this inline as a server component. The standalone coach
 * Digital ID front end needs exactly the same facts over HTTP, so the assembly
 * moved here and both callers read from it. Nothing about tokens, requirements, or
 * scannability is reimplemented: this composes loadRequirementMatrix,
 * evaluateMember, isRoleScannable, tokenExpirySeconds, and mintPassToken.
 *
 * The one rule this module exists to protect: the card is always built for a user
 * the caller has ALREADY been authenticated as. There is no selector argument, so
 * there is no shape of call that returns somebody else's card.
 */
import type { Payload } from 'payload'

import { getActiveSigningKey, isSigningConfigured } from './keys'
import { loadRequirementMatrix, tokenExpirySeconds } from './issuance'
import { signedMemberPhotoUrl } from './photo'
import {
  evaluateMember,
  isRoleScannable,
  requiredCredentialsForRoles,
  type CertStatus,
  type RoleKey,
} from './requirements'
import { mintPassToken } from './token'

/*
 * Per-credential state on the coach pathway.
 *
 * `valid`, `expiring`, `expired`, and `missing` are the four the card renders as a
 * checklist. `pending` is this app's real fourth certification status (uploaded,
 * awaiting an admin's verification); it is surfaced honestly rather than collapsed
 * into `missing` or `expired`, because telling a coach their record check expired
 * when it is actually sitting in a review queue sends them to redo work they
 * already did. It does not satisfy a requirement.
 */
export type RequirementState = 'valid' | 'expiring' | 'expired' | 'pending' | 'missing'

export interface RequirementView {
  /** The certification-type id, stable across renames. */
  id: string
  name: string
  state: RequirementState
  /** True only for `valid` and `expiring`: the credential clears the gate today. */
  satisfied: boolean
  /** ISO date (yyyy-mm-dd) or null when the credential does not expire. */
  expiresOn: string | null
  /** Where the member completes or renews it, when the catalog has a link. */
  actionUrl: string | null
}

/**
 * Overall card status.
 *   active         cleared for the sideline; carries a QR
 *   not_active     scannable role, required credentials incomplete
 *   id_only        role has no gating credentials, so there is nothing to verify
 *   member_inactive account is not active
 *   revoked        the pass itself was revoked
 *   not_issued     no pass record exists yet
 */
export type CardStatus = 'active' | 'not_active' | 'id_only' | 'member_inactive' | 'revoked' | 'not_issued'

export interface MemberCardView {
  memberNumber: string | null
  displayName: string | null
  photoUrl: string | null
  roles: RoleKey[]
  status: CardStatus
  /** True when this member's role carries a verification QR at all (D20). */
  scannable: boolean
  season: string | null
  passSerial: string | null
  /** The QR payload. Null unless the card is active AND signing keys are configured. */
  token: string | null
  tokenExpiresAt: string | null
  /*
   * False when MEMBERCARD_SIGNING_* is not configured. The card data is still
   * returned, exactly as issuance already behaves when keys are missing, so the
   * front end can render the pathway and say the QR is being set up rather than
   * showing an error page.
   */
  signingConfigured: boolean
  requirements: RequirementView[]
  /** Count of requirements not yet satisfied. Zero on an active card. */
  requirementsRemaining: number
}

/** The authenticated caller. Passed in whole; never looked up from a parameter. */
export interface CardSubject {
  id: number | string
  roles?: string[] | null
  status?: string | null
  memberNumber?: string | null
  fullName?: string | null
  preferredName?: string | null
  email?: string | null
  memberPhoto?: unknown
}

type Rel = number | { id: number } | null | undefined
const relId = (r: Rel): number | undefined => (r == null ? undefined : typeof r === 'object' ? r.id : r)

const toISODate = (d: unknown): string | null => {
  if (!d) return null
  const dt = new Date(d as string)
  return Number.isNaN(dt.getTime()) ? null : dt.toISOString().slice(0, 10)
}

/** Map a held certification status onto the pathway state the card renders. */
export function requirementState(held: { status: CertStatus } | undefined): RequirementState {
  if (!held) return 'missing'
  switch (held.status) {
    case 'valid':
      return 'valid'
    case 'expiring':
      return 'expiring'
    case 'expired':
      return 'expired'
    default:
      return 'pending'
  }
}

interface PassDoc {
  serialNumber: string
  status: 'requested' | 'issued' | 'revoked' | 'superseded'
  currentJti?: string | null
  season?: string | null
}

/**
 * Build the whole card for ONE already-authenticated member.
 *
 * `subject` is the caller's own user record. There is deliberately no id, email, or
 * where argument: a route cannot accidentally widen this into a lookup of another
 * member by passing something through.
 */
export async function buildMemberCardView(
  payload: Payload,
  subject: CardSubject,
  opts: { now?: Date; env?: Record<string, string | undefined> } = {},
): Promise<MemberCardView> {
  const now = opts.now ?? new Date()
  const env = opts.env ?? process.env
  const roles = (subject.roles ?? []) as RoleKey[]
  const memberId = subject.id

  const [passRes, matrix, gatingRes, certsRes] = await Promise.all([
    payload.find({
      collection: 'passes',
      where: { member: { equals: memberId } },
      limit: 1,
      depth: 0,
      overrideAccess: true,
    }),
    loadRequirementMatrix(payload),
    payload.find({
      collection: 'certification-types',
      where: { gatesMemberCard: { equals: true } },
      limit: 1000,
      depth: 0,
      overrideAccess: true,
    }),
    payload.find({
      collection: 'certifications',
      where: { user: { equals: memberId } },
      limit: 1000,
      depth: 0,
      overrideAccess: true,
    }),
  ])

  const pass = passRes.docs[0] as PassDoc | undefined
  const scannable = roles.some((r) => isRoleScannable(matrix, r))

  const catalog = new Map<string, { name: string; url: string | null }>(
    (gatingRes.docs as Array<{ id: number | string; name?: string; renewalUrl?: string | null }>).map((t) => [
      String(t.id),
      { name: t.name || 'Required credential', url: t.renewalUrl || null },
    ]),
  )

  const heldDocs = (certsRes.docs as Array<{ type: Rel; status: CertStatus; expiryDate?: string | null }>).map((c) => ({
    key: String(relId(c.type)),
    status: c.status,
    expiresOn: toISODate(c.expiryDate),
  }))

  const isActive = subject.status ? subject.status === 'active' : true
  const outcome = evaluateMember(matrix, { roles, isActive, held: heldDocs, now })

  // Best held record per credential, matching how evaluateMember picks a winner.
  const bestByKey = new Map<string, (typeof heldDocs)[number]>()
  for (const h of heldDocs) if (!bestByKey.has(h.key)) bestByKey.set(h.key, h)

  const missingSet = new Set(outcome.missing)
  const invalidSet = new Set(outcome.expiredOrInvalid)
  const requirements: RequirementView[] = requiredCredentialsForRoles(matrix, roles).map((id) => {
    const meta = catalog.get(id)
    const held = bestByKey.get(id)
    const satisfied = !missingSet.has(id) && !invalidSet.has(id)
    /*
     * evaluateMember also rejects a record whose stored status still says valid or
     * expiring but whose expiry date has passed (the nightly status recompute has
     * not caught up yet). Report that as expired rather than echoing a stale label,
     * so the card and the gym verdict never disagree.
     */
    let state = requirementState(held)
    if (!satisfied && (state === 'valid' || state === 'expiring')) state = 'expired'
    return {
      id,
      name: meta?.name ?? 'Required credential',
      state,
      satisfied,
      expiresOn: held?.expiresOn ?? null,
      actionUrl: meta?.url && /^https?:\/\//.test(meta.url) ? meta.url : null,
    }
  })

  const status: CardStatus = !pass
    ? 'not_issued'
    : pass.status === 'revoked'
      ? 'revoked'
      : outcome.verdict === 'not_scannable'
        ? 'id_only'
        : outcome.verdict === 'member_inactive'
          ? 'member_inactive'
          : outcome.verdict === 'valid' && pass.status === 'issued'
            ? 'active'
            : 'not_active'

  /*
   * Mint the QR only for an ACTIVE card, and only when keys are configured. An
   * incomplete or revoked card never gets a token, so a screenshot of one cannot
   * exist in the first place.
   */
  const signingConfigured = isSigningConfigured(env)
  let token: string | null = null
  let tokenExpiresAt: string | null = null
  if (status === 'active' && pass?.currentJti && signingConfigured) {
    const key = getActiveSigningKey(env)
    if (key) {
      try {
        const exp = tokenExpirySeconds(now, 'wallet')
        token = mintPassToken({
          passSerial: pass.serialNumber,
          jti: pass.currentJti,
          channel: 'wallet',
          kid: key.kid,
          iat: Math.floor(now.getTime() / 1000),
          exp,
          privateKeyPem: key.privateKeyPem,
        })
        tokenExpiresAt = new Date(exp * 1000).toISOString()
      } catch (err) {
        // A malformed signing key must not fail the card. Fall through token-less,
        // exactly as the issuance hook already does, and log for the operator.
        payload.logger.error(
          `[memberCards] card token mint failed for user ${memberId}: ${err instanceof Error ? err.message : String(err)}`,
        )
        token = null
        tokenExpiresAt = null
      }
    }
  }

  return {
    memberNumber: subject.memberNumber ?? null,
    displayName: subject.preferredName || subject.fullName || subject.email || null,
    photoUrl: await signedMemberPhotoUrl(subject.memberPhoto as { filename?: string | null } | null, { env }),
    roles,
    status,
    scannable,
    season: pass?.season ?? null,
    passSerial: pass?.serialNumber ?? null,
    token,
    tokenExpiresAt,
    signingConfigured,
    requirements,
    requirementsRemaining: requirements.filter((r) => !r.satisfied).length,
  }
}
