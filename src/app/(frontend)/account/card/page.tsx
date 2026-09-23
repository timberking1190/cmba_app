import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import QRCode from 'qrcode'
import { ShieldCheck, IdCard, ArrowLeft, CircleCheck, Circle, TriangleAlert, Clock, ExternalLink } from 'lucide-react'

import { getCurrentUser, getPayloadClient } from '@/lib/auth'
import { buildMemberCardView, type RequirementState } from '@/lib/memberCards/cardView'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'My Member Card | CMBA Connect' }

const ROLE_LABEL: Record<string, string> = {
  coach: 'Coach', official: 'Official', league_official: 'League Official',
  participant: 'Participant', club_admin: 'Club Admin', super_admin: 'Super Admin',
}
const roleAccent = (roles: string[]): string =>
  roles.includes('coach') ? 'from-cmba-red/80 to-orange-600/70'
  : roles.includes('official') ? 'from-blue-600/80 to-cyan-600/70'
  : 'from-cmba-grey-dark to-cmba-grey-mid'

/* Sub-label under each credential on the pathway checklist. */
const STATE_LABEL: Record<RequirementState, string> = {
  valid: 'Complete',
  expiring: 'Expiring soon, renew it',
  expired: 'Expired, renew it',
  pending: 'Submitted, awaiting verification',
  missing: 'Not started',
}

export default async function MemberCardPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login?redirect=/account/card')

  const payload = await getPayloadClient()
  /*
   * One source of truth for the card. GET /api/v1/me/card returns exactly this
   * object to the standalone coach Digital ID front end; this page renders it.
   * Nothing about tokens, requirements, or eligibility is decided here.
   */
  const card = await buildMemberCardView(payload, user)

  const eligible = card.status === 'active'
  const qrDataUrl = card.token
    ? await QRCode.toDataURL(card.token, { margin: 1, width: 320, errorCorrectionLevel: 'M' }).catch(() => null)
    : null

  const roles = card.roles
  const name = card.displayName || user.email
  const primaryRole = roles.find((r) => r === 'coach') || roles.find((r) => r === 'official') || roles[0] || 'participant'

  const statusPill = !card.scannable
    ? { text: ROLE_LABEL[primaryRole] ?? primaryRole, cls: 'border-white/20 bg-white/10 text-white' }
    : eligible
      ? { text: 'Active', cls: 'border-status-ok/40 bg-status-ok/15 text-status-ok' }
      : { text: 'Not active', cls: 'border-status-warn/40 bg-status-warn/15 text-status-warn' }

  return (
    <main className="mx-auto max-w-md px-4 py-10">
      <Link href="/account" className="mb-6 inline-flex items-center gap-1.5 text-sm text-cmba-grey-light hover:text-white">
        <ArrowLeft size={16} /> Account
      </Link>

      <div className={`rounded-2xl bg-gradient-to-br ${roleAccent(roles)} p-[1.5px] shadow-2xl`}>
        <div className="rounded-2xl bg-cmba-black/90 p-6 backdrop-blur">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 text-white/90">
              <IdCard size={18} /> <span className="font-mono text-xs uppercase tracking-widest">CMBA+ Member</span>
            </div>
            <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusPill.cls}`}>{statusPill.text}</span>
          </div>

          <div className="mt-6 flex items-center gap-4">
            {card.photoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={card.photoUrl} alt="" className="h-16 w-16 rounded-full border border-white/20 object-cover" />
            ) : (
              <div className="flex h-16 w-16 items-center justify-center rounded-full border border-white/20 bg-white/10 text-xl font-bold text-white">
                {(name || '?').slice(0, 1).toUpperCase()}
              </div>
            )}
            <div>
              <div className="text-lg font-bold text-white">{name}</div>
              <div className="font-mono text-sm text-white/70">{card.memberNumber ?? '—'}</div>
              <div className="text-xs text-white/50">Season {card.season ?? '2026-27'}</div>
            </div>
          </div>

          {!card.scannable ? (
            <div className="mt-6 flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 p-3 text-sm text-white/70">
              <ShieldCheck size={16} /> Photo ID card — no sideline verification applies to this role.
            </div>
          ) : eligible ? (
            qrDataUrl ? (
              <div className="mt-6 rounded-xl bg-white p-4">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={qrDataUrl} alt="Verification QR" className="mx-auto h-56 w-56" />
                <p className="mt-2 text-center text-xs text-cmba-grey-dark">Present at the gym for sideline verification</p>
              </div>
            ) : (
              <div className="mt-6 rounded-xl border border-white/15 bg-white/5 p-4 text-center text-sm text-white/70">
                Verification QR is being set up for your card.
              </div>
            )
          ) : (
            <div className="mt-6 rounded-xl border border-status-warn/30 bg-status-warn/5 p-4">
              <div className="flex items-center gap-2 text-status-warn">
                <TriangleAlert size={16} />
                <span className="text-sm font-semibold">Your card isn&apos;t active yet</span>
              </div>
              <p className="mt-1 text-xs text-white/70">
                A verified member card is issued once your required screening and training are complete
                {card.requirementsRemaining > 0 ? ` — ${card.requirementsRemaining} still needed` : ''}:
              </p>
              <ul className="mt-3 space-y-2.5">
                {card.requirements.map((item) => (
                  <li key={item.id} className="flex items-start gap-2 text-sm">
                    {item.satisfied ? (
                      <CircleCheck size={18} className="mt-0.5 shrink-0 text-status-ok" />
                    ) : item.state === 'pending' ? (
                      <Clock size={18} className="mt-0.5 shrink-0 text-white/60" />
                    ) : item.state === 'missing' ? (
                      <Circle size={18} className="mt-0.5 shrink-0 text-white/40" />
                    ) : (
                      <TriangleAlert size={18} className="mt-0.5 shrink-0 text-status-warn" />
                    )}
                    <div className="min-w-0">
                      <div className={item.satisfied ? 'text-white/50 line-through' : 'text-white'}>{item.name}</div>
                      <div className="text-xs text-white/50">
                        {STATE_LABEL[item.state]}
                        {!item.satisfied && item.actionUrl ? (
                          <>
                            {' · '}
                            <a href={item.actionUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 font-medium text-cmba-red hover:underline">
                              Complete <ExternalLink size={11} />
                            </a>
                          </>
                        ) : null}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs text-white/40">
                Already completed one of these? It can take a short time to verify. Contact CMBA if it doesn&apos;t update.
              </p>
            </div>
          )}
        </div>
      </div>

      <p className="mt-6 text-center text-xs text-cmba-grey-mid">
        Apple Wallet &amp; Google Wallet download are coming soon.
      </p>
    </main>
  )
}
