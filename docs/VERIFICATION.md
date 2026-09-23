# CMBA Connect — Verification Log

Results of the Verification Gate after each phase. Honest record: what passed,
what is paused, and residual risks.

---

## Phase 0 — Foundation

Date: 2026-06-18 · Branch: `feat/backend`

### 1. Static checks — ✅ ALL GREEN
| Check | Command | Result |
|---|---|---|
| Production build | `npm run build` | ✅ Compiles; 26 routes incl. `/admin/[[...segments]]`, `/api/[...slug]`, `/api/graphql`, `/resources`; all public pages intact |
| Typecheck | `npx tsc --noEmit` | ✅ Clean |
| Lint | `npm run lint` | ✅ No ESLint warnings or errors |
| Payload types current | `npm run generate:types` | ✅ No diff (in sync) |

### 2. Automated tests — ⏳ harness lands in Phase 1
The Vitest + Payload integration + Playwright e2e harness is introduced in
Phase 1 alongside the profile/auth features it covers. For Phase 0 the live API
was exercised manually against the ca-central-1 DB (see §3) — login, token-auth,
and default-deny access control all verified.

### 3. Smoke & migrate & first-admin — ✅ GREEN (live ca-central-1 DB)
Ran against the provisioned Supabase project `cmba-connect` (ca-central-1):
| Step | Result |
|---|---|
| `npm run migrate` (initial) | ✅ Applied; 11 tables created (users, users_roles, users_sessions, media, certificate_files, payload_*) |
| `npm run create-admin` | ✅ Created `admin@cmba.ab.ca` as `super_admin`, status active |
| `GET /` , `/resources`, `/coach/pathway`, `/login` | ✅ 200 |
| `GET /admin` (Payload panel) | ✅ 200 |
| `GET /api/users` (unauthenticated) | ✅ **403** "not allowed" — default deny works |
| `POST /api/users/login` (admin) | ✅ 200, JWT issued, roles `["super_admin"]` |
| `GET /api/users` (with token) | ✅ 200, returns the admin |
| dev server log | ✅ no errors/warnings during smoke |
| Supabase security advisors | ✅ no lints |

### 4. Self-review — ✅
- **Committed secrets:** none. Scan of `src/`, `scripts/`, `next.config.mjs`,
  `vercel.json` found only an example password string inside a usage comment in
  `scripts/create-admin.ts`. `.env` is gitignored and untracked; `.env.example`
  holds placeholders only.
- **Default-deny access control:** Users (self/club-scoped read, admin-only
  roles/verification fields, super-admin create/delete), Media (public read by
  design — images only), CertificateFiles (owner-or-super-admin read; Payload
  access control kept ON; private bucket; `disableLocalStorage`).
- **Canadian region:** Postgres + Storage (two buckets) → Supabase ca-central-1;
  email → SES ca-central-1; compute → Vercel `yul1`. No processor outside Canada
  for personal data. (Region confirmation in provider consoles is an operator
  step — tracked in `docs/processors.md`.)
- **Public certificate exposure:** none — certificate files live in the private
  bucket with Payload access control; never served from a public URL.
- **Wired pages importing static mock progress:** N/A in Phase 0 (page rewiring
  is Phase 1). Public site verified unaffected by the build.

### Database — provisioned via Supabase MCP
Resolved the earlier credential pause: a dedicated **`cmba-connect`** project was
created in **ca-central-1** (ref `pdwautioosstdgbbblxl`) with a least-privilege
`payload_app` DB role. Migrations, first-admin, and the smoke test all ran
against it (§3). Details in `docs/BACKEND_NOTES.md`.

### Residual risks / follow-ups
- Node 24 is newer than Payload's supported runtime; CLI works via ESM but Node
  22 LTS is the safer choice (installed as fallback). See `docs/BACKEND_NOTES.md`.
- Gotcha #2 (`/login` real auth) intentionally deferred to Phase 1.
- **Storage + email creds pending (operator):** Supabase S3 access keys + the two
  buckets, and SES SMTP — uploads and real email won't work until set. Not needed
  for the Phase 0 gate.
- The full Vitest/Playwright **test harness lands in Phase 1**; Phase 0 auth +
  access control were verified manually against the live DB.

### Phase 0 verdict: ✅ GREEN
Static gate (build/typecheck/lint/types) + live-DB gate (migrate, first-admin,
smoke, auth, access control, advisors) all pass. Ready to start Phase 1.

---

## Phase 1 — Profiles, certifications & front-end wiring

Date: 2026-06-18 · Branch: `feat/backend` · DB: `cmba-connect` (ca-central-1)

### 1. Static checks — ✅ GREEN
`npm run build` (compiles; `/account`, `/coach/pathway`, `/guardian/confirm`,
`/api/account/export` dynamic; `/privacy` `/terms` `/guardian-consent` static;
middleware active), `tsc --noEmit` clean, `npm run lint` clean, payload types
current, Phase 1 migration applied to the live DB.

### 2. Live end-to-end gate — ✅ 22/22 PASS (against ca-central-1 DB)
Ran a scripted suite against the running app + live DB:

**Consent (server-enforced):**
- ✅ create without consent → **400 rejected** (front end bypassed)
- ✅ adult account stores `termsVersion` + `privacyVersion` + `acceptedAt`, status active
- ✅ minor (DOB < 18) requires guardian fields + `guardianConsentVersion`; minor
  without them → **400 rejected**
- ✅ minor account is `isMinor` + **pending**; guardian-confirm link **activates** it
- ✅ consent audit: `ConsentRecords` written per sign-off; not user-writable (403)

**RBAC adversarial (default deny):**
- ✅ User A cannot read User B (404); A's user list scoped to self only
- ✅ non-admin cannot self-escalate `roles` (stays `participant`)
- ✅ non-admin cannot set `verifiedBy` (admin-only field ignored)
- ✅ participant cannot read another user's certification (404)
- ✅ admin reads all users; admin verifying a cert flips status `pending → valid`

**Domain / integration:**
- ✅ certification auto-status `pending-verification` on create
- ✅ `/account` (unauth) → **307 redirect** to `/login?redirect=/account` (middleware)
- ✅ `/coach/pathway` renders **real seeded stages** ("Community Coach"), **not** the
  static 60% mock; public when signed out
- ✅ `/privacy` `/terms` `/guardian-consent` render (consent links resolve)

### 3. Self-review — ✅
- No committed secrets; `.env` gitignored. Least-privilege `payload_app` DB role.
- Default-deny access on all new collections; verification/roles fields admin-only;
  certificate files private (owner/super-admin); catalogs public-read only.
- Fixed: consent-record audit insert now joins the parent transaction (`req`),
  so the FK to the new user resolves.

### Phase 1 verdict: ✅ core GREEN — remaining wiring tracked below

**Done:** real `/login` auth + exact consent registration (adult + guardian/minor),
middleware-gated `/account` dashboard (profile edit, compliance banner, cert cards
+ private download, pathway progress, recommended courses, **self-serve data
export**), header/mobile auth state, `/coach/pathway` on real data, guardian
confirm flow, legal pages, full data model + seed.

**Phase 1 remainder — completed in 1c/1d:**
- ✅ `/coach/courses` reads the Courses collection with real completion; `/ref`
  rewired to the seeded official pathway (no DEMO/fake profile); `/athlete` +
  `/parent` signed-in strips. (`/coach`, `/coach/clinics`, `/ref/quick-ref`,
  `/ref/signals` are reference/resource pages with no mock progress.)
- ✅ Vitest domain suite (`npm test`): 18 tests — cert status transitions, date
  math, age gate, reminder selection. (Playwright browser e2e still optional —
  the live scripted suites cover the same flows.)

---

## Phase 2 — Admin & compliance automation (partial)

Date: 2026-06-18 · Branch: `feat/backend`

### Delivered + verified
- **Training/admin management** = the Payload admin panel (`/admin`):
  CertificationTypes / Courses / Pathways CRUD, user directory + filters, and
  certification verification (admin-only fields) — all live already.
- **Expiry-reminder cron** `/api/cron/certification-reminders` (daily): refreshes
  cached status + emails at 60/30/7/lapsed, **no PII** in body.
- **Retention-review cron** `/api/cron/retention-review` (weekly): flags inactive
  accounts (no auto-delete).
- **IncidentLog** collection + **breach runbook** (README) + **Privacy Officer**
  in **SiteSettings** global.
- **Admin erasure** `/api/admin/erase-user`: legal-hold check; removes certs +
  private files (DB + Storage) + consent records + the account.

**Live gate (ca-central-1):** cron rejects missing/bad secret (401) + fails closed
without `CRON_SECRET`; runs + returns a summary with the correct secret; erasure
rejects unauthenticated + non-admin (403), refuses under legal hold (409),
succeeds for super-admin and the user is gone (404). Migration applied; build /
typecheck / lint / 18 unit tests green.

### Consent audit view — ✅ added (Phase 2b)
Super-admin-gated page `/compliance/consent-audit` lists every account with its
accepted Terms/Privacy/Guardian versions + date, and flags any account missing a
**current** sign-off (outdated version or never accepted). Linked from `/account`
for admins; middleware-gated. Live-verified: no-session → /login; super-admin →
200 + renders the table; non-super → redirected to /account.

**Cookie-auth + CSRF confirmation (important):** server-side cookie auth
(`payload.auth`) was proven working — `/account` renders 200 for a signed-in
user. Payload auto-adds the serverURL to the CSRF allowlist and the cookie is
only honoured with a browser `Sec-Fetch-Site`/`Origin` (which real browsers
always send). Headless clients without those are correctly rejected — this is
CSRF protection, not a bug. Bearer (`Authorization: JWT`) auth is unaffected.

### Compliance dashboard — ✅ added (Phase 2c)
`/compliance/dashboard` (admins): lists certifications expiring within 60 days or
lapsed, with renewal links and lapsed/expiring counts. Super admins see all
members; **club admins are scoped to their own club**. Status recomputed live.
Linked from `/account`. Live-verified 5/5: creates an expiring cert → appears for
super-admin; no-session → /login; non-admin → /account.

### Remaining Phase 2
- (none essential) — club-admin scoping is handled in the dashboard; deeper
  club-admin cert-list read-scoping on the raw collection is optional polish.

---

## Phase 3 — Website CMS

Date: 2026-06-18 · Branch: `feat/backend` · DB: `cmba-connect` (ca-central-1)

### Delivered
- **Pages** collection: block-based `layout`, drafts + version history + autosave,
  SEO group, unique slug, and **Live Preview** (admin `livePreview.url` + a
  client `PageRenderer` using `useLivePreview` for in-iframe live updates).
- **Block library** (`src/blocks/config.ts`) → **`RenderBlocks`** (on-brand):
  hero, richText (lexical), statsGrid, faq, cta, image, embed (e.g. TeamLinkt).
- **Catch-all `/[slug]`** route renders published pages (+ draft mode for
  preview) — admins create pages **without code**. Existing static routes take
  precedence; unknown slugs 404.
- **Announcements** collection + a live homepage strip (client-fetched so the
  homepage stays static); **legal docs published as CMS pages** (markdown→lexical
  seed) with `/privacy` `/terms` `/guardian-consent` rendering the CMS version and
  falling back to the built-in static content; legal links added to the footer.
- **Globals:** SiteSettings (Privacy Officer + contact), HeaderNav, FooterNav
  (editable in admin). Seed populates site settings, nav, an announcement, the
  three legal pages, and a sample `/about` page.

### Live gate (ca-central-1) — ✅ 9/9
`/about` renders hero+stats+cta from CMS via the catch-all; `/privacy` renders the
CMS-backed legal page (with policy body); announcements API returns the published
seed; unknown slug → 404; `/rules` (static) still wins; homepage 200. Migration
applied; build / typecheck / lint / 18 unit tests green; Supabase advisors clean.

### Remaining (content migration, not engineering)
- Re-authoring the existing bespoke homepage / FAQ / contact / hub pages as CMS
  block pages is now a content task (the block library + renderer + catch-all
  exist). The complex app pages (rules engine, schedule) intentionally stay in
  code per the architecture, and can embed CMS blocks via the EmbedBlock.

---

## Production deploy — ✅ LIVE

Date: 2026-06-19 · `main` @ merge `b3c8f5f` · https://cmbaplatform.vercel.app (region `yul1`)

PR #1 merged to `main`; Vercel production deploy **READY**. Required env vars set
in Vercel (Production + Preview): `PAYLOAD_SECRET`, `DATABASE_URL` (Supabase
**session pooler** `aws-1-ca-central-1:5432` for serverless), `NEXT_PUBLIC_SERVER_URL`,
`CRON_SECRET`, `EMAIL_FROM`. (Two earlier preview builds had failed — fixed:
missing `@payloadcms/live-preview-react` in package.json, and `/athlete`+`/parent`
hitting the DB during static generation; both resolved.)

**Live prod smoke — 12/12:** `/`, `/coach/managing-the-moment`, `/leadership`,
`/spring-league`, `/summer-camps`, `/rules`, `/resources` all 200; DB-connected
(`/api/globals/policy-versions`); `/admin` reachable; unauth `/api/users` → 403;
admin login (auth + DB) works; CMS catch-all `/about` renders.

**Still operator-only (don't function until set):** Supabase **S3 keys + buckets**
(uploads) and **AWS SES** creds (real email). Everything else is live.

## Old-site link recreation — ✅ no `cmba.ab.ca` content/form links remain
Recreated natively: `/coach/managing-the-moment`, `/leadership` (board), and CMS
pages `/spring-league`, `/summer-camps`, `/women-in-coaching`, `/key-dates`,
`/meeting-minutes`. Repointed forfeit/SCC code/SCC report DB → `/rules` (native),
board/calendar/minutes → native pages, and `/game-report` is now a **native form**
(GameReports collection). Remaining `cmba.ab.ca` refs are only the league email,
a Google-Sites drills link, and RAMP document hosts (not the old CMS).

---

# Stage B - Scheduling, Scores, Standings, Officials

Authoritative build blueprint: `docs/SCHEDULING_BUILD_PLAN.md` (synthesized from a
multi-lens design pass and folding in all 41 adversarial red-team findings).
Feature comparison: `docs/FEATURE_GAP_ANALYSIS.md`.

## Phase B0 - Foundations + auth + idempotency

Date: 2026-06-25 · Branch: `feat/backend` · DB: `cmba-connect` (ca-central-1)

### Delivered
- 12 new collections with explicit default-deny access and field-level locks:
  Seasons (standingsConfig + immutable seasonSeed, both super-admin locked),
  Divisions (canonical fullPath + displayLabel), Teams (club-admin scoped, club
  and division update-locked), Venues, Courts (separate so conflict checks key on
  a stable court id), TeamMemberships (the verified-rep gate: self-claim lands
  unverified, verified/role/user admin-locked), StandingsCache (derived, user
  write denied), ImportBatches, AuditLog (append-only), IdempotencyKeys,
  RefreshTokens, RateLimitHits (the last three fully sealed, system-only).
- SiteSettings gains a schedulingAdmin group (the unsuppressable contested
  escalation address; update stays super-admin only). Users gains a
  notificationPrefs.gameReminders opt-out.
- Front end (one PR): GameStatus extended to the full 7-state union; StatusChip
  rewritten as an exhaustive switch with a `never` guard so a missing chip is a
  compile error; filterUpcoming/filterResults updated to categorize all 7 states;
  StandingRow gains a server-assigned `rank`.
- Service infrastructure: src/lib/api/idempotency.ts (pure decide + stable hash +
  server withIdempotency, fail-closed 503), src/lib/api/auth.ts (token auth +
  net-new rotate-on-use refresh with reuse-detection family revoke), and
  src/lib/rateLimit.ts (durable, serverless-safe, fail-open).

### 1. Static checks - GREEN
| Check | Result |
|---|---|
| `npm run build` | Compiles; all existing routes intact; public site unaffected |
| `npx tsc --noEmit` | Clean |
| `npm run lint` | No ESLint warnings or errors |
| `npm run generate:types` | Regenerated; all 12 collections valid |

### 2. Automated tests - 68/68 PASS (50 new)
- Authorization-contract layer (build plan section 12): every B0 collection access
  fn and field-lock asserted per role. Proven: a participant cannot read another
  user's membership (scoped Where), cannot self-verify (verified/role/user locked),
  cannot write Seasons/Divisions/Venues/Courts; a club admin is scoped to their own
  club for Teams and cannot move a team's division/club; the three system
  collections deny all four ops to everyone; AuditLog denies create/update/delete to
  all and its hooks THROW on update and delete even via overrideAccess; a structural
  test asserts all four access ops are defined on every new collection.
- idempotency: run/replay/403-different-user/409-different-body; hash is
  key-order-independent and path/body-sensitive.
- auth refresh: rotate/reuse-detected/expired/invalid; hashToken never returns
  plaintext; tokens are unique.
- rate limit threshold; schedule status partition (all 7 statuses land in exactly
  one of upcoming/results/neither, cancelled in neither).

### 3. Migration + composite-index inspection - GREEN
- `migrate:create` then `migrate` applied `20260625_063707_stageb0_scheduling_foundation`
  to the live ca-central-1 DB (269ms). Purely additive: 14 new tables, plus fast
  nullable/defaulted columns on users and site_settings; no drops in up().
- SQL inspection confirmed all 7 unique indexes are real `CREATE UNIQUE INDEX`:
  divisions(season,fullPath), teams(division,name), venues(name), courts(venue,name),
  team_memberships(user,team), standings_cache(division), idempotency_keys(key,scope).
- Verified on the live DB via Supabase: 12 tables present, 6 named composite/unique
  indexes unique, site_settings + users columns added.

### 4. Live smoke (built app, ca-central-1) - GREEN
`/`, `/standings`, `/admin` -> 200 (public site intact); `/api/seasons`,
`/api/teams` -> 200 (public reference reads); `/api/team-memberships`,
`/api/idempotency-keys`, `/api/audit-log` -> 403 (default-deny / sealed / admin-only
hold over real HTTP). No server errors.

### Residual / follow-ups
- The full report/confirm/standings flows, the private-photo EXIF strip, and the
  /api/v1 routes land in B1 and B2 with their adversarial integration tests.
- SES SMTP still not provisioned: contested and assignment emails will use the dev
  jsonTransport (no real send) until SES_SMTP_* is set. Tracked for the operator.

### Phase B0 verdict: GREEN
Static + 68 tests + additive migration on live ca-central-1 + live default-deny
smoke all pass. Public site unaffected. Ready for B1.

## Phase B1 - Pure core, Games, state machine, standings

Date: 2026-06-25 · Branch: `feat/backend` · DB: `cmba-connect` (ca-central-1)

### Delivered
- Pure, I/O-free, fully unit-tested core (all in src/lib, injectable inputs):
  - gameStateMachine: canTransition table, isFinalized, effectsOf (recompute on
    entering AND leaving final), nextStatusForReport (dual entry), and the
    security checks checkActorMayReport / checkActorMayConfirm (opposing-derived,
    not-own-report, not-dual-membership).
  - standings/computeStandings: mercy/diff cap, forfeit W/L/GP accounting incl
    double_forfeit and no_contest, includeForfeits=false, byes, head-to-head with
    the precise "every pair played AND strictly distinct or skip" rule, the
    absolute (seasonSeed, teamId) final tiebreaker, streak/lastFive, and a stable
    inputs hash. Output rows carry a server-assigned integer rank.
  - conflicts/detect: venue+court / team / official double-booking (blocking) and
    official over-max / ramp-below (warnings); byes excluded; deterministic order.
  - roundRobin/generate: circle method with a bye sentinel filtered before any
    swap, single and double, plus blackout-aware slot assignment.
  - csvImport/parse + validate: header-exact CSV with quoted commas and a BOM,
    and per-kind validators (errors and warnings) using injected lookup maps.
- Games collection: the central entity with the intentional public-read exception
  (anonymous sees published only; a verified rep additionally sees their team's
  drafts; resolved async from verified memberships), the 7-state status + draft or
  published axis, version (optimistic lock), append-only changeLog, the forfeit
  group with outcome, and field locks where a finalized game's scores and status
  are super-admin only.
- games/service: the only writer of game status and scores. transitionGame is a
  conditional update guarded on version AND status (the single finalize
  serialization point); adminOverride, applyForfeit, setPublishState all write the
  AuditLog and recompute on the final edge.
- standings/index: recomputeDivision (published final and forfeit games only,
  pinned sort, no-op when the inputs hash is unchanged) and getDivision/League
  standings.
- cmbaSchedule replaces the teamlinkt data layer (same Game and StandingRow shapes)
  with a FEATURE_LEGACY_TEAMLINKT fallback so the public pages never go blank
  before a season is seeded. StatusChip is exhaustive; StandingsTable renders the
  server rank via orderStandingsForDisplay (sortStandings kept only for legacy
  rows). /schedule and /standings now read our data first.

### 1. Static checks - GREEN
build, `tsc --noEmit`, lint, and `generate:types` all clean.

### 2. Automated tests - 134/134 PASS (66 new this phase)
state machine (transitions, dual entry, the three actor checks); standings
(mercy cap, forfeit + double_forfeit + no_contest + includeForfeits=false, byes,
the rock-paper-scissors H2H cycle falls through without looping, the unbalanced
H2H skip, idempotency under shuffled input with identical rows + streak + hash,
winPct never NaN, the deterministic seed tiebreaker); conflicts (each
double-booking kind, buffer window, byes excluded, candidate-vs-published);
generator (even N, odd N double has no sentinel leak and exactly 2 byes per team,
blackout avoidance); CSV (quoted commas, kind detection, every games and teams
error and warning); standings display ordering preserves server rank.

### 3. Migration - GREEN (additive on live ca-central-1)
`20260625_070400_stageb1_games` applied (146ms): games + games_change_log +
games_period_scores, with the 7-value status enum; no drops in up().

### 4. Live integration smoke (Local API, ca-central-1) - 6/6 GREEN
scripts/smoke-b1.ts (npm run smoke:b1) creates a transient active season, two
teams, and two published final games, runs recomputeDivision, and asserts: the
season seed is auto-assigned; the cache has two ranked rows; the team that won
twice is rank 1 with 4 points; the other is rank 2 with 0; the published-games
query returns both; and after an admin cancels one final game and recomputes, the
game DROPS from standings (recompute on LEAVING the final set, red-team finding
14). All temporary records are deleted afterward, so production stays clean.

### 5. Live HTTP smoke (built app) - GREEN
`/`, `/calendar`, `/standings`, `/admin` -> 200 (public site intact, now reading
cmbaSchedule with the legacy fallback); `/api/games` (anon) -> 200 with zero docs
(published-only, no draft leakage); `/api/standings-cache` -> 200. No server errors.

### Note on server-only
standings/index and games/service dropped the `server-only` guard so operator
scripts (seed, smoke) can call them via the Local API; they are internal server
modules imported only by routes, crons, and scripts, never by a client component.
The page-facing data layer (cmbaSchedule, teamlinkt) keeps `server-only`.

### Residual / follow-ups
- recomputeDivision is exercised live by the smoke; the full rep report -> opposing
  confirm -> final -> recompute -> standings path lands in B2 with its adversarial
  integration tests.
- The public pages still show the TeamLinkt fallback until a season is seeded; the
  cutover (FEATURE_LEGACY_TEAMLINKT=false) and the non-blank gate are in B4.

### Phase B1 verdict: GREEN
Static + 134 tests + additive Games migration on live ca-central-1 + a 6-check
live recompute integration smoke + HTTP smoke all pass. Public site unaffected.
Ready for B2.

## Phase B2 - Verified reporting, confirmation, contested flow, private photos

Date: 2026-06-25 · Branch: `feat/backend` · DB: `cmba-connect` (ca-central-1)

### Delivered
- Collections: ScoreReports (verified-rep gate in beforeChange), Confirmations
  (four-rule opposing-rep gate), Disputes (contested + unsuppressable escalation),
  ScoresheetFiles (private youth photos), IncidentFiles (admin-only private). Both
  photo collections are in the private bucket with Payload access ON.
- Orchestration: src/lib/games/reporting.ts (reconcile-with-retry dual entry,
  finalize-on-confirm, dispute-on-mismatch), all threading the hook req so nested
  writes join the parent transaction; emailEvents (report request, contested,
  schedule change, assignment) with NO PII.
- API: /api/v1/games/:id/report, /confirm, /dispute, and the shared multipart
  /api/v1/uploads/scoresheet, with token auth, Idempotency-Key, rate limiting, and
  safe error mapping. Account erasure now also cascades scoresheet + incident files.

### 1. Static checks - GREEN
build, `tsc --noEmit`, lint, `generate:types` clean.

### 2. Automated tests - 138/138 PASS (4 new: EXIF strip + rejections)

### 3. Migrations - GREEN (additive on live ca-central-1)
`stageb2_reporting` (6 tables: confirmations, disputes, incident_files,
score_reports + period_scores, scoresheet_files; both composite uniques) and
`stageb2_fixes` (scoresheet game NOT NULL).

### 4. Adversarial integration smoke - 24/24 GREEN (npm run smoke:b2)
Builds a season with two teams and six users (two reps, a stranger, a
dual-membership user, a club admin, a super admin) and asserts at runtime against
the live DB: non-rep rejected by the hook even on a direct create; rep cannot
report for the wrong team; a side cannot stack a second report (unique index); the
reporter cannot self-confirm; a dual-membership user is routed to an admin; a
stranger cannot confirm; opposing confirm finalizes and recomputes standings; a
report on a finalized game is rejected (status gate); a club admin with no
membership cannot report (no admin bypass); dual-entry mismatch goes contested with
a dispute and the scheduling-admin snapshot; dual-entry match auto-finalizes; a
club admin cannot change a finalized score but a super admin can; the STORED
scoresheet bytes (read back from the S3 bucket) have NO EXIF; a stranger cannot read
a scoresheet photo but the opposing rep can; a rep cannot attach a scoresheet to a
game they are not on; the audit log is append-only even via overrideAccess.

### 5. Red-team pass - 13 findings, all material ones fixed
A four-lens adversarial workflow reviewed the diff and found 1 critical, 4 high, 5
medium, 3 low. Fixed and re-verified:
- CRITICAL: EXIF strip ran in beforeChange, AFTER Payload's generateFileData
  captured the stored buffer, so it never reached the bucket. Moved to a
  beforeOperation hook (runs before the buffer is captured) plus a guaranteed strip
  in the upload route; proven by reading the stored S3 bytes in the smoke.
- HIGH: club_admin bypassed the rep gate on any league game (admin branch used
  isAnyAdmin). Restricted the bypass to super_admin; club admins use the override
  route (B4), scoped to their club.
- HIGH: dual-entry write-skew left a game stuck at reported with a hidden mismatch.
  Rewrote reporting as a reconcile-with-retry over committed state via the
  conditional version+status transition.
- HIGH: a dispute could revert a finalized game (unconditional update). Made the
  contested transition a conditional update guarded on version + status in
  (scheduled, reported); the escalation still always sends.
- MEDIUM/LOW: forced identity fields (submittedBy/raisedBy/confirmingUser) always;
  added game-status preconditions on report/confirm/dispute; validated a referenced
  scoresheet belongs to the same game; required the scoresheet game backref;
  deduped open disputes per game; Content-Length DoS guard on the upload route;
  safe client error mapping (only intentional APIError messages pass through).
- Accepted residuals (documented): idempotency-key write is not in the same
  transaction as the work, but the composite unique indexes are the authoritative
  double-count backstop for report and confirm, and disputes are deduped; the rate
  limiter fails open on an infra blip (a soft DoS guard; the security-critical
  actions are backstopped by the unique indexes and auth).

### Note on SES
SES is still not provisioned, so report-request and contested-escalation emails use
the dev jsonTransport (no real delivery) until SES_SMTP_* is set. The code path,
recipients, and no-PII bodies are exercised; only delivery is pending the operator.

### Phase B2 verdict: GREEN
Static + 138 tests + two additive migrations on live ca-central-1 + a 24-check
adversarial integration smoke + a folded-in red-team pass all green. Public site
unaffected. Ready for B3.

## Phase B3 - CSV import, schedule generator, officials, admin consoles

Date: 2026-06-25 · Branch: `feat/backend` · DB: `cmba-connect` (ca-central-1)

### Delivered
- Collections: Officials (admin-managed, linked-user readable), GameOfficials
  (own-assignment readable, audited + emailed, unique game+official).
- Import service: pure validators (B1) + a DB lookup builder, a dry-run preview
  (validate + conflict detection), and a pending-first, single-transaction commit
  with an undo window. CSV date+time are converted from America/Edmonton to UTC
  (DST handled and unit-tested).
- API: /api/v1/import/validate, /import/commit (Idempotency-Key), /import/:id/undo;
  /api/v1/admin/schedule/generate (round robin + slot assignment + conflict
  preview, optional commit); /api/v1/admin/games/:id/officials (assign with
  double-booking block and over-max / ramp warnings, emails the official);
  /api/v1/admin/games/:id/override (the only finalized-game edit path; super admin
  for finalized games, club admin scoped to their own club, reason required).
- Admin consoles under /manage (kept off /admin, the Payload SPA): /manage hub,
  /manage/import (the three-step screen with template downloads, validate, the
  errors/warnings/conflicts preview, the acknowledge gate, draft-or-publish, and
  undo), /manage/schedule (publish + override), /manage/contested (the contested
  queue + awaiting-confirmation list), /manage/officials (the assigning screen).
  All gated by middleware + an in-page isAnyAdmin check.

### 1. Static + tests - GREEN
build, typecheck, lint, types clean; 141 unit tests pass (3 new: the Edmonton to
UTC conversion in winter MST and summer MDT).

### 2. Migration - GREEN (additive on live ca-central-1)
`stageb3_officials` (officials, game_officials; composite unique game+official).

### 3. Integration smoke - 14/14 GREEN (npm run smoke:b3)
Imports the four REAL shipped templates (public/templates) end to end against the
live DB: Teams (4 + clubs created on approval), Venues (venues + auto courts),
Officials (3), Games (3, with the past-date warnings acknowledged, draft, plus the
referee assignments from the optional columns). Then: the draft games are not
public; undo removes the whole games batch; a published re-import makes them
public; an admin override finalizes a game with a score and recomputes standings.

### Notes
- Admin scheduling consoles live under /manage, not /admin/import, to avoid the
  Payload admin SPA route collision (the BUILD_PROMPT gotcha 1).
- The generator and officials emails use the dev jsonTransport until SES is set.

### Phase B3 verdict: GREEN
Static + 141 tests + an additive migration on live ca-central-1 + a 14-check
import/generator/override integration smoke all green. Public site unaffected.
Ready for B4.

## Phase B4 - Public/rep front end and the /api/v1 surface

Date: 2026-06-25 · Branch: `feat/backend` · DB: `cmba-connect` (ca-central-1)

### Delivered
- Token auth for the native apps: /api/v1/auth/login (issues an access JWT + a
  rotating refresh token), /auth/refresh (rotates with reuse detection and mints a
  fresh session-bound access token), /auth/logout (revokes the family). Users gain
  a pushDevices array and /api/v1/devices to register tokens.
- Read API: /api/v1/config (soft min-version, no PII), /api/v1/games (cursor
  paginated, published for anonymous, team drafts for a verified rep),
  /api/v1/games/:id (404 not 403 for a non-participant draft), /api/v1/standings
  (precomputed cache + legend), /api/v1/me/dashboard, /api/v1/me/assignments.
- Web: a rep dashboard at /rep (report scores, confirm the opposing report with the
  photo, request a review) fed by the same data function as the native endpoint;
  /score-login now routes a signed-in user to /rep and a signed-out user to sign in
  (the TeamLinkt deep-link is gone); a plain-language standings legend on /standings.
- docs/API.md documents the full v1 surface, the token + Idempotency-Key contract,
  the error ladder, and cursor pagination.

### 1. Static + tests - GREEN
build, typecheck, lint, types clean; 141 tests still pass.

### 2. Migration - GREEN (additive on live ca-central-1)
`stageb4_push_devices` (users_push_devices). The session model was kept ON (no
destructive sessions drop); the refresh route creates a session and mints a
session-bound token.

### 3. HTTP token-lifecycle smoke - 8/8 GREEN (built app)
login returns an access + refresh token; the JWT authenticates /me/dashboard (200);
no auth is 401; /config, /games, /standings are public 200; refresh returns a NEW
access token AND a rotated refresh token; the new access token authenticates 200
(proving the mint-with-session path); reusing the OLD refresh token is 401 (reuse
detection revokes the family). No server errors.

### Note on the public cutover
The public /schedule and /standings already read our data (B1) with the
FEATURE_LEGACY_TEAMLINKT fallback, so they never go blank pre-seed. Flipping the
flag to false (the full cutover) is an operator step once a real season is imported.

### Phase B4 verdict: GREEN
Static + 141 tests + an additive migration + an 8-check token-lifecycle HTTP smoke
all green. Public site unaffected. Ready for B5.

## Phase B5 - Brackets, ICS, announcements, incidents, scaffolds, crons

Date: 2026-06-25 · Branch: `feat/backend` · DB: `cmba-connect` (ca-central-1)

### Delivered
- Playoff brackets: PlayoffBrackets + BracketSeries, a pure single-elimination
  generator (seeded by rank, byes for the top seeds, unit-tested), a seed service
  that freezes the standings order, advancement that sets the winner and wires it
  forward when a bracket game finals, the seed + read API, and a public
  /bracket/[divisionId] page.
- ICS calendar feeds: a pure builder (RFC 5545 with DTSTAMP + embedded VTIMEZONE)
  and an unguessable HMAC capability token; /api/v1/ics/:scope/:token.ics serves
  division and league feeds live, team feeds behind FEATURE_TEAM_ICS.
- Targeted announcements: /api/v1/announcements/targeted sends one single-recipient
  email per verified rep of a division or team, suppressing the general-updates
  opt-out and deduping by email.
- GameIncidents (admin-only, the filer must be a verified rep, assigned official,
  or admin; attachment in the admin-only IncidentFiles bucket).
- Scaffolds (model only, admin-only read, feature-gated per the youth-leak note):
  Sanctions, Availability, PlayerStats.
- Crons (vercel.json, yul1): score-reminders (report nudge, confirm nudge,
  contested escalation to super admins), standings-nightly (self-heals the cache on
  drift), ttl-sweep (idempotency + rate-limit rows over 24h). Bracket advancement is
  wired into the finalize path.

### 1. Static + tests - GREEN
build, typecheck, lint, types clean; 146 unit tests (5 new: the bracket generator
and the ICS builder + token).

### 2. Migration - GREEN (additive on live ca-central-1)
`stageb5_brackets_incidents_scaffolds` (playoff_brackets, bracket_series,
game_incidents, sanctions, availability + composite unique, player_stats).

### 3. Integration smoke - 8/8 GREEN (npm run smoke:b5)
Four-team division with final games -> ranked standings -> seed a single-elim
bracket (2 round-1 series + a final, seeded by rank) -> finalize a round-1 game ->
the winner advances and is wired into the final -> a stranger cannot file a game
incident but an admin can.

## Stage B final gate - GREEN

Re-ran the whole module to confirm no regressions:
- 146 unit tests pass.
- All four live integration smokes pass with 52 adversarial checks total:
  smoke:b1 (6, recompute both directions), smoke:b2 (24, the full reporting and
  private-photo attack matrix including the stored-bytes EXIF proof), smoke:b3 (14,
  the import and override pipeline on the real templates), smoke:b5 (8, brackets and
  incidents).
- build, typecheck, lint clean; five additive migrations applied to live
  ca-central-1; the public site is unaffected throughout.

## Definition of Done (Stage B)

- The scheduling, scores, standings, and officials module is built and connected:
  this app is the source of truth, with TeamLinkt kept only for the one-time CSV
  import and registration deep-links (behind FEATURE_LEGACY_TEAMLINKT so the public
  pages never go blank pre-seed).
- A working CSV import path (four real templates) with a dry-run preview, conflict
  detection, an acknowledge gate, a single-transaction commit, and undo; plus a
  round-robin generator.
- Verified team-rep score reporting with a safe, private, EXIF-stripped scoresheet
  photo; opposing confirmation; dual-entry match and mismatch; the contested flow
  that emails the scheduling admin; auto-updating standings with configurable
  tiebreakers and the mercy cap; team stats; and the officials roster + assigning.
- The adversarial matrix passes as live integration tests (the red-team findings,
  including the critical EXIF leak, were fixed and proven).
- API-first: /api/v1 is documented (docs/API.md) with token auth (Authorization:
  JWT), a refresh flow with reuse detection, and Idempotency-Key on writes; logic is
  in services and pure libs; shared types are generated; a device push-token field
  exists; media upload is one shared endpoint.
- Youth data is private and Canadian resident (Supabase Postgres + Storage
  ca-central-1, SES ca-central-1, Vercel yul1); every account still has a recorded,
  server-enforced consent sign-off (Stage A); append-only AuditLog.
- Docs: docs/SCHEDULING_BUILD_PLAN.md, docs/FEATURE_GAP_ANALYSIS.md, docs/API.md,
  docs/SEASON_GUIDE.md, and this verification log.

### What the operator must still provision
- AWS SES (ca-central-1) SMTP: SES_SMTP_HOST/PORT/USER/PASS and a verified
  EMAIL_FROM. Until then, report requests, contested escalations, and official
  assignment emails are logged but not delivered (dev jsonTransport).
- Set the scheduling admin email in Site Settings (the contested escalation target).
- Decide FEATURE_TEAM_ICS (team-level calendar feeds) and the source-of-truth
  cutover (FEATURE_LEGACY_TEAMLINKT=false) once a real season is imported.
- Storage and DB are already provisioned (ca-central-1); CRON_SECRET is set so the
  new crons run.

### Phase B5 verdict: GREEN. Stage B complete.

---

# Stage C — Security hardening

## Verification pass (ratify Stage A + B against spec; no rebuild)

Run 2026-06-29 on branch feat/backend before any Stage C work:

- Unit + integration tests: 146/146 passing (17 files) via `npm test`.
- Typecheck: `npx tsc --noEmit` clean.
- Lint: `npm run lint` clean.
- Production build: `npm run build` exit 0 (static + dynamic routes generate).

Gotchas confirmed handled: /admin is Payload (src/app/(payload)/admin) with the old
static directory moved to /resources; /login is real Payload email/password auth
with consent-gated registration and login hardening. Source-of-truth decision is
implemented (native pipeline queried first; FEATURE_LEGACY_TEAMLINKT defaults on
until a season is seeded). FEATURE_GAP_ANALYSIS.md already benchmarks all five
competitors. Verdict: Stage A + Stage B RATIFIED.

## Phase S0 — Baseline hardening

### 1. Static checks
- Tests: 165/165 passing (added headers + botChallenge suites). `npm test`.
- Typecheck clean; lint clean; production build exit 0.
- Secret scanning: gitleaks configured in CI (.github/workflows/security.yml,
  .gitleaks.toml). `.env` is gitignored and untracked; only `.env.example` is in
  the repo (verified `git ls-files`). Dependency audit + Semgrep SAST gate in CI.

### 2. Security tests + real-response header checks
Server started from the production build; headers observed with curl:
- CSP present on every HTML route with the locked directives: `default-src 'self'`,
  `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`,
  `frame-ancestors 'self'` (self required for Payload Live Preview; cross-origin
  framing denied), allowlisted img/connect/font/media (Supabase ca-central-1 only)
  and frame-src (TeamLinkt + YouTube + Google Docs/Drive + RAMP only), report-uri
  /api/csp-report, upgrade-insecure-requests.
- script-src strategy = compatible (`'self' 'unsafe-inline'`) by default. The gate
  caught that a nonce + strict-dynamic policy would block Next's un-nonced inline
  bootstrap scripts on statically rendered pages; the strict-nonce strategy is
  implemented and gated behind CSP_STRICT_SCRIPTS for the S2 dynamic-rendering
  upgrade (see docs/SECURITY.md). Documented residual.
- Enforced on all routes: HSTS (max-age 63072000; includeSubDomains; preload),
  X-Content-Type-Options nosniff, X-Frame-Options SAMEORIGIN, Referrer-Policy
  strict-origin-when-cross-origin, Permissions-Policy (camera/mic/geo/usb/etc.
  disabled), Cross-Origin-Opener-Policy same-origin.
- Page serving unaffected: /, /game-report, /standings, /schedule, /rules, /faq,
  /admin, /.well-known/security.txt all return 200 with the policy in place.
- /api/csp-report returns 204 and logs a scrubbed summary; security.txt served as
  text/plain.
- Form abuse defense (game-report): honeypot + per-IP (5/10min) + global (60/10min)
  durable rate limit + optional Cloudflare Turnstile (fail-closed when enabled),
  with IP stored only as an HMAC hash. Unit-tested in
  src/lib/security/__tests__/botChallenge.test.ts.
- CORS + CSRF locked to known origins in src/payload.config.ts (no wildcard with
  credentials; native apps use bearer tokens).

### 3. Dynamic scan
Deferred to the operator preview deploy (run an automated scanner, e.g. OWASP ZAP,
against a Vercel preview; record results here). The first preview should run with
CSP_REPORT_ONLY=true to confirm zero violations before enforcing.

### 4. Standards mapping
docs/SECURITY.md updated with the S0 control matrix (each control -> file + test).

### 5. Self review / red team (S0 scope)
- CSP enforced would have broken static script execution -> caught and resolved by
  the compatible strategy; strict-nonce upgrade path recorded.
- No raw IP persisted by the limiter (hashed). No secrets in repo. Error responses
  remain generic (safeClientError). frame-ancestors keeps Live Preview working.

### Phase S0 verdict: GREEN (code-level). Residuals: script-src compatible strategy
(upgrade scheduled S2), and the operator dynamic scan on preview. S1 next.

## Phase S1 (a) — CSP strict-nonce upgrade (gold standard)

Decision: do the strict-nonce CSP now (not deferred). The public root layout reads
the per-request nonce, forcing dynamic rendering so Next stamps the nonce onto every
script. TeamLinkt schedule/standings data was already wrapped in unstable_cache (1h)
so removing page-level ISR did not increase upstream load.

Verified on the production build (real responses):
- script-src is now `'self' 'nonce-…' 'strict-dynamic'` (no 'unsafe-inline' in
  script-src). Homepage: 0 inline scripts without a nonce (was 8 un-nonced before).
- /admin (Payload): 200, all admin scripts carry the nonce.
- All public pages + /login + /admin return 200; rendering is dynamic (ƒ).
- 165/165 tests, tsc + lint clean, build exit 0.

`CSP_COMPAT_SCRIPTS=true` remains as a documented fallback. The S2 residual for
script-src is therefore CLOSED at S1.

## Phase S1 — Identity and authentication (incremental build)

Build order (safe, additive; enforcement only at I7 behind MFA_ENFORCE kill-switch):
I0 deps+env · I1 password policy+HIBP · I2 schema · I3 session-meta · I4 TOTP+recovery
· I5 passkeys · I6 challenge/step-up/sessions (flag off) · I7 force-enrollment enforce
· I8 email-OTP (after SES). Design recorded from the Payload-3.85-grounded research.

### I0 — Dependencies + env (no behavior change)
- Added @simplewebauthn/server@13.3.2, @simplewebauthn/browser@13.3.0, otpauth@9.5.1
  (TOTP; the research's otplib@13.4.1 does not exist — used otpauth and will adapt to
  its real API), qrcode@1.5.4, @types/qrcode (dev).
- New env (documented in .env.example): TOTP_ENC_KEY, WEBAUTHN_RP_ID, WEBAUTHN_ORIGINS,
  MFA_ENFORCE=false, FEATURE_EMAIL_OTP=false.
- Dependency-audit gate reconciled: all current high/critical advisories are
  framework-transitive (next/nodemailer/undici via Payload+Next). Triaged into
  .audit-allowlist.json (11 IDs) with a dependency-free gate scripts/audit-ci.mjs that
  fails CI on any NEW un-allowlisted high/critical. Documented in docs/SECURITY.md;
  remediation (framework upgrade) flagged as operator action + pentest input.

### I1 — Password policy + breached-password screening
- validatePassword beforeValidate hook on Users (runs first; no-op unless a password
  is present, so existing accounts are unaffected until next change): min 12, max 128,
  all characters allowed, no composition/rotation/hints, contextual blocklist
  (password != email/name), and HIBP breach screening.
- src/lib/security/hibp.ts: k-anonymity (5-char SHA-1 prefix, Add-Padding), 2.5s
  timeout, fails OPEN on outage. Full password/hash never leaves the server (asserted
  in tests).
- Gate: 179/179 tests (incl. 14 new), tsc + lint clean, build exit 0.

### I0+I1 verdict: GREEN. Additive only; no login behavior changed; no schema change.

### I2 — MFA data model (schema only, no enforcement)
- 5 new private collections (deny-all external access; secrets `read:()=>false`):
  webauthn-credentials, webauthn-challenges, mfa-totp, recovery-codes, email-otp.
- Users gains a `mfa` group (enrolled/methods/enrolledAt/required/lastVerifiedAt;
  enrolled+required saveToJWT) and a `sessionMeta` array (sid/aal/mfaAt/stepUpAt/
  ip/userAgent; never serialized). `enforceMfaRequired` beforeChange derives
  mfa.required from admin roles.
- Migration src/migrations/20260630_020454_add_mfa_schema.ts generated OFFLINE
  (snapshot diff, no DB connection). REVIEWED: up() is additive-only (8 CREATE
  TABLE, users ADD COLUMN all nullable/DEFAULT false, enums + indexes, zero
  destructive statements); down() cleanly reverses. Safe + reversible on the live DB.
- Gate: tsc + lint clean, 179/179 tests, build exit 0. No enforcement; logins
  unaffected; new tables not yet queried.

OPERATOR ACTION (apply when ready, branch first): the migration is committed but NOT
applied. Apply with:  `npm run migrate`  (against a Supabase branch first, then prod;
DATABASE_URL points at the target). All changes are additive/nullable so an old
binary against the new schema keeps working (zero-downtime).

### I3 — MFA decision + session-assurance read plumbing (read-only, no enforcement)
- src/lib/mfa/guard.ts: decideMfa pure function (ok / enroll-required /
  challenge-required / stepup-required) with the force-enrollment invariant and a
  stale-column-safe mfaRequired (roles OR derived flag). Step-up freshness window 5min.
- src/lib/mfa/sessionPure.ts: assuranceFor (sid -> aal, default aal1) + decodeSid
  (read sid claim from a Payload JWT). Pure, unit-tested.
- src/lib/mfa/session.ts: getCurrentUserWithAssurance reads the private sessionMeta
  with overrideAccess (read:()=>false) and attaches _mfa. No write on the login path
  (elevation to aal2 lands with the challenge routes).
- Gate: 193/193 tests (+ guard + session suites incl. the "admin is never ok while
  aal1" MFA-bypass invariant and force-enrollment safety), tsc + lint clean, build
  exit 0. No enforcement wired yet; logins unaffected.

### I4 — TOTP authenticator + recovery codes + /account/security (no enforcement)
- Libs (unit-tested, 28 MFA tests total): crypto.ts (AES-256-GCM, tamper-rejecting),
  totp.ts (otpauth, replay floor via lastStep), recovery.ts (PBKDF2 + constant-time).
- Server helpers (server.ts): getAuthWithSid, elevateSession (read-modify-write
  sessionMeta to aal2), markEnrolled, writeAudit. Safe overrideAccess updates (Users
  side-effect hooks are create-gated, confirmed by reading hooks/users.ts).
- Routes: POST .../mfa/totp/enroll (encrypted secret + QR), .../totp/activate (verify
  -> enrolled + recovery codes once + elevate), .../mfa/challenge (totp or recovery
  -> elevate). Rate-limited (mfa_enroll/mfa_verify/mfa_challenge). Audited.
- UI: /account/security + TotpSetup (QR + manual key + confirm + recovery display);
  Security link on /account.
- TOTP_ENC_KEY generated into local .env (gitignored); documented in .env.example.
- Live checks (prod build, migration applied): MFA routes return 401 unauthenticated;
  /account/security redirects to /login; all 5 private MFA collections return 403 on
  direct REST read (IDOR/access protection). Gate: 207/207 tests, tsc + lint clean,
  build exit 0.
- NOTE: full interactive "enroll with a real authenticator app" is the operator's
  live test (needs a real signed-in user); covered in docs/PENTEST_READINESS.md. No
  enforcement wired yet (MFA_ENFORCE still off); logins unaffected.

### I5 — Passkeys (WebAuthn) (no enforcement)
- src/lib/mfa/webauthn.ts: @simplewebauthn/server v13 wrapper. RP ID + origin
  allowlist from WEBAUTHN_RP_ID / WEBAUTHN_ORIGINS (preview hosts excluded unless
  listed). verifyReg/verifyAuth fail closed on error; public key stored base64url and
  never serialized; counter persisted.
- webauthn-challenges store/consume (single-use, 5min TTL) in server.ts.
- Routes (rate-limited, audited): passkey/register/options|verify (store credential,
  markEnrolled('passkey'), elevate), passkey/auth/options|verify (elevate; rejects a
  non-increasing signature counter = cloned-authenticator guard).
- UI: PasskeyEnroll (@simplewebauthn/browser startRegistration) on /account/security.
- Gate: 211/211 tests (+4 webauthn config/options), tsc + lint clean, build exit 0.
  Live: all 4 passkey routes return 401 unauthenticated.
- NOTE: the full passkey ceremony needs a real/virtual authenticator on the canonical
  origin (cmbaplatform.vercel.app); that is the operator/pentest live test
  (docs/PENTEST_READINESS.md). Config, options, origin-gating, and the counter guard
  are covered by tests + code review.

### I6 — Sign-in challenge + session/device management (no enforcement)
- Challenge: /account/security/challenge + MfaChallenge (passkey via
  startAuthentication, TOTP code, recovery code) -> elevates this session. `next` is
  open-redirect-guarded (relative same-site only).
- Sessions: GET .../mfa/sessions (Payload sessions + sessionMeta, current flagged,
  no secrets); POST .../sessions/revoke ({sid} or {all}) keeps the current session,
  removes others from user.sessions so their JWT is instantly rejected; SessionsList
  UI (per-device sign-out + sign out everywhere). Rate-limited, audited.
- Gate: 211/211 tests, tsc + lint clean, build exit 0. Live: sessions routes 401
  unauthenticated; challenge page redirects when signed out.
- DEFERRED to S2: invalidate-sessions-on-password-change hook (no in-app password
  change UI yet; manual "sign out everywhere" covers the immediate need). Noted in
  the threat model / pentest readiness.

### S1 status after I6
Both MFA factors (passkeys + TOTP), recovery codes, the sign-in challenge, and
session management are built, tested, and self-service. Enrollment is LIVE-capable
(migration applied). NOT yet wired: force-enrollment ENFORCEMENT (I7, MFA_ENFORCE) -
intentionally gated until the super admin has enrolled a factor (operator step), so
there is no lockout window. Email-OTP recovery (I8) waits on SES.

### I7 — Force-enrollment enforcement (behind MFA_ENFORCE, default OFF)
- src/lib/mfa/enforce.ts: enforceMfa(path) - no-op (no query, no redirect) when
  MFA_ENFORCE off; when on, loads per-session assurance and redirects per decideMfa
  to /account/security (enroll) or /account/security/challenge. Redirect targets are
  NOT enforced, so a required-but-unenrolled super admin always has a path in
  (force-enrollment, never a hard lockout). Pure helpers in enforcePure.ts (tested).
- Wired into the personal-data/admin pages: /account, /manage, /rep,
  /compliance/dashboard, /compliance/consent-audit (after each page's existing role
  gate).
- Gate: 215/215 tests (+4 enforce), tsc + lint clean, build exit 0. Live with the
  flag OFF: /account, /manage, /rep, /compliance/dashboard still redirect signed-out
  users to /login exactly as before; public pages 200. Zero behavior change until the
  operator flips MFA_ENFORCE.
- REMAINING I7 PIECE: the Payload /admin panel does not yet run enforceMfa (it is a
  separate SPA). Add an admin.components.afterLogin MFA slot to challenge/enroll
  inline before turning enforcement fully on for the /admin surface. Tracked in
  docs/OPERATOR_ACTIONS.md and docs/SECURITY.md.

OPERATOR (docs/OPERATOR_ACTIONS.md): enroll a factor at /account/security for the
super admin (and a backup) BEFORE setting MFA_ENFORCE=true. The flag is the instant
kill-switch.

## Phase S2 (started) - Authorization + data protection
- Adversarial access-control / IDOR tests (src/access/__tests__/accessControl.test.ts,
  8 tests): role helpers; readUsers/updateUsers scope a non-admin to their OWN record
  (cannot read/update another user by id tampering); club admin scoped to self+club;
  deleteUsers super-admin only; anonymous denied. Part of the pentest matrix.
- Verified existing data-protection controls: EXIF/GPS strip on photo upload
  (src/lib/uploads/exif.ts + test); private cert/scoresheet/incident downloads keep
  Payload access control (payload.config; only public Media disables it); React
  output-encoding (no dangerouslySetInnerHTML in app code); Payload+Drizzle ORM (no
  raw SQL); CSRF via Payload csrf allowlist + SameSite=Lax.
- Documented in docs/SECURITY.md S2 section. Gate: 223/223 tests, lint clean.
- Remaining S2 (scheduled, touches live paths): sensitive-field encryption
  (guardian/DOB), invalidate-on-password-change, secure-upload sniffing/malware scan,
  SSRF/open-redirect/mass-assignment adversarial review, Payload /admin MFA slot.

### S2 (cont.) - session invalidation, open-redirect, mass-assignment
- Invalidate-sessions-on-password-change (src/collections/hooks/sessionInvalidation.ts,
  wired into Users): when a password is set on update, all OTHER sessions + refresh
  families are killed (the actor's own self-service session is kept; admin/reset
  clears all). Tightly scoped (fires only when data.password present, so MFA/profile
  updates never trigger it) with a loop guard. Pure filters unit-tested.
- Open-redirect guard (src/lib/security/redirect.ts safeInternalPath): fixed a real
  gap in the login page (?redirect=//evil.com passed the old startsWith('/') check).
  Now rejects //, /\, schemes, control/whitespace. Used by /login and the MFA
  challenge page. Tested.
- Mass-assignment: asserted superAdminFieldOnly write-locks role/status-class fields
  (a self-registrant cannot self-assign roles). Tested.
- Gate: 232/232 tests, tsc + lint clean, build exit 0. (Note: this also fixed a tsc
  gap - the prior S2 commit's gate skipped tsc; the access-test fixture types are now
  correct.)

### S2 (cont.) - secure file upload + field-encryption decision
- Magic-byte content sniffing (src/lib/uploads/sniff.ts): CertificateFiles now
  validates real bytes (PDF %PDF, PNG/JPEG/WebP magic) + 10MB cap before storage, so
  a malicious file declared application/pdf is rejected. Image collections were
  already content-validated by the sharp re-encode (EXIF strip). Tested (sniff.test).
- Application-layer field encryption (guardian/DOB) ASSESSED + DEFERRED: DOB is read
  in plaintext by deriveIsMinor and guardian.email inside hooks, so field-level
  encrypt/decrypt would break those paths; encryption-at-rest (Supabase) covers the
  baseline. AES-256-GCM primitive ready for an isolated field later. Documented as an
  accepted residual in docs/SECURITY.md.
- Gate: 234/234 tests, tsc + lint clean, build exit 0.
- S2 remaining: Payload /admin afterLogin MFA slot; optional malware-scan add-on.

### S1/I7 (cont.) - Payload /admin MFA enforcement (closes the gap)
- GET /api/v1/auth/mfa/status returns the session posture; `decision` is forced to
  'ok' when MFA_ENFORCE is off, so clients never redirect until enforcement is on.
- AdminMfaGate provider (src/components/security/AdminMfaGate.tsx) wraps the whole
  Payload /admin SPA (registered via admin.components.providers + regenerated
  importMap). On mount it checks the status and, when enforced + not AAL2 (or
  required-but-unenrolled), redirects to enroll/challenge with ?next=/admin.
- Live (flag off): /admin returns 200 with the provider wrapping it and still ships
  nonced scripts (CSP intact); status route 401 unauthenticated. Gate: 234/234 tests,
  tsc + lint clean, build exit 0. The S1/I7 enforcement gap is now CLOSED for /admin.

## Phase S3 (started) - API security, monitoring, incident readiness
- Tamper-evident AuditLog: HMAC per row over the integrity-protected fields
  (src/lib/audit/integrity.ts), stamped in the AuditLog create hook (the log was
  already append-only 3 ways). New `integrity` column added via migration
  20260630_125952_add_audit_integrity (additive ADD COLUMN, generated + APPLIED to
  prod, verified: column present, 52 rows intact). `npm run verify-audit-log` walks
  the log (live result: 0 valid, 52 unprotected pre-integrity baseline, 0 TAMPERED,
  exit 0). Unit-tested (tamper detection, key-order + actor-shape stability).
- /api/v1/auth/mfa/status endpoint for the admin gate (401-gated).
- docs/INCIDENT_RESPONSE.md: runbook tied to IncidentLog + PIPEDA/PIPA breach duties,
  severity/timelines, monitoring signals, retention.
- Documented existing S3 controls (per-endpoint auth + rate limit, idempotency, log
  hygiene via safeClientError + hashed rate-limit keys) in docs/SECURITY.md S3.
- Gate: 238/238 tests, tsc + lint clean, build exit 0.
- Remaining S3: centralized log shipping + anomaly alerting (operator add-on);
  per-endpoint body schema-validation hardening.

## Phase S4 (started) - Children's data + registration readiness
- Registration readiness behind a flag: src/lib/registration/policy.ts
  (REGISTRATION_MODE, default 'open' = current behavior; 'closed' = admin-created
  only). registrationGate beforeValidate hook on Users create enforces (for public
  sign-up only): mode, honeypot, per-IP (hashed) + global rate limit, optional
  Turnstile. Admin-created accounts and seed/bootstrap are exempt. Default behavior
  unchanged (open, no Turnstile, generous limits). Honeypot added to the /login
  register form.
- Live: a honeypot-tripped public registration is rejected 400 ("Sign-up rejected.")
  with NO user created; normal sign-up is unaffected.
- Children's-data protections documented (existing): guardian-managed minors,
  minor-document owner-only access, server-enforced versioned consent, DSAR
  (export + erasure with legal hold). Threat model / DFD / PIA already produced.
- Gate: 242/242 tests (+4 registration policy), tsc + lint clean, build exit 0.
- Remaining S4: email verification on sign-up (needs SES), token-based invite flow,
  stricter minor-read access logging.

## Home-page retro arcade basketball shooter (2026-07-02)

Replaced the spinning 3D ball in the home BentoGrid tile with a playable early-arcade
basketball game and a shared, server-side high-score table. Branch feat/arcade-shooter,
based on main (production line). Built for review, not auto-deployed.

### What shipped
- Game: three.js (react-three-fiber, reused from the old ball) rendered low fidelity
  (flat shading, low internal resolution upscaled with image-rendering pixelated) with
  a CRT shell (scanlines, vignette, glow, pixel font Press Start 2P self-hosted by
  next/font). Aim (mouse, drag, or arrow keys), hold-to-charge power, shoot on release
  or space. Deterministic projectile physics with a scoring sphere at the rim; makes in
  a row are the score; a miss ends the run. Difficulty ramps by streak: hoop sway from
  streak 5, distance from 6, crosswind from 8.
- Shared leaderboard: ArcadeScores collection (public create + read of non-hidden rows,
  admin hide/delete), the arcade_scores table created in the production Supabase
  (ca-central-1, Canadian residency) with RLS enabled to match the rollout. Fingerprint
  is a hashed IP, never shown. A public report endpoint increments a report count and
  auto-hides at 5 reports pending admin review.
- Name safety: an authoritative, isomorphic filter runs on the SERVER (collection hook)
  and mirrored on the client for instant feedback. Normalizes (lowercase, strip accents,
  leetspeak fold, repeat collapse), blocks a maintained profanity and slur list as whole
  words and substrings, and rejects URLs, emails, phones, handles, and unsafe characters.
  Reuses the existing honeypot, durable rate limit, and Turnstile gates. Errs toward
  rejection. Honest code comments note no filter is perfect, which is why reporting and
  moderation exist.
- Accessibility and performance: keyboard playable with visible focus, an aria-live
  announcer, clear instructions, a sound toggle (default OFF, remembered), and a calm
  mode (auto for prefers-reduced-motion, plus a toggle) that removes shake and flash and
  slows spin. Lazy loaded and WebGL-gated with a static fallback (shows the live scores);
  three.js stays code-split so the home page first-load JS is unchanged at 116 kB.

### Difficulty and physics tuning (values that felt right)
Everything is in GAME_CONFIG (src/components/fx/arcade/gameConfig.ts). Tuned with a
headless physics playtest (scripts/arcade-playtest.ts) modelling two player skill levels
as noise on aim, power, and release timing, over 4000 runs each. Adjusted one group at a
time (forgiveness and power range, then the ramp).

Final values: launch angle 52 deg, gravity 9.2, power 6.6 to 9.6, makeForgiveness 0.9,
rimBand 0.32, aim yaw range 26 deg; sway from streak 5 (grow 0.14 per make, cap 1.9),
distance from streak 6 (0.45 every 2 makes, cap 3.4), wind from streak 8 (0.07 per make,
cap 0.75).

Playtest result vs targets:
- New player (loose aim and power): first-shot make 50 percent, one of first three
  88 percent (welcoming). Average streak 1, rarely reaches 5. Target met.
- Focused player (tight aim and power): median streak 8 (the 5 to 8 sweet spot), reaches
  5 in 71 percent of runs and 8 in 56 percent, but past 12 only 20 percent and past 15
  only 2.4 percent (rare and earned). Target met.
- One attempt runs a few seconds; difficulty rises smoothly across staggered ramps.
Note: this is a physics simulation. Final human feel (aim and power on mouse vs touch vs
keyboard) still wants a manual pass on a phone and a laptop before public launch.

### Gate
| Check | Result |
|---|---|
| tsc noEmit (source) | clean, 0 errors outside stale .next/types |
| npm run lint | clean |
| npm run build | exit 0; home first-load 116 kB (three.js code-split, lazy) |
| npm test (vitest) | 392 of 392 pass, 47 files |
| Name filter unit tests | 57 pass (explicit, slurs, leetspeak, spaced, accented, URL, email, phone, charset, length; allows normal names) |
| Physics unit tests | 8 pass (winnable, forgiveness is a real knob, ramp works) |
| Server-gate integration tests | 7 pass (rejects bad and leetspeak name even when client bypassed, honeypot, rate limit, Turnstile required, read filter) |
| Playwright e2e | 1 pass (start, streak of 5, game over, clean name appears on the table, bad name rejected) |
| Payload types regenerated | yes |
| Migration created and applied to prod | yes (arcade_scores, RLS enabled, owner payload_app, 0 rows) |

### Manual checklist before public launch (needs a human)
- Confirm the ball reads clearly as a basketball and the retro feel lands on real screens.
- Play on a phone (drag to aim, hold to charge) and a laptop (mouse and keyboard); confirm
  the keyboard-only path is fully playable.
- Set NEXT_PUBLIC_TURNSTILE_SITE_KEY and TURNSTILE_SECRET to arm the bot challenge on score
  submission (today they are unset, so the challenge is disabled by design).
- Expand the blocklist as needed; it updates on the next deploy.

### Not done by design
- Scores are client-reported (the game runs in the browser), so this is a fun leaderboard,
  not an anti-cheat system. It is guarded by a believable score ceiling, Turnstile, rate
  limits, public reporting, and admin moderation, not by trusting the client.
- Not deployed. The code is on feat/arcade-shooter for review; the prod table is ready.

---

# Scheduler overhaul (branch `feat/scheduler-overhaul`, 2026-07-30)

Reported by the lead scheduler; rebuilt across Phase 0 (the seven reported
failures), Phase 1 (playoff brackets), Phase 2 (season operations), and Phase 3
(the visual and interaction pass).

## Gate 1: build, typecheck, lint, tests, types, migrations

| Check | Result |
|---|---|
| `npx tsc --noEmit` | clean, 0 errors |
| `npm run lint` | clean, 0 warnings |
| `npm run build` | exit 0. All new routes present: `/manage`, `/manage/schedule`, `/manage/officials`, `/manage/brackets`, `/manage/brackets/new`, `/manage/brackets/[id]`, `/manage/contested`, `/manage/import` |
| `npm test` | **606 of 606 pass, 65 files** (baseline before this work was 454 of 454) |
| Existing security tests | still green, unchanged (access control, MFA, redirect, headers, HIBP, bot challenge, audit integrity) |
| Existing score reporting and contested tests | still green, unchanged (`gameStateMachine`, `computeStandings`, `scheduleStatus`) |
| `npm run generate:types` | run after every collection change; `payload-types.ts` current |
| Migrations included | 3, all generated offline, all additive and backward compatible |

### Migrations added (generated, NOT applied)

| File | What it does |
|---|---|
| `20260730_162639_bracket_winner_set_by.ts` | `bracket_series.winner_set_by` enum column, so a screen can say whether a result advanced a team or a person did |
| `20260730_164115_bulk_edit_undo.ts` | `import_batches.bulk_action` + `bulk_undo`, extending the import undo window to bulk game edits |
| `20260731_032821_add_scheduler_role.ts` | adds `scheduler` to `enum_users_roles` and the four role enums Payload derives from the same options list |

All three are additive, so the code deploys safely on either side of them. **None
is applied anywhere.** They reach production through the normal deploy `migrate`
step, operator driven, per the standing rule never to run `migrate` against
production ad hoc.

## Gate 2: reproduce first

Every Phase 0 item has a test that was **observed to fail against the reported
behaviour before the fix**, and passes after. They are kept as regressions.

| # | Reported | Repro test | Failed before |
|---|---|---|---|
| 1 | Forfeit does not submit and shows no label | `src/components/manage/__tests__/SchedulingConsole.test.tsx` (6 tests) | yes, 6 of 6 |
| 2 | No way to edit games after import | same file (5 tests) + `src/lib/games/__tests__/editPlan.test.ts` (16) | yes, 5 of 5 |
| 3 | Sign in takes multiple attempts | `src/lib/auth/__tests__/signIn.test.ts` (6) | n/a, new module; behaviour pinned, root cause below |
| 4 | CSV times only accept 24 hour | `src/lib/csvImport/__tests__/repro-phase0.test.ts` (27) | yes, 22 of 27 |
| 5 | Must refresh before revalidating | `src/components/manage/__tests__/ImportConsole.test.tsx` (6) | yes, 5 of 6 |
| 6 | "Blocked official 7: Could not assign." | `src/lib/officials/__tests__/assignmentCheck.test.ts` (10) + `OfficialsBoard.test.tsx` (3) | yes |
| 7 | Only one game can be assigned at a time | `OfficialsBoard.test.tsx` (6) | yes, all |

Two notes on honesty of the repros:

- The first version of the item 5 repro asserted `input.value === ''`, which
  **passes vacuously in happy-dom** because its file input value getter does not
  reflect a stubbed file list. That was a false repro and was replaced with a
  property setter spy that records what the component actually writes, which does
  fail against the old code.
- Item 3's root cause is browser cache behaviour that happy-dom cannot reproduce. The
  unit tests pin the new contract (confirm the session resolves before
  navigating); the cache behaviour itself is covered by the Playwright spec, which
  has not been run here. See Gate 3.

### Defects found while fixing the reported ones

| Defect | Where | Fix |
|---|---|---|
| "Same day" was computed from the **UTC** date, so a 6:00 PM Calgary game counted as the next day and the officials max games per day check silently missed evening games | `conflicts/detect.ts`, and the new assignment checker | `src/lib/leagueTime.ts` `leagueDayKey`, with tests for the evening and the daylight saving cases |
| Bracket advancement only ran when a game became **final**, so un-finalizing a game left the advanced team standing in the next round | `games/service.ts` | Runs on every status change; a contested, cancelled, or postponed game now retracts its advancement |
| Status colours used fixed Tailwind palette shades, which do not follow the app's `[data-theme]` theming and sit at roughly 1.7:1 on a white card | console and public schedule | Theme aware `--st-ok` / `--st-warn` / `--st-danger` tokens; both themes clear WCAG AA |
| A forfeit or a postponement was indistinguishable from a normal game in a subscribed calendar | `lib/ics/feed.ts` | Title carries the word, postponements are `TENTATIVE`, description says who forfeited |

## Gate 3: end to end, scale, and usability — NOT RUN HERE

**This is the honest limit of what this environment could verify, and it is
stated plainly rather than glossed.**

The only `DATABASE_URL` available in this working copy is the **production**
ca-central-1 project (`pdwautioosstdgbbblxl`). There is no local Postgres and no
Docker. That makes four gate items impossible to execute here without writing
synthetic data into production, which the repo's own guardrails forbid:

| Gate item | Status | Why |
|---|---|---|
| Playwright end to end, six flows | **Written, not run** | `e2e/scheduler.spec.ts`, 9 tests. Needs a running app on a non production database. Skips loudly (not silently) when `E2E_ADMIN_EMAIL` / `E2E_ADMIN_PASSWORD` are unset, so it cannot pass by doing nothing. |
| Seeded season of 1,500 games and 150 officials | **Written, refuses to run here** | `scripts/seed-scale-season.ts`, `npm run seed:scale`. Hard guarded against the production ref, the same pattern as the existing member card synthetic seed. Verified the guard fires: it refused with "Refusing to seed 1500 synthetic games into the PRODUCTION project". |
| Scale responsiveness check | **Not run** | Depends on the seed above. The design constraint it protects (never load the whole season into the browser) is implemented and visible in the code: the schedule console filters and pages on the server, the officials board loads one slate, the dashboard counts rather than fetches. |
| Usability role play by a team member | **Not done** | Needs a person and a running app. The screens were reviewed against the bar in `docs/SCHEDULER_UX_SPEC.md` and every hesitation found in that review was fixed. |
| Accessibility on real assistive technology | **Not done** | Markup rules implemented and reviewed by reading; component tests query by role and accessible name throughout, which catches missing names. A VoiceOver and keyboard pass against the running app is outstanding. |
| Resilience rule (force a failure on each console screen) | **Partly** | Every console path has an explicit `catch` that reports a plain failure and states that nothing was changed, and the component tests exercise the failure branch by stubbing a non-ok response and a thrown fetch. Forcing failures against a live server is outstanding. |

### To close Gate 3

```bash
# 1. Point at a NON production database (a Supabase preview branch, or local)
export DATABASE_URL=...

# 2. Apply the migrations, including the three new ones
npm run migrate

# 3. Seed a large season
SCALE_SEED_ALLOW=1 npm run seed:scale        # ~1,500 games, 180 teams, 150 officials

# 4. Run the end to end suite
E2E_ADMIN_EMAIL=... E2E_ADMIN_PASSWORD=... npm run test:e2e -- scheduler.spec.ts

# 5. Tear the test data down again
SCALE_SEED_ALLOW=1 npm run seed:scale -- --clean
```

Creating a Supabase preview branch was **deliberately not done** from here: it
changes the operator's infrastructure and carries cost, which is their call to
make, not mine.

## Gate 4: decisions taken

| Decision | Outcome |
|---|---|
| Scheduler capability | **Confirmed with the operator before implementing.** A new `scheduler` role, admin assigned only, never self-grantable. Full rationale, the options considered, the negative capability table, and the operator action are in `docs/BACKEND_NOTES.md`. |
| Ken King Design Pro agent | **Not available in this environment.** Said plainly, and both the spec pass and the review pass were performed directly instead. Recorded in `docs/SCHEDULER_UX_SPEC.md`. |
| Drag and drop official assignment | Not built. Multi select across the whole slate solves the reported problem and is far easier to make keyboard accessible. Recorded in the UX spec. |
| Ambiguous slash dates in CSV imports | Deliberately a hard error, not a guess. `04/11/2026` is April 11 to one scheduler and November 4 to another, and guessing would move a real game. |
| Editing a finalized game | Stays super admin only, even for a scheduler, because it rewrites the standings. |

## Operator actions

### 1. Migrations, DONE 2026-07-31

Applied to production ca-central-1 via `npm run migrate:env`:

```
Migrated:  20260730_162639_bracket_winner_set_by (121ms)
Migrated:  20260730_164115_bulk_edit_undo        (111ms)
Migrated:  20260731_032821_add_scheduler_role    (109ms)
```

No errors. All three are additive, so the schema being ahead of the deployed code
is the correct order.

### 2. Scheduler role, DONE 2026-07-31

Neither address originally requested had a user record, so the grant script
refused rather than creating them, which is the behaviour it was built for. The
operator chose to use the two existing accounts instead. Final state:

```
admin@cmba.ab.ca         CMBA Super Admin     super_admin
kenking90@gmail.com      Ken King             coach, scheduler
scheduling@cmba.ab.ca    Scheduling Admin     super_admin, scheduler
```

#### Incident: the first grant reported success and wrote nothing

Worth recording, because it is a trap anyone touching this collection will hit.

`payload.update(..., { overrideAccess: true })` bypasses ACCESS CONTROL but NOT
HOOKS. The `sanitizeSelfRoles` beforeValidate hook on `users` therefore still ran,
saw a caller that was not a super admin, and stripped `scheduler` straight back
out. The script reported "2 accounts changed" and the database was unchanged.

The hook was doing its job: it is the guard that stops a member granting
themselves an admin role, and it is why `scheduler` cannot be self-granted.

Two fixes, both in `scripts/grant-scheduler-role.ts`:

1. The write now carries `context: { skipConsentEnforcement: true }`, this
   codebase's established marker for a trusted server-side write and the flag
   `sanitizeSelfRoles` checks. `scripts/create-admin.ts` sets `super_admin` the
   same way.
2. The script now READS THE ROLE BACK after writing and reports `DID NOT SAVE`
   with a non-zero exit if it is not there. A tool that hands out the ability to
   move a league's schedule has no business assuming its write landed.

Regression tests pinning the hook behaviour are in
`src/access/__tests__/schedulerRole.test.ts`.

### 3. End to end and scale, run on a preview branch 2026-07-31

A Supabase preview branch (`scheduler-e2e`, ref `qmxjgddsqzeksuctihgr`) was created
for this, because the suite writes heavily and the only other database available
is production.

Getting a usable connection to it is worth recording: the Supabase dashboard only
shows a `[YOUR-PASSWORD]` placeholder for a branch, and `postgres` is a privileged
role on managed Supabase that cannot have its own password altered. A dedicated
`e2e_app` login role was created on the branch instead, and the connection string
kept in `.env.e2e.local`, which the existing `.env*.local` gitignore rule covers.

| Stage | Result |
|---|---|
| All 35 Payload migrations, from scratch on an empty Postgres 17.6 | **PASS.** Independent confirmation the three new migrations are sound on a clean database, not only as an increment on prod |
| Scale seed | **PASS.** 1,500 games, 24 divisions, 192 teams, 24 venues, 72 courts, 150 officials, 480 assignments, in 1,894s |
| Production build against the branch | **PASS** |

Note on the seeded shape: the 1,500 games packed into 3 weekends, roughly 500 per
weekend, because the slot capacity is 24 venues times 3 courts times 9 slots. That
is denser than the 100 to 200 per weekend the league actually runs, so it is a
harder test than reality, not an easier one.

| End to end suite, 9 tests | **PASS, 9 of 9** on 2026-07-31, against the seeded branch |

All six flows the gate names are covered and green:

```
an admin signs in ONCE and lands on the manage console            49.8s
the manage console loads immediately after signing in             17.9s
import a bad time, fix it, and revalidate WITHOUT a refresh       34.7s
a 12 hour time and a 24 hour time both import                     29.1s
edit a game date and venue, clash surfaced, then resolved         38.6s
a forfeit submits, shows who forfeited, reaches the public site   52.6s
staff a weekend of officials in bulk, in one sitting              1.3m
run a bracket from creation through to a champion                 21.7s
the console stays responsive against the seeded season            17.9s
```

#### Defects this run found

Both were invisible until the code was actually executed, which is the argument
for having run it at all.

1. **The scale seed did not match the schema.** `divisions` requires `leagueName`
   and `ageGroup`, `gender` is a lowercase enum, and `seasons` requires `status`.
   It failed on the first division. Fixed.
2. **The end to end import fixtures referenced data the seed never creates.** The
   importer matches a division on its exact `fullPath`, so those tests would have
   failed on "Division not found" rather than exercising the time parsing they
   exist to test. Fixtures are now pinned to verified seeded values.

#### Operational note worth keeping

`TRUNCATE ... CASCADE` over the competition tables also empties `users`, through
the `users.club` foreign key. Harmless on a scratch database, but it is not what
someone would expect from a command aimed at games and teams.


### What the end to end run cost, and what it was worth

Thirteen runs. The cause is worth recording so it is not repeated: the nine specs
were written without ever being executed, so every selector and timing assumption
surfaced one at a time rather than together. Writing them against a running app
would have collapsed most of that into a single pass.

Seven of the failures were defects in the test code itself. Eight were real, and
none of them were reachable from unit tests or a small development database:

| Defect | Why only this run could find it |
|---|---|
| `.scroll-progress`, an aria-hidden decorative overlay, swallowed clicks on the console's own Edit and Publish buttons | Needs a real browser doing real hit testing |
| Officials board read every assignment in the league at depth 2 | Needs a season large enough to be slow |
| Officials board loaded every day at once | Needs a season with more than one day of games |
| Officials board rendered a picker per role per game, each listing every official | Needs enough games for the option count to explode |
| Bulk assign ran a heavy conflict query per official per game | Needs a bulk submit of realistic size |
| `loadEditOptions` fetched every team in the league on every render | Needs enough teams to matter |
| The grant script reported success and wrote nothing | Needs a real Payload hook chain |
| jsdom could not start on the Node version CI pins | Needs CI, not a developer laptop |

Two near misses are worth recording as well, because both would have made things
worse rather than better:

- The public schedule appeared not to show a forfeit. The first conclusion, that
  it reads TeamLinkt rather than Payload, was WRONG. It reads Payload; a forfeit
  is a result, so it sits under the Results tab while the view opens on Upcoming.
  Acting on the first reading would have "fixed" something that was correct.
- A conflict check appeared not to fire when a game was moved to 08:00. The game
  already started at 08:00, so there was no change and correctly nothing to
  report. Changing the app to report a clash there would have broken it.

---

# Launch Readiness (branch `feat/launch-readiness`)

Remediation of docs/CRITICAL_REVIEW.md. The repo had already advanced past that
snapshot: P0.3 CSP is on the strict-nonce profile by default, the assurance docs
exist, and cmbaSchedule.ts already serves own data with a TeamLinkt fallback. This
log records only the genuinely remaining work, phase by phase.

## Phase LR1 — P0.1 Route-level resilience

Date: 2026-07-01 · Branch: `feat/launch-readiness`

Added graceful failure and waiting states so no failed or slow fetch shows a blank
screen.

New files:
- `src/app/global-error.tsx` (root, self-contained html/body, on-brand, retry + home)
- `src/app/(frontend)/error.tsx`, `loading.tsx`, `not-found.tsx` (group fallback)
- `src/components/feedback/ErrorState.tsx`, `EmptyState.tsx`, `Skeletons.tsx`
- Per-route `error.tsx` + `loading.tsx` with route-matched skeletons: calendar,
  schedule, standings, account, rep, coach, ref, athlete, athlete/challenges,
  athlete/quiz, manage, manage/import.

Design note: Next error/loading boundaries are hierarchical. A section boundary
(coach/, ref/, manage/, athlete/) covers all of its subpages, so we place boundaries
at section roots plus the explicitly named engagement/import leaves rather than
duplicating identical files under every subpage.

Edits:
- `account/page.tsx`: non-critical queries (recognitions, recommended courses) now
  degrade to empty on failure (logged) instead of blanking the page; critical data
  still surfaces via the account error boundary.
- `athlete/challenges/page.tsx`: empty state now uses the shared EmptyState.

Schedule and standings already fall back to the read-only TeamLinkt embed on empty
data, so the dual-fail path is graceful (page chrome + managed-in-TeamLinkt callout
render even if the embed itself is unavailable).

### Gate
| Check | Result |
|---|---|
| `npx tsc --noEmit` | ✅ clean |
| `npm run lint` | ✅ no warnings or errors |
| `npm test` | ✅ 320/320 pass (44 files) |
| No em/en dashes in new files | ✅ verified (grep) |
| Production build | Verified on Vercel per CI policy (not run locally; needs live DB env) |
| Resilience smoke (force a failure/slow response) | ⏳ recommend manual check on a preview: temporarily throw in a page loader and confirm the error boundary + skeleton render. Automated coverage lands in Phase LR6 (Playwright). |

Residual risk: the resilience states are proven by static + unit + the Next boundary
contract, but not yet by an end-to-end browser test that forces a data-source failure.
That browser proof is scheduled for the Playwright harness (P1.7 / Phase LR6).

## Phase LR2 — P0.2 Email health surface + failure alerting

Date: 2026-07-01 · Branch: `feat/launch-readiness`

The SES composers, adapter auto-switch, and PII-free bodies already existed. This
phase adds the admin-visible health surface and never-silent failure handling. SES
DNS, production access, and SMTP creds remain operator steps (see below).

New:
- `src/lib/email/adapter.ts`: wraps the nodemailer adapter so EVERY send (app
  composers, crons, Payload auth emails, email OTP) is recorded once. Failures are
  logged at error level and the log write is guarded so it can never break a send.
- `src/lib/email/meta.ts`: PII-free helpers (salted recipient hash, bare domain,
  category from header or subject, error sanitizer). Pure and unit tested.
- `src/lib/email/health.ts`: `computeEmailHealth` rollups (24h/7d/30d, failure rate,
  recent failures, SES-configured, alert flag). Pure over a minimal payload shape.
- `src/collections/EmailSendLog.ts`: append-only, super-admin read, PII-free, 90-day
  retention. Registered in `payload.config.ts`.
- `GET /api/v1/admin/email-health` (super admin; 503 when alerting) and
  `POST /api/v1/admin/email-test` (super admin; sends only to the caller's own email,
  never a relay).
- Migration `20260702_054408_add_email_send_log` (additive: table + enums + indexes;
  down() reverses). Generated offline (config-vs-snapshot), not applied to prod.
- `src/lib/__tests__/emailHealth.test.ts` (8 tests).

Edits:
- App composers (`emailEvents.ts` x7, both reminder crons, `GameReports`, guardian
  hook) tag sends with the `x-cmba-email-category` header for precise health labels.
- `ttl-sweep` cron now also sweeps `email-send-log` past ~90 days.
- Fixed two em dashes in existing email copy while adding the category headers.
- `docs/SES_SETUP.md` Step 6 and `docs/OPERATOR_ACTIONS.md` updated for in-app
  verification (test-send + health endpoint) and the new migration.

### Gate
| Check | Result |
|---|---|
| `npx tsc --noEmit` | ✅ clean |
| `npm run lint` | ✅ no warnings or errors |
| `npm test` | ✅ 328/328 pass (45 files, +8 email) |
| `npm run generate:types` | ✅ `email-send-log` types present, in sync |
| Migration generated | ✅ additive, offline (no prod contact); apply is an operator step |
| No em/en dashes in new files | ✅ verified |

Residual risk / operator blockers (cannot be closed from the repo):
- SES DNS (DKIM/SPF/DMARC via RAMP), production access, and SMTP creds in Vercel.
- Applying the migration to the ca-central-1 DB.
- Real end-to-end delivery of password reset, MFA OTP, and reminders is verifiable
  only after the above, using the new test-send + health endpoints (SES_SETUP Step 6).

## Phase LR3 — P0.4 Independent assurance package

Date: 2026-07-01 · Branch: `feat/launch-readiness`

The assurance docs already existed and were substantive (STRIDE threat model with a
textual DFD, PIA, processor register, pentest readiness, security.txt). This phase
closes the specific gaps the module called out. Docs and CI config only, no src change.

- `docs/SECURITY.md`: added an explicit OWASP ASVS 5.0 chapter crosswalk (V1..V17,
  each mapped to the control, file, and status, with N/A recorded for OAuth/OIDC and
  WebRTC) and a NIST SP 800-63B-4 authentication crosswalk (AAL, memorized secrets,
  authenticator types, verifier throttling, session, recovery, audit). Refreshed the
  stale phase-status table to current reality; added a last-reviewed date.
- `docs/THREAT_MODEL.md`: added a rendered Mermaid data flow diagram with trust
  boundaries alongside the existing textual DFD.
- `docs/EXTERNAL_ASSESSMENT_SCOPE.md` (new): one-page scope + readiness brief for the
  penetration testing firm and the privacy reviewer.
- `docs/DAST_ZAP.md` + `.zap/rules.tsv` + `.github/workflows/dast-zap.yml` (new):
  interim OWASP ZAP baseline scan wired (manual workflow + local docker recipe + rule
  tuning + a results log). Advisory, not a merge gate.
- security.txt disclosure contact confirmed present (`security@cmba.ab.ca`).

### Gate
| Check | Result |
|---|---|
| `npx tsc --noEmit` | ✅ clean (no src change) |
| `npm run lint` | ✅ clean |
| `npm test` | ✅ 328/328 pass |
| No em/en dashes in new files | ✅ verified |

Residual risk / external (cannot be closed from the repo):
- The independent penetration test and third-party security/privacy review are not
  yet done (firm to be engaged).
- The interim ZAP scan has not been run: it needs a reachable preview or production
  URL. Config and workflow are ready; results table in `docs/DAST_ZAP.md` is "pending".
- DPAs with Supabase, AWS, Vercel remain unsigned; sub-processor Canada-residency to
  be confirmed. Named Privacy Officer + US-processor board decision still open.

## Phase LR4 — P1.5 Observability (privacy respecting)

Date: 2026-07-02 · Branch: `feat/launch-readiness`

Wired error monitoring (Sentry) + product analytics + Web Vitals (Vercel Web
Analytics + Speed Insights) per the chosen stack, all privacy-respecting and OFF
until env is set, so the build and local dev never phone home.

New:
- `src/lib/observability/sentry.ts`: `scrubEvent` (removes user/IP, cookies, auth and
  nonce headers, request body, query strings), `sentryInitOptions` (sendDefaultPii
  off, no session replay, low trace sampling), `serverDsn`, `sentryEnvironment`. Pure
  and unit tested.
- `src/lib/observability/events.ts`: `trackEvent` (Vercel analytics, anonymous and
  aggregate, no user identifier) + `captureClientError` (dynamic Sentry import,
  guarded).
- `src/instrumentation.ts`: server/edge Sentry init when a DSN is set + `onRequestError`.
- `src/components/Observability.tsx`: browser Sentry init (guarded) + `<Analytics/>`
  + `<SpeedInsights/>`, mounted in the root layout.
- `src/lib/__tests__/sentryScrub.test.ts` (7 tests).

Edits:
- Error boundaries (`global-error.tsx`, `(frontend)/error.tsx`) now report to Sentry
  via `captureClientError` (no-op when off).
- Engagement events fired on challenge submit and quiz completion (anonymous, no PII).
- `.env.example`: SENTRY_DSN / NEXT_PUBLIC_SENTRY_DSN / SENTRY_ENVIRONMENT + analytics note.
- Disclosure: privacy policy (`src/content/legal.ts`, bumped to 2026-07-01) now lists
  Sentry + Vercel Analytics, states diagnostics carry no PII and are processed
  outside Canada, no advertising, no child profiling; also fixed 3 em dashes in the
  legal copy. Processor register + PIA updated with both processors.

Under-18 gate: analytics is cookieless and aggregate with NO user identifier and
Sentry sends no user context, so children are never profiled. Engagement events carry
only non-personal enums (e.g. a pass flag). IP handling: the csp-report sink already
stores no IP; Sentry `scrubEvent` removes IP; Vercel Analytics does not expose IP to us.

### Gate
| Check | Result |
|---|---|
| `npx tsc --noEmit` | ✅ clean |
| `npm run lint` | ✅ clean |
| `npm test` | ✅ 335/335 pass (46 files, +7) |
| `node scripts/audit-ci.mjs` | ✅ 0 un-allowlisted high/critical after adding the 3 deps |
| No em/en dashes in new files | ✅ verified; also removed 3 from existing legal copy |
| Production build | Verified on Vercel deploy (manual Sentry instrumentation, no next.config change, so build risk is low) |

Residual / operator: Sentry DSN + EU project + DPA, enable Vercel Analytics in the
dashboard, sync the PolicyVersions global to the new privacy version. Full runtime
proof (real events, PII-free captures) is confirmable only on a deploy with the DSN set.

## Phase LR5 — P1.6 Own schedule and standings

Date: 2026-07-02 · Branch: `feat/launch-readiness`

The app already served its own data with a TeamLinkt fallback. This phase makes the
ownership honest, fresh, and provable, and stages the cutover (flag stays true until
the operator imports a season).

- `src/lib/cmbaSchedule.ts`: added `getEventsWithSource` / `getStandingsWithSource`
  returning a `source` of `own` | `legacy` | `empty`; kept `getEvents`/`getStandings`
  as wrappers.
- `calendar` and `standings` pages: header and footer copy is now conditional on the
  source, so it only says "from CMBA Connect" when serving our own data and "via
  TeamLinkt" while falling back. Removes the misleading "straight from TeamLinkt" line.
- `src/lib/csvImport/commit.ts`: a games or teams commit now recomputes standings for
  the affected divisions immediately (best-effort, outside the transaction; the
  nightly cron is the safety net), so standings are fresh after an import instead of
  waiting until the next night.
- New `POST /api/v1/admin/standings/recompute` (admin): force a recompute of one
  division or all, for manual fixes.
- `src/lib/__tests__/cmbaScheduleSource.test.ts` (6 tests) proves own data is served
  first and TeamLinkt is used only when ours is empty.
- Cutover runbook added to `docs/OPERATOR_ACTIONS.md` (import, verify own data, flip
  `FEATURE_LEGACY_TEAMLINKT=false`, monitor, then P2.10 consolidation).

`FEATURE_LEGACY_TEAMLINKT` stays `true` (no season seeded yet); flipping it is the
operator step in the runbook.

### Gate
| Check | Result |
|---|---|
| `npx tsc --noEmit` | ✅ clean |
| `npm run lint` | ✅ clean |
| `npm test` | ✅ 341/341 pass (47 files, +6) |
| No em/en dashes in new files | ✅ verified |

Residual / operator: import a real season, verify the source note reads "from CMBA
Connect", then flip the flag. Browser-level own-data proof lands with Playwright (LR6).

## Phase LR6 — P1.7 End-to-end, accessibility, performance harness

Date: 2026-07-02 · Branch: `feat/launch-readiness`

Added a browser-level test harness. It targets a base URL rather than booting the app
(the app needs a database and env to run), so it runs against a Vercel preview or a
locally started server, never against a machine with production env loaded.

New:
- `playwright.config.ts` (desktop Chromium + Pixel 5 mobile projects, base URL from
  `PLAYWRIGHT_BASE_URL`).
- `e2e/public.spec.ts`: loads home, schedule, standings, rules, login and runs an axe
  WCAG 2 A/AA scan on each (no serious/critical), plus the branded 404. Runs anywhere.
- `e2e/security.spec.ts`: adversarial matrix for an anonymous caller (protected pages
  redirect to login; `/api/users` 403 and admin APIs 401/403; enforcing strict-nonce
  CSP + security headers present; invalid login rejected). Runs anywhere.
- `e2e/journeys.spec.ts`: authenticated journeys (sign in and MFA challenge, account
  and certifications, challenges, quizzes), guarded to skip unless `E2E_EMAIL` /
  `E2E_PASSWORD` are set for a seeded account.
- `lighthouserc.cjs`: mobile Lighthouse budget over `/`, `/schedule`, `/standings`
  (the 3D home is held to the budget): accessibility >= 0.9 (error), LCP <= 4.5s, TBT
  <= 800ms, CLS <= 0.1 (errors), FCP/interactive/performance as warnings.
- `.github/workflows/e2e.yml`: runs Playwright + Lighthouse against `E2E_BASE_URL`
  (repo variable) or a manual dispatch URL; no-op (non-blocking) until a target is
  set, so it never blocks unrelated PRs and becomes a gate once a preview URL exists.
- `vitest.config.ts`: scopes Vitest to `src/**/*.test.ts` and excludes `e2e/`, so the
  two runners do not collide. `e2e/` excluded from the root tsconfig.
- Scripts: `test:e2e`, `test:e2e:ui`, `lhci`. `.gitignore` updated for report dirs.
- `e2e/README.md`: how to run locally, against a preview, and in CI.

### Gate
| Check | Result |
|---|---|
| `npx tsc --noEmit` | ✅ clean (e2e excluded, run by Playwright) |
| `npm run lint` | ✅ clean |
| `npm test` (vitest) | ✅ 341/341 pass (unchanged; e2e excluded from vitest) |
| `npx playwright test --list` | ✅ 28 specs compile across 3 files, 2 projects |
| `node scripts/audit-ci.mjs` | ✅ still 0 un-allowlisted (new deps are devDependencies) |
| No em/en dashes in new files | ✅ verified |

Honest limitation: I authored and compiled the specs and Lighthouse config but did
NOT execute the browser run here (no target deploy and no browser binaries in this
environment). The e2e/a11y/perf gate activates when Vercel preview deploys are enabled
and `E2E_BASE_URL` is set (operator step); the first CI run may need minor selector or
budget tuning against the real deploy. The authenticated journeys additionally need a
seeded test account (`E2E_EMAIL`/`E2E_PASSWORD`).

## Phase LR7 — P2.8 Discovery and offline

Date: 2026-07-02 · Branch: `feat/launch-readiness`

- `src/app/robots.ts`: public crawlable; member, admin, API, guardian disallowed;
  points at the sitemap.
- `src/app/sitemap.ts`: static public routes plus every published CMS page (degrades
  to the static routes if the CMS query fails).
- `src/app/manifest.ts`: installable web manifest (standalone, Calgary black theme).
- Structured data via a nonce-stamped, `<`-escaped `JsonLd` component
  (`src/components/JsonLd.tsx`): `SportsOrganization` site-wide in the layout, and up
  to 25 upcoming `SportsEvent` items on the schedule.
- Social share image generated on the fly (`src/app/(frontend)/opengraph-image.tsx`,
  1200x630, on brand) plus Open Graph + Twitter metadata and `metadataBase` in the
  layout.
- Offline: `public/sw.js` (network-first for /schedule, /calendar, /standings so the
  last-seen copy is available offline; stale-while-revalidate for static assets; no
  member data cached) registered in production by `ServiceWorkerRegister`.
- Documented the one controlled `dangerouslySetInnerHTML` (JSON-LD) in SECURITY.md.

CSP note: robots.txt, sitemap.xml, and manifest.webmanifest are served outside
middleware (excluded extensions); the JSON-LD scripts carry the request nonce so they
pass the strict-nonce CSP; the service worker is same-origin (`worker-src 'self'`).

### Gate
| Check | Result |
|---|---|
| `npx tsc --noEmit` | ✅ clean |
| `npm run lint` | ✅ clean |
| `npm test` | ✅ 341/341 pass |
| No em/en dashes in new files | ✅ verified |
| Route output (/robots.txt, /sitemap.xml, /manifest.webmanifest, OG image) | Verified on Vercel deploy (not run locally; needs the build + DB env) |

Residual: validate the JSON-LD with Google Rich Results and the manifest/SW in a
mobile browser once deployed. Provide brand-specific OG art later if desired (the
generated card is the default).

## Phase LR8 — P2.9 Communication and feedback

Date: 2026-07-02 · Branch: `feat/launch-readiness`

- Weekly family digest: already implemented (weekly-digest cron + `emailWeeklyDigest`,
  PII-free, over SES). Verified present; no change needed.
- Site-wide search (new): `src/lib/search/site.ts` searches the rulebook (existing
  engine), published CMS pages, and schedule entities (teams, venues). PII-free, never
  searches members. Public `GET /api/v1/search` + a server-rendered `/search` page
  (works with no client JS under the strict CSP).
- Season survey (new): `SeasonSurvey` + `SurveyResponse` collections (migration
  `20260702_063142_add_season_surveys`), `POST /api/v1/surveys/[id]/respond` (auth,
  one response per member, validated) and `GET /api/v1/surveys/[id]/results`
  (aggregate, gated on showResults or admin). `/survey` page renders the open survey
  form and, when published, aggregate results with a visible bar chart. Individual
  responses are admin-only and text answers are never exposed (count only), so no one
  is profiled.
- Unit tests: `surveyAndSearch.test.ts` (5) cover aggregation (rating/choice/text,
  text never exposed) and search grouping/links.

### Gate
| Check | Result |
|---|---|
| `npx tsc --noEmit` | ✅ clean |
| `npm run lint` | ✅ clean |
| `npm test` | ✅ 346/346 pass (48 files, +5) |
| `npm run generate:types` | ✅ survey collections present, in sync |
| Migration generated offline | ✅ additive (2 new tables + enums); operator applies |
| No em/en dashes in new files | ✅ verified |

Residual / operator: apply the survey migration; create and open a survey in the
admin to activate `/survey`.

## Phase LR9 — P2.10 Consolidation (staged) + Later decisions

Date: 2026-07-02 · Branch: `feat/launch-readiness`

- P2.10: the schedule/standings architecture is already single-path (cmbaSchedule is
  the data layer, standings/ the engine, teamlinkt fallback-only + config). The only
  remaining consolidation (deleting the legacy teamlinkt getters and the fallback
  branch) is STAGED because removing it now would break the still-active TeamLinkt
  fallback (flag is true, no season imported). Marked the legacy functions clearly in
  `src/lib/teamlinkt.ts` and recorded the exact deferred deletion steps in
  `docs/DECISIONS.md` (D1) and the cutover runbook.
- Later decisions recorded in `docs/DECISIONS.md`: registration and payments in house
  vs TeamLinkt (D2, board decision pending, recommendation noted), push with the
  native apps (D3, deferred, notify.ts is push-ready), bilingual content (D4,
  deferred, noted for the Alberta and Canada context).

### Gate
| Check | Result |
|---|---|
| `npx tsc --noEmit` | ✅ clean |
| `npm run lint` | ✅ clean |
| `npm test` | ✅ 346/346 pass |
| No em/en dashes in new files | ✅ verified |

## Launch Readiness — closing summary

Date: 2026-07-02 · Branch: `feat/launch-readiness` (10 commits off `feat/backend`)

All items in docs/CRITICAL_REVIEW.md are addressed. The repo had already advanced past
that snapshot (CSP was on the strict-nonce profile by default, the assurance docs
existed, and cmbaSchedule already served own data with a TeamLinkt fallback), so this
work closed the genuinely-remaining gaps:

- P0.1 route-level error/loading/not-found/empty states + global error boundary.
- P0.2 admin email-health surface + never-silent failure logging (code + runbook).
- P0.3 CSP: already strict-nonce and enforcing (verified; no change needed).
- P0.4 ASVS 5.0 + NIST 800-63B-4 crosswalks, rendered DFD, interim ZAP config, one-page
  assessor scope.
- P1.5 Sentry + Vercel Analytics + Web Vitals, privacy respecting, disclosed.
- P1.6 own-data source-awareness + honest copy + post-commit recompute + cutover runbook.
- P1.7 Playwright + axe + Lighthouse harness wired to CI (activates on a preview URL).
- P2.8 robots, sitemap, structured data, generated OG image, manifest, offline SW.
- P2.9 site-wide search + season survey with visible aggregate results.
- P2.10 consolidation staged (single-path already) + Later decisions recorded (D1-D4).

Final gate (2026-07-02): tsc clean, lint clean, 346/346 unit and integration tests
pass, dependency audit 0 un-allowlisted, payload types in sync, 28 e2e specs compile.

### What still needs an external service or decision before public registration
These are the operator/board items this work cannot perform (documented in
OPERATOR_ACTIONS.md, DECISIONS.md, and the processor register):
1. SES: DKIM/SPF/DMARC via RAMP, production access, SMTP creds; then verify with the
   in-app test-send + health endpoint.
2. Apply the two additive migrations (email_send_log, season_surveys).
3. Enable Sentry (EU project + DSN) and Vercel Analytics; sync the PolicyVersions
   global to the new privacy version.
4. Import a real season, verify /schedule and /standings read "from CMBA Connect",
   then set FEATURE_LEGACY_TEAMLINKT=false and monitor; afterward the P2.10 code strip.
5. Enable Vercel preview deploys and set E2E_BASE_URL to activate the e2e/a11y/perf CI
   gate; run the interim OWASP ZAP scan against the preview and record it.
6. Commission the independent penetration test and third-party privacy review; sign the
   Supabase, AWS, and Vercel DPAs; name the Privacy Officer; board decision on
   US-headquartered processors.
7. Board decision on registration and payments (D2).

---

## Member Cards — /account/card incident + credential gating (2026-08-05)

- **Crash fixed:** `/account/card` threw `ERR_OSSL_UNSUPPORTED` (createPrivateKey could
  not parse `MEMBERCARD_SIGNING_PRIVATE_KEY`) → error boundary showed "Account
  Unavailable". `keys.normalizePem()` now tolerates escaped-`\n` / quote-wrapped env
  keys; the card page + issuance mint are wrapped in try/catch so a signing failure
  degrades gracefully (card without QR) instead of crashing.
- **Card gating:** the member card is now gated on completed required credentials
  (reuses `evaluateMember`). An incomplete member sees a clear "Your card isn't active
  yet" checklist (missing / expired / complete, with course links); no QR is minted for
  an incomplete member. Eligible → active card + QR.
- **Known follow-up:** the signing key value in the host env still does not parse on the
  Node 24 runtime even after newline-normalization — regenerate it as a standard PKCS8
  Ed25519 PEM and re-set `MEMBERCARD_SIGNING_*` so eligible coaches get a working QR.

<!-- 2026-08-05: signing key rotated to a fresh PKCS8 Ed25519 keypair; this line forces a production redeploy so the new MEMBERCARD_SIGNING_* env vars take effect. -->

---

# Live browser bugfix, branch feat/live-bugfix (2026-08-27)

Fixes for defects found by a human directed browser session against production,
plus what that session could not reach. Baseline for every "before" measurement is
`origin/main` at 30190d3, which is what was deployed at the time.

## Note on where the defects actually lived

The brief warned that the local checkout might lag production. It did, in both
directions, and that mattered:

- Local `main` was 22 commits behind `origin/main`, so the source that appeared to
  be deployed was not. Confirmed by fetching the live stylesheet and matching
  `.reveal{opacity:0}` against each candidate tree.
- A local branch `feat/mobile-audit` already contained a fix for defect 1, unpushed,
  on top of that stale `main`. This branch starts from `origin/main` and ports only
  the reveal fix, on the operator's decision.

## Environment used for verification

No Postgres or Docker was present, and `.env` pointed `DATABASE_URL` at the
production ca-central-1 project. Booting the app against production to run a browser
suite would have written rate limit and client event rows to live data, so it was not
done. Instead a throwaway PostgreSQL 16 instance was started on port 55432, and the
Payload migrations were applied to it. All local measurements below therefore come
from a production build (`next build && next start`) against an empty but real
database. Where the empty database changes what a page shows, it is called out.

An earlier attempt to run against a deliberately unreachable database was abandoned:
Payload raised unhandled rejections that destabilised the server to the point where
it began answering static assets with 500, which silently produced a page with no CSS
and a full set of meaningless "passing" measurements.

## P0 defect 1: above the fold content invisible until scroll

**Before.** `globals.css` set `.reveal { opacity: 0 }` and a `GlobalFX`
IntersectionObserver added `.in`. Everything wearing `.reveal` was hidden from the
moment the HTML arrived until React had hydrated and the effect had run. On `/login`
that is the whole sign in form.

**Why the existing suite missed it.** `e2e/public.spec.ts` asserted
`expect(h1).toBeVisible()`, and Playwright's visibility check tests layout, not
paint. An element at opacity 0 still has a box and still counts as visible. That
assertion passed against the broken build.

**After.** `.reveal` is an inert marker with no visual effect. The hidden state moved
to `.reveal-armed`, applied only by JavaScript and only to elements more than 120px
below the fold. Content renders visible with no script at all; elements already on
screen are never hidden; `prefers-reduced-motion` skips arming entirely; and the
effect cleanup un-arms anything that never reached `.in`, so nothing can be stranded.

**Evidence** (`e2e/first-paint.spec.ts`, mobile-chrome):

| Target | Production (before) | This branch (after) |
|---|---|---|
| `/login` heading and email field painted above the fold | FAIL | PASS |
| `/login` renders with HTML and CSS alone | FAIL | PASS |
| `/standings` heading and first control painted above the fold | FAIL | PASS |
| `/standings` renders with HTML and CSS alone | FAIL | PASS |
| Whole file, all six routes | 4 failed / 15 passed | 19 passed |

The 120px arming margin came from a measurement, not a guess: an element sitting
exactly on the fold was armed by the layout read at mount and then found
intersecting a moment later once fonts settled, and was caught mid transition at
effective opacity **0.899**.

## P0 defect 2: standings TeamLinkt embed rendered as a grey slab

**The reported hypothesis was wrong.** The iframe had a well formed `src`:
`https://leagues.teamlinkt.com/calgaryminorbasketballassociation/Standings?iframe`.

**Actual root cause, proved with curl.** TeamLinkt truncates the league slug to 32
characters, so the real slug ends `associatio` with no trailing `n`. Ours carried the
extra character. An unknown slug is answered with a 302 to TeamLinkt's marketing site
rather than a 404:

```
leagues.teamlinkt.com/calgaryminorbasketballassociation/Standings?iframe
  -> 302 https://www.teamlinkt.com/our-leagues/      (matches *.teamlinkt.com, allowed)
  -> 308 https://teamlinkt.com/our-leagues/          (APEX: not matched by the wildcard)
  -> 200 https://teamlinkt.com/solutions/for-clubs-and-associations
```

A CSP host wildcard matches subdomains but not the apex, so `frame-src
https://*.teamlinkt.com` blocked the final hop, with nothing in the console pointing
at the cause. Every slug tested, including nonsense ones, produced the same redirect,
which is what confirmed the host no longer serves that URL shape at all.

**Also stale: the season id.** `TEAMLINKT_SEASON_ID` was `50938`, the "2026 Spring
League", which finished on 10 June 2026. The current season is `58270`, "26-27 Calgary
Club Premier League".

**After.** Slug corrected to `calgaryminorbasketballassociatio` and season to `58270`,
both with comments explaining why they look wrong. The apex added to `frame-src` so an
apex redirect can never be silently blocked again, which does not widen anything
meaningfully since the wildcard already covered the domain. The embed now detects that
it never loaded (a CSP refusal never fires `load`) and swaps in a plain explanation
plus a working link, no longer paints a white slab while loading, and is no longer
lazy, because in the fallback path it is the page's main content and a frame never
scrolled to would never fire `load` for the timeout to read.

**Evidence.**

```
before: curl -sSI ".../calgaryminorbasketballassociation/Standings"  -> 302
after:  curl -sSI ".../calgaryminorbasketballassociatio/Standings"   -> 200
```

`src/lib/__tests__/teamlinktConfig.test.ts` guards this offline: 3 of its 4
assertions fail when `src/lib/teamlinkt.ts` is reverted to the `origin/main` version,
and all 4 pass on this branch.

## P0 defect 3: schedule shows zero games. This is a DATA problem

Diagnosed before changing behaviour, as instructed. It is not a query, filter,
timezone, or publish state bug.

**Evidence.**

1. Production reads its own database, not TeamLinkt. The live page says "Live
   schedule data from CMBA Connect" and its division filter offers exactly one
   division, `U13 Boys A`, which is seed data rather than a real season.
2. TeamLinkt's own feed for the association returns 298 events, and every one of them
   is in the past: earliest `2026-04-11`, latest `2026-06-10`, with **0** on or after
   today (2026-08-27). Distribution: April 148, May 100, June 50.
3. The current season does exist in TeamLinkt, with divisions, teams, and venues
   configured, but **no games**. `POST leagues/getAllEvents/34176` with
   `season_id=58270` returns `recordsTotal: 0`.
4. Standings for that season are empty as well: `getStandings/34176/58270` returns `[]`.

**Conclusion.** The 2025-26 season ended on 10 June 2026. The 2026-27 schedule has not
been published in TeamLinkt, and no season has been imported into CMBA Connect. There
is genuinely nothing to show and nothing to import today. **This needs the operator,
not a code change.**

**What changed anyway.** The empty state no longer reads like a broken page. It now
gives the date of the last recorded game, says the next schedule is not published yet,
and offers last season's results and the TeamLinkt schedule. The date is derived from
the data rather than written into the copy, so it cannot go stale. Filtering to an
empty division is handled separately and offers a way back to all divisions.

## P1 defects

**4. Hero display type clipped.** `leading-[0.84]` is deliberate and worth keeping, but
a line box under 1em cannot contain the glyph box, and the `overflow: hidden` masking
the rise animation cut the tops and bottoms off. The mask now clears the glyph box with
a matching negative margin so nothing moves, and the animation start goes to 130%.
Measured mask clearance after the fix: **17.0px desktop, 4.1px mobile**, against an em
box overflow of 0.08em. Confirmed visually at both breakpoints.

**5. Two schedule routes.** Every nav surface was labelled SCHEDULE and pointed at
`/calendar`, while `/schedule` served identical content by re-export. `/schedule` is now
the real page and `/calendar` 308s to it. Verified: `curl /calendar -> 308 /schedule`.
Header, MobileNav, FloatingNav, Footer, the homepage, program pages, the assistant
prompt, the sitemap, and the service worker offline list all updated.

**6. Contradictory data story.** Settled as split by job rather than by plumbing: look
things up in CMBA Connect, do things in TeamLinkt. True regardless of which side the
data is read from, so it survives the season import. The "Managed in TeamLinkt" panel,
which never said managed how, became "Do this in TeamLinkt". The real source is still
stated, as a footnote.

**7. Interior heroes.** Tightened on small screens only. Measured on iPhone 13
(390x664): `/game-report` heading at 97px and the Concern button at 434px, both on the
first screen.

## Additional defects found while verifying, not in the brief

**Sign in form below the fold on a phone.** Measured at **835px on an iPhone 13**,
171px past the 664px fold, and at opacity 0 because the reveal correctly armed it. A
member arriving to sign in read two explanatory cards and four hub links, then had to
scroll. The orientation blocks now sit below the form they explain. Email field now at
**332px**. The distinction between a CMBA Connect training account and TeamLinkt
registration, which is the best thing about this page, is untouched.

**Red buttons failed WCAG AA in the light theme, at 3.13:1.** Light theme remaps
`--c-white` to near-black so `text-white` reads correctly once dark cards turn white,
but CMBA red does not flip, so white on red became near-black on red for the primary
button on every page, Sign In included. Pre-existing and present on production. It was
invisible to axe on `/login` and `/standings` only because the reveal bug and the broken
embed hid those buttons from the scan, so fixing the P0 defects is what exposed it.
Red surfaces now restore the token locally, correcting every descendant at once.

axe serious and critical violations, Pixel 5, local build:

| Route | Before this fix | After |
|---|---|---|
| `/login` | 2 | **0** |
| `/schedule` | 3 | **0** |
| `/standings` | 2 | 1 (inside TeamLinkt's own iframe) |
| `/rules` | 13 | **0** |
| `/` | 8 | 7 |

The `/rules` count was an artefact: those nodes were sampled mid animation. With a
4 second settle instead of 1.2 they resolve to zero. Recorded because it would
otherwise look like a regression.

**Five CMS pages linked but never published.** `src/content/programPages.ts` defines
key dates, meeting minutes, spring league, summer camps, and women in coaching.
That file is seed data, and none of the five were ever seeded. `src/lib/cmbaLinks.ts`
links all five from the homepage, schedule, resources, parent hub, and coach clinics.
**All five return the 404 page on production**, verified directly. The site's busiest
pages each carried a card leading to a dead end.

This survived every previous check because the app answers unknown URLs with the
branded 404 body under an HTTP **200**, so any link checker trusting status codes
reports the site as clean. `src/lib/cmsPages.ts` now asks, in one cached query, which
of the five are published, and each link is hidden until its page exists. They will
reappear on their own once seeded.

**`upgrade-insecure-requests` broke local WebKit testing.** The directive keys off
`NODE_ENV`, and `next start` is production, so a build served over plain http told the
browser to rewrite every asset to `https://localhost`, where nothing listens. Chromium
hides this by exempting localhost; WebKit obeys it, so the entire stylesheet failed and
the mobile Safari project rendered unstyled HTML while still reporting confident
numbers. Now scoped to loopback hosts, along with HSTS, which should never pin
localhost. Production is provably unaffected: a real deployment is never loopback.

## Full route sweep

All 29 public routes on an iPhone 13 viewport: HTTP status, primary heading present
and painted at full opacity, no horizontal overflow, no faded first screen content,
and every internal link target resolving to a real page rather than the 404 body.

```
29/29 routes: heading painted, no overflow, no faded first-screen content
26 internal link targets checked: no dead internal links
```

## Gate results

| Check | Result |
|---|---|
| `npx tsc --noEmit` | clean |
| `npm run lint` | clean, 0 warnings |
| `npm test` (vitest) | 654 passed, 71 files (650 before, +4 new guards) |
| `npm run build` | compiles |
| `e2e/first-paint.spec.ts`, 3 device projects | 57 passed |
| Route sweep | 29 routes clean, 0 dead links |

## Residual risks and what still needs a decision

1. **The schedule is empty and no code can fix it.** CMBA has not published the 2026-27
   schedule in TeamLinkt, and no season is imported into CMBA Connect. Operator action.
2. **Five CMS pages are unpublished.** Their links are now hidden rather than dead, but
   the content is written and unused, and the key dates copy describes Spring 2026, which
   has passed. Seed or author them, then refresh the dates.
3. **Verify the Vercel environment.** If `TEAMLINKT_LEAGUE_SLUG` or `TEAMLINKT_SEASON_ID`
   are set as project env vars, they override the corrected code defaults and the embed
   stays broken. Confirm they are absent or updated to
   `calgaryminorbasketballassociatio` and `58270`.
4. **Unknown URLs return HTTP 200.** The 404 body renders correctly, but the status code
   is 200, so search engines can index every bogus URL as a real page and link checkers
   cannot detect dead links. Not fixed here: it stems from streaming a dynamically
   rendered page, where the status is committed before `notFound()` is reached. Worth a
   dedicated change.
5. **Homepage still has 7 axe violations**, all pre-existing: decorative numerals at
   `text-cmba-red/25` (1.55:1), chips at `bg-cmba-red/15` (4.09:1, just under the 4.5
   threshold), and a `bg-white` block that inverts to near-black in the light theme.
   Outside this brief, but `e2e/public.spec.ts` will stay red on `/` until they are dealt
   with. That spec was already failing on production before this branch.
6. **No JavaScript testing has a caveat.** The root layout reads the CSP nonce, forcing
   dynamic streaming, so with script disabled Next never assembles `<main>` on any route,
   on any branch. The test assembles the page once with script on, strips the classes the
   observer added, and replays that markup with JavaScript disabled against the real
   stylesheet. It genuinely tests whether CSS hides content; it does not test Next's
   streaming fallback, which has no script-free path by design.
7. **Local verification ran against an empty database.** Layout, visibility, overflow, and
   link integrity do not depend on row counts, but the populated-schedule rendering path
   was exercised only against production, read only.

## Final state, re-run after the last commit

| Check | Result |
|---|---|
| `npx tsc --noEmit` | clean |
| `npm run lint` | clean, 0 warnings |
| `npm test` | 654 passed, 71 files |
| `npm run build` | compiles |
| `e2e/first-paint.spec.ts` on desktop-chromium, mobile-chrome, mobile-safari | **57 passed**, exit 0 |
| Route sweep, 29 routes | headings painted, no overflow, 0 dead links |

Two late findings, both from re-reading computed styles rather than trusting a
screenshot:

- The TeamLinkt frame's backdrop used the `bg-white` utility, which resolves through
  the flipping `--c-white` token, so it painted near-black in the light theme and a
  white slab in the dark one. Now a literal `#ffffff`, applied only once loaded. The
  page looked fine only because TeamLinkt's own content paints over it on arrival.
- The `/standings` heading wraps to two lines on a phone and its font bounding boxes
  overlap by 15.2px at leading 0.84. That is ascent and descent metrics, not ink: both
  lines are all caps with no descenders, leaving roughly 6px of real clearance.
  Screenshots at 390px and at desktop confirm the glyphs are complete and do not
  collide. Deliberately left as designed.

One process note worth recording. A mid-run suite failure on the desktop homepage
(`page.goto` exceeding 60s) was **not** a defect: several ad hoc browser scripts were
hitting the single-worker local server at the same time as the suite. On a clean
server the same routes answer in 0.02s to 0.33s and the suite passes 57 of 57. Worth
remembering before chasing a timeout as a performance regression.

---

# Persistent TeamLinkt league bar, branch feat/teamlinkt-bar (2026-08-27)

A slim always-visible bar under the site header on every frontend route, linking to
the TeamLinkt Schedule, Standings, and score reporting. Branched from
feat/live-bugfix at d5f63b9 on the operator's decision, so it inherits the reveal
fix and the first-paint harness rather than working around them.

## The brief's URLs were dead, and were changed

The brief specified the league slug `calgaryminorbasketballassociation`. Verified
twice, both league URLs answer **302 to www.teamlinkt.com/our-leagues/**, TeamLinkt's
marketing page. TeamLinkt truncates the slug to 32 characters, so the working one
drops the final "n". Shipping the brief literally would have put two of the bar's
three links on a marketing page on every page of the site, which is the opposite of
the bar's stated purpose. Confirmed with the operator before changing it.

```
/calgaryminorbasketballassociation/Schedule    -> 302  (the brief's URL)
/calgaryminorbasketballassociation/Standings   -> 302  (the brief's URL)
/calgaryminorbasketballassociatio/Schedule     -> 200  (shipped)
/calgaryminorbasketballassociatio/Standings    -> 200  (shipped)
https://app.teamlinkt.com                      -> 200  (shipped)
```

Guarded by `src/lib/__tests__/teamlinktBarLinks.test.ts`, which pins the slug, its
length, the paths, the host, and that no destination uses the apex host that the CSP
frame-src wildcard would not match.

## Sticky decision: desktop only, and why

The bar pins under the header from the lg breakpoint and scrolls away below it.

Vertical space is the scarcest resource on this site on a phone. A 390x844 iPhone 13
gives Playwright a 664px viewport, of which a sticky header already takes the top
57px and a fixed MobileNav takes the bottom 65px. That is 18.4 percent gone before
any content. Pinning a second bar would permanently spend another 45px, about 27
percent of the screen, on chrome. On desktop that argument does not apply and the
bar is more useful pinned.

Measured, so the offset is exact rather than approximately right:

| | scroll 0 | scrolled 900px |
|---|---|---|
| iPhone 13 | header bottom 57, bar top 57, `position: relative` | bar top -843, scrolled away |
| Desktop 1280 | header bottom 98, bar top 98, `position: sticky` | header bottom 65, bar top 65, **0.0px gap** |

`lg:top-[65px]` rather than `lg:top-16` (64px) because the header's own 1px bottom
border makes its pinned edge 65px, and a 1px overlap would eat that border.

Two consequences of pinning were found and fixed rather than left:

- **Sticky asides collided.** `schedule/page.tsx` and `standings/page.tsx` both pin an
  aside at `lg:top-24` (96px), which is above the bar's new pinned bottom edge of
  106px, so they would have slid underneath it. Both raised to `lg:top-28`.
- **WCAG 2.2 SC 2.4.11, Focus Not Obscured.** The pinned band grows from 65px to
  106px, and the project had no `scroll-padding-top` anywhere, so anything scrolled
  into view would land under it. Added `scroll-padding-top: 57px`, and 106px from lg.

## Stacking resolution

Order: header, then the league bar, then AnnouncementsStrip, then the page. Measured
on iPhone 13 with a live announcement rendering:

```
header  0    -> 57
bar     57   -> 102   (45px, no border-top)
strip   102  -> 143
hero h1 190.3
```

**No doubled borders.** The header already ends in `border-b border-cmba-red/60`, so
the bar carries no `border-top`; a border there would composite into a 2px red line.
The bar's own bottom border is `white/10` rather than red, so the stack reads red,
neutral, red instead of three red hairlines inside 86px.

**The hero is higher than before, not pushed down.** The bar costs 45px, so the hero
was tightened on phones only (`pt-16` to `pt-6`, eyebrow `mb-7` to `mb-4`, row `mt-10`
to `mt-6` and `gap-7` to `gap-5`, strip `py-2.5` to `py-2`), all with `lg:` restoring
the original desktop spacing. Net effect on the homepage h1: **205.4px on production,
190.3px with the bar**.

Primary calls to action, iPhone 13, MobileNav pinned at y=599:

| Route | Production (no bar) | With the bar |
|---|---|---|
| `/` "Browse the rules" | 527.6 to 587.6, **11.4px clear** | 504.9 to 564.9, **34.1px clear** |
| `/` "Create account" | 599.6 to 661.6, occluded | 576.9 to 638.9, occluded (moved up 22.7px) |
| `/login` sign in button | 970 to 1014 | 512 to 556, visible |
| `/game-report` first choice | 433.6 to 589.6, visible | 438.6 to 594.6, visible |

"Create account" was already occluded on production and stays occluded; it is the
second of two stacked buttons below the 480px breakpoint. That is a pre-existing
homepage layout issue, not a regression, and it moved 22.7px closer to visible.

At 360x640 "Browse the rules" is occluded by 7.4px. On production it is occluded by
31px at that width, so this is a large improvement but not a fix. Recorded honestly:
that width is still not right, and fixing it means restructuring the two stacked hero
buttons, which is outside this brief.

## The eight required tests

`e2e/teamlinkt-bar.spec.ts`, run on desktop-chromium, mobile-chrome (Pixel 5), and
mobile-safari (iPhone 13): **57 passed**.

| # | Requirement | How it is asserted |
|---|---|---|
| 1 | Renders on every frontend route | homepage, /schedule, /standings, /rules, /login, and a 404, each asserting the nav and all three links are PAINTED, not merely present |
| 2 | Not in the Payload admin | `/admin` answers, and the bar's nav landmark has count 0 |
| 3 | Correct destinations, safe new tab | each href equals the `cmbaLinks` constant, `target="_blank"`, and rel contains both `noopener` and `noreferrer` |
| 4 | Visible with no JavaScript | the raw server bytes are replayed into a JS-disabled context with the real stylesheet |
| 5 | Above the fold on first paint | all three links inside the viewport with `scrollY === 0` |
| 6 | No horizontal overflow | 360x640, 390x844, 834x1112, across `/`, `/schedule`, `/login` |
| 7 | Touch targets | 44x44 with 8px separation below lg, explicitly re-asserted at 360x640 and 390x844 |
| 8 | Homepage stacking | strip starts at or below the bar's bottom edge, and the hero heading is still inside the viewport |

Plus two the brief implies but does not list: a keyboard and focus test, and a
screen-reader-name test asserting every link says both "TeamLinkt" and "new tab".

### Test 4 was wrong at first, and the fix matters

The first version copied the approach used by `first-paint.spec.ts`: render with
script on, strip the classes an observer might have added, replay with script off.
That is necessary for page content, which Next streams. But it **stripped
`reveal-armed`, which is exactly the class that would hide the bar**, so it passed
against a bar that was permanently invisible. Proven, not theorised: with the bar
deliberately made reveal-dependent, test 5 failed and test 4 passed.

The bar is rendered by the root layout, so it lands in the document shell before
`<main>` and before any streaming boundary (verified: the nav is at byte 12255, and
`<main>` starts at 17614). So the test now replays the **raw server response** with
no stripping at all, and asserts that ordering so the test fails loudly if the bar
ever moves inside the streamed region.

### Required proof: tests 4 and 5 fail under the reveal pattern

With `reveal reveal-armed` added to the bar's own markup, rebuilt and re-run:

```
2 failed
  bar and all three links are painted with no JavaScript
  all three links are inside the first screen with no scrolling
```

Both fail on the effective-opacity assertion. Reverted, both pass.

## Design method

The "Ken King Design Pro" agent is not available in this environment, so both passes
were done here, as stated up front.

Spec pass: three independent designs (three-across, scrollable rail, utility-bar
label plus links), each scored by four separate lenses (a parent on a phone in a gym,
Off+Brand fit, WCAG 2.2 AA, and vertical cost), against a measured recon of the real
chrome stack. Review pass: the built component measured and screenshotted at 320,
360, 390, 640, 768, 834, 1024, and 1280, in both themes.

Findings the review pass caught in the built component and fixed:

- **"STANDIN..." truncated on a phone.** Equal-width `flex-1` thirds forced the
  longest label to clip. Items now size to their own label and spread with
  `justify-between`, which also puts the outer targets under the thumbs.
- **Focus ring hidden by the header.** The global ring uses a 3px outward offset, so
  the top edge of the ring on the bar's links painted underneath the sticky header,
  invisible exactly where a keyboard user meets it first. Inset for this component.
- **Desktop right half empty.** Actions moved to the right with the framing line on
  the left, matching the top hat bar and the header's own left and right split.
- **No Calgary red on a phone**, because the topic icons drop below sm for width. The
  external-link glyph is now red there. It doubles as what distinguishes this row
  from the bottom MobileNav, which carries its own SCHEDULE and STANDINGS pointing at
  our pages rather than TeamLinkt's.
- **`role="list"`.** Tailwind preflight sets `list-style: none`, which makes Safari
  with VoiceOver drop list semantics and the item count.
- **`truncate` removed.** Clipping a label to an ellipsis is loss of information under
  WCAG 1.4.10. The type steps down one notch below 360px instead, so every word stays
  whole. Verified at the 320px reflow threshold: no overflow, no clipped label, all
  three targets still 44px tall.
- **`hover:text-white` was dead code.** In the light theme `--c-white` and
  `--cmba-grey-light` are the same value, so the hover changed nothing. The
  background wash does the work in both themes.
- **Header's main nav had no accessible name**, which a second named nav landmark
  directly beneath makes worse. Given `aria-label="Main"`.

## Accessibility

- Semantic `<nav aria-label="League information on TeamLinkt">` with `role="list"`.
- Each link's accessible name is "<Destination> on TeamLinkt, opens in a new tab",
  which starts with the visible label so WCAG 2.5.3 Label in Name holds.
- Tab order asserted structurally (DOM order, no positive tabindex) rather than by
  pressing Tab, because WebKit does not tab to links unless full keyboard access is
  switched on, and driving the key would test a browser preference instead of the
  component.
- axe with wcag2a, wcag2aa and wcag22aa scoped to the bar: **0 serious or critical**,
  in light and dark, on phone and desktop.
- Page-level axe is unchanged from the documented baseline: `/` 7 (all pre-existing),
  `/standings` 1 (inside TeamLinkt's own iframe), `/schedule`, `/rules` and `/login` 0.

## Gate results

| Check | Result |
|---|---|
| `npx tsc --noEmit` | clean |
| `npm run lint` | clean, 0 warnings |
| `npm test` | **660 passed** (654 before, +6 link guards) |
| `npm run build` | compiles |
| `e2e/teamlinkt-bar.spec.ts`, 3 device projects | **57 passed** |
| `e2e/first-paint.spec.ts`, 3 device projects | **57 passed**, no regression |
| Tests 4 and 5 under the reveal pattern | **both fail**, as required |

## Residual risks and things to know

1. **`safe-x` is inert today, and that is fine.** The layout's `viewport` export does
   not set `viewportFit: "cover"`, so `env(safe-area-inset-*)` resolves to 0. Without
   `cover` the browser already insets the viewport away from the notch, so nothing is
   clipped in landscape; the requirement is met by the platform default and the
   utility is there for the day someone opts into `cover`. Enabling `cover` is a
   site-wide change affecting the header and every page, so it was not done here.
2. **360x640 still clips the primary homepage CTA by 7.4px.** Much better than
   production's 31px, but not fixed. The cause is two stacked hero buttons below the
   480px breakpoint.
3. **1024px wide has a pre-existing horizontal overflow** of 178px, from the Header's
   right-hand action group, not from this bar. Identical on production with and
   without the bar (`scrollWidth` 1202 in both). Outside the brief's required widths,
   which all pass.
4. **AnnouncementsStrip reflows after hydration.** It is a client component that
   fetches and returns null until data lands, so on first paint the page sits 37px
   higher and then drops. Pre-existing, and the bar does not change it, but the two
   are adjacent and it is worth knowing when reading first-paint measurements.
5. **`first-paint.spec.ts` still uses the class-stripping approach** for page content,
   which cannot be avoided there because that content is inside the streamed region.
   It carries the same blind spot this branch fixed in test 4: it would not catch a
   component that hard-codes `reveal-armed` in its own markup.

---

# INCIDENT: production down 16 hours after the 2026-08-27 merge

**Status: resolved by rollback. Deploys from `main` are BLOCKED until the sharp
issue below is fixed.**

## Timeline

| Time (UTC) | Event |
|---|---|
| 2026-08-28 03:11 | PR #65 merged, `d9d54f9` deployed to production |
| 03:20 | First 500s recorded. Every route affected |
| 19:16 | `deec90f` deployed, pinning `npm ci --include=optional`. Did NOT fix it |
| 19:2x | Root cause identified from build log comparison |
| 19:3x | Instant rollback to `dpl_D6hN8N4GeHch57LYdvuZWTJpQDsn` (commit `30190d3`). Service restored |

Roughly 16 hours of total outage. Every public route returned HTTP 500.

## Root cause: a Vercel build CLI change, not application code

Every server render died on:

```
Could not load the "sharp" module using the linux-x64 runtime
ERR_DLOPEN_FAILED: libvips-cpp.so.8.18.3: cannot open shared object file
```

`src/payload.config.ts` imports sharp, so this took down every page rather than
just image handling.

The decisive evidence is the build logs either side of the failure:

| | Last working build (`30190d3`) | Both failing builds |
|---|---|---|
| Vercel CLI | **58.1.0** | **59.3.0** |
| Install step | `up to date in 2s` | `removed 6 packages in 2s` |
| Build cache | restored | restored |

`package-lock.json` is byte identical across all three builds. It was never
touched by the merged work, and `@img/sharp-linux-x64@0.35.3` and
`@img/sharp-libvips-linux-x64@1.3.2` are both present with correct `os` and `cpu`.
Same lockfile, same platform, same code path, different Vercel CLI, different
result.

**This would have hit any deploy after the CLI rolled forward, including a plain
redeploy of the old commit.** The merge did not cause it, it only triggered the
first rebuild after the platform changed.

Forcing `npm ci --include=optional` (commit `deec90f`) did not fix it, which rules
out the install pruning as the whole story: the packages are installed and the
runtime still cannot find the `.so`. That points at file tracing, the step that
decides which files get bundled into the serverless function, rather than at
installation.

## Current state, and why deploys are blocked

- Production serves `dpl_D6hN8N4GeHch57LYdvuZWTJpQDsn`, built from `30190d3`.
  That is the **pre merge** code: the invisible `/login`, the broken standings
  embed and the dead CMS links are all back, and the league bar is not live.
- `main` is at `deec90f` and contains all of the merged work.
- **`main` and production are deliberately out of sync.** Any new deployment from
  `main` will rebuild under the new CLI and fail the same way, taking the site
  down again. Do not deploy until the sharp fix is proven on a preview.

## Next step, to be proven on a preview and not on production

The likely fix is forcing sharp's native binary into the traced output, for
example `outputFileTracingIncludes` in `next.config.mjs` covering
`node_modules/@img/sharp-libvips-linux-x64/lib/*.so*` and
`node_modules/@img/sharp-linux-x64/lib/*.node`, or adding `sharp` to
`serverExternalPackages`. Either must be verified on a preview deployment before
it goes near `main`.

## What this incident should change about how we deploy

1. **Never merge to `main` without verifying a real deployment first.** Preview
   deployments exist on every PR and were sitting on #65, but both were behind
   Vercel SSO and unreachable anonymously, so production became the first real
   test. That is the single biggest process failure here.
2. **Set `VERCEL_AUTOMATION_BYPASS_SECRET`** as a repo secret and
   `E2E_BASE_URL` as a repo variable. The e2e workflow already supports both and
   is currently a no op that can never fail, which is a green check that means
   nothing. With them set, the browser suite would run against the PR's own
   preview and this class of failure gets caught before merge.
3. **A green CI is not a green deploy.** Lint, typecheck and unit tests all
   passed on the commit that took the site down. Nothing in CI builds or boots
   the app the way Vercel does.

## Incident resolved 2026-08-28

Fixed by `outputFileTracingIncludes` in `next.config.mjs` (PR #66), which states
sharp's native library dependency explicitly instead of leaving it to the tracer's
heuristics.

**Proven before merge, under the exact conditions that caused the outage.** The
verification preview built with Vercel CLI **59.3.0** and restored its cache from
`AwW3Lak92niUNzWxzVPqS56SgVkB`, the deployment that was returning 500. Same CLI,
same poisoned cache, same install command, and it worked.

Restoring service took an extra step worth recording. An Instant Rollback **pins**
production: after it, merging to `main` produced no deployment at all, and a later
`vercel deploy --prod` built successfully but the domain kept serving the rolled
back build. The pin is only released by promoting a deployment
(`vercel promote <url>`), which is what finally shipped it.

Final state, verified against the live domain:

| Check | Result |
|---|---|
| All public routes | 200, no error shell |
| `e2e/teamlinkt-bar.spec.ts`, 3 device projects | **57 passed** |
| `e2e/first-paint.spec.ts`, 3 device projects | **57 passed** |
| League bar | live on every route |
| TeamLinkt slug | `calgaryminorbasketballassociatio`, upstream answers 200 |
| `/calendar` | 308 to `/schedule` |
| Standings embed | points at a URL that returns 200 |
| Schedule empty state | explains itself with the real last-game date |

This also settles an open question from PR #65: there is **no** Vercel environment
variable overriding `TEAMLINKT_LEAGUE_SLUG` or `TEAMLINKT_SEASON_ID`. The corrected
code defaults are what production serves.

### Still worth doing

Set `VERCEL_AUTOMATION_BYPASS_SECRET` (repo secret) and `E2E_BASE_URL` (repo
variable). The e2e workflow already supports both and is currently a check that
can never fail. With them set it would run the browser suite against each PR's own
preview, which is exactly the gap that let a broken build reach production.

---

# Coach card API for the standalone front end, 2026-09-23

Branch `feat/coach-card-api`. Exposes the existing member card system to a separate
Vercel project on its own domain, without duplicating any member card logic into it.
Contracts for the v0 build are in `docs/member-cards/CARD_APP_API.md`.

## Two premises in the brief that the repo contradicts

Recorded because they changed what got built.

**`Users.ts` already had a photo field.** The brief said there was none and no
relationship to `Media`. There is: `profilePhoto`, an upload to the PUBLIC `media`
collection. That makes the gap worse rather than smaller, because `media` is
registered with `disablePayloadAccessControl` and served from the public Supabase
bucket, so any coach photograph there is publicly addressable to anyone who learns
the filename. The fix was still to build a private photo, as a NEW field
`users.memberPhoto` pointing at a new private `member-photos` collection.
`profilePhoto` was left alone; the scanner and the card prefer `memberPhoto` and
fall back to it.

**Certificate files are not served through signed URLs.** The brief said to serve
the photo "through short lived signed URLs, the same as certificate files".
`CertificateFiles` is served through Payload's own access-checked file endpoint,
which authenticates from a bearer header or a cookie. Neither reaches an `<img>`
tag on another origin, so copying that pattern would have produced a card with a
broken photo. Signed URLs were built instead, as the brief asks for in substance:
`src/lib/memberCards/photo.ts` presigns a five minute GET against the private
ca-central-1 bucket using the same S3 credentials the storage plugin already uses.
The bucket stays private and nothing durable is published.

## Gate 1: build, typecheck, lint, existing tests

| Check | Result |
|---|---|
| `npx tsc --noEmit` | clean |
| `npm run lint` | clean, `--max-warnings=0` |
| `npm test` | **82 files, 798 tests passed** (baseline before this work: 72 files, 660 tests) |
| `npm run build` | **exit 0**, compiled in 24.7s; `/api/v1/me/card` and `/api/v1/me/photo` both present in the route manifest |
| `npm run generate:types` | run; `payload-types.ts` regenerated with `MemberPhoto` and `users.memberPhoto` |

### One build log line that matters for the deploy order

The build logs exactly one ERROR, and the same build on the pre-change tree logs
none. It is a page-data query that now selects `users.member_photo_id`, a column
the generated migration creates and which does not exist in production yet.
Confirmed read-only against `pdwautioosstdgbbblxl`: `profile_photo_id` is present,
`member_photo_id` is not.

**So this branch inverts the usual deploy order.** Previous member card work was
additive to the schema and backward compatible, which let the schema run ahead of
the code. This one is not: the code selects a column that must already exist.
**Apply the migration before the code is deployed**, or every query touching
`users` fails.

## Gate 2: migration

`src/migrations/20260923_190954_member_card_photo.ts` plus its `.json` snapshot,
generated offline by `npm run migrate:create`. Purely additive:

- `CREATE TABLE member_photos` with the standard Payload upload columns, an
  `owner_id` FK to `users`, and a unique index on `filename`
- `ALTER TABLE users ADD COLUMN member_photo_id integer` (nullable)
- `ALTER TABLE payload_locked_documents_rels ADD COLUMN member_photos_id integer`
- the matching FKs and indexes

No data is rewritten and no existing column changes. **Not applied to production.**
Per CLAUDE.md, `migrate` is never run against prod ad hoc. It is ready and waiting
on the operator.

## Gate 3: new tests

All new tests run in `npm test` with no database and no network.

| Required assertion | Where | Result |
|---|---|---|
| A disallowed origin gets no CORS header | `src/lib/security/__tests__/proxyCors.test.ts`, `cors.test.ts` | pass. Asserted against the real `proxy()`, for a stranger origin, a lookalike origin (`card.cmba.ca.evil.example`), an http downgrade of an https entry, and an unset `CARD_APP_ORIGINS` |
| Admin routes never emit CORS headers | `proxyCors.test.ts` | pass. Nine admin and import paths, each across GET, POST, and OPTIONS, from an allowlisted origin. Also asserts they do not even set `Vary: Origin` |
| `/api/v1/me/card` cannot return another user's card | `src/lib/memberCards/meCardRoute.test.ts` | pass. A user id supplied in the query string, in a body, and in four headers. The fake Payload client records every query, so the assertion is that the victim's id never reached the database, not merely that the response looked right. Also covers the admin case: a super admin gets their own card |
| One coach cannot fetch another's photo | `src/collections/__tests__/memberPhotos.test.ts` | pass. The read access function returns the scoping `Where` `{ owner: { equals: <caller> } }`, never `true`, for every non-super-admin role. Ownership is also proven server-forced: a create that names someone else as owner is overwritten |
| EXIF is stripped from a photo carrying GPS | `src/lib/uploads/__tests__/memberPhoto.test.ts` | pass. Builds a real JPEG carrying real GPS EXIF, asserts the fixture has it, then asserts the output has no EXIF block and that none of `TestPhone`, `GPSModel`, `CoachCam`, `GPSLatitude` appears anywhere in the stored bytes |

Also added: `cardView.test.ts` (21), `photo.test.ts` (9), `mePhotoRoute.test.ts`
(10), `verifyRoute.test.ts` (12), `consentRecord.test.ts` (10).

## Gate 4: manual verification with curl

Production was not touched. A throwaway Postgres 16 cluster was created locally,
all 40+ Payload migrations were replayed into it including the new one, and a dev
server was pointed at it with ephemeral Ed25519 signing keys and
`CARD_APP_ORIGINS=https://card.cmba.ca`. Seeded: one gating certification type, two
coaches (only one holding the credential), and one official.

| Check | Result |
|---|---|
| `GET /api/v1/me/card` with no bearer token | **401** |
| `POST /api/v1/auth/login` | 200, returns `accessToken`, `exp`, `refreshToken`, `user` |
| `GET /api/v1/me/card` with the bearer token | 200, the caller's own card |
| Credential unverified | `status: not_active`, `state: pending`, `token: null` |
| Credential verified by an admin | `status: active`, `requirementsRemaining: 0`, real Ed25519 token, `tokenExpiresAt` 13 months out |
| Card request with `?userId=2&id=2&memberId=2` plus `x-user-id: 2` and `x-member-id: 2` | still `CMBA-00001` and the caller's own pass serial |
| Official signs in and scans the coach's QR | `{"result":"valid","cleared":true,"message":"Cleared"}` |
| A coach tries to scan | **403** |
| Scan with no `x-device-id` | **400** |
| Scan from a device with `revokedAt` set | **403 Device revoked** |
| Scan from a fresh device id | auto-registers, verdict `valid` |
| `POST /api/v1/me/photo` with no bearer token | **401** |
| Photo upload without photo consent | **403** `photo_consent_required` |
| Photo upload with no file | **400** |
| Photo upload of a non-image with consent granted | **400**, rejected before anything is stored |
| Refresh rotation | 200, new access token works on `/me/card`, refresh token rotated |
| Replaying the old refresh token | **401**, and the rotated token is then dead too, so the whole family was revoked |

CORS, live over HTTP:

| Check | Result |
|---|---|
| `GET /api/v1/me/card`, origin `https://card.cmba.ca` | `access-control-allow-origin: https://card.cmba.ca`, `vary: Origin` |
| `OPTIONS /api/v1/me/photo` preflight | **204**, methods `GET, POST, OPTIONS`, headers `authorization, content-type, x-device-id, idempotency-key`, max-age 600 |
| `OPTIONS /api/v1/member-cards/verify` preflight | same, `x-device-id` allowed |
| Origin `https://evil.example` | **zero** `access-control-*` headers |
| Ten real admin and import routes from the allowlisted origin | **zero** `access-control-*` headers each |
| OPTIONS preflight on three admin routes | 204, **zero** `access-control-allow-origin` |
| `Access-Control-Allow-Credentials` | never sent, on any route, any method |
| `POST /api/users/login` from the card origin | no `access-control-allow-origin`, so the Payload REST API stays same origin only |

### Not verified live, and why

**A successful photo upload was not run end to end.** The local `.env` points S3 at
the real ca-central-1 Supabase storage, so a successful upload would have written a
test object into the production private bucket. Every gate that returns before a
storage write was verified live (401, 403 on consent, 400 on no file, 400 on a
non-image). The storage path itself is covered by the unit tests: the EXIF strip on
real GPS-bearing bytes, the consent gate, server-forced ownership, deletion of the
replaced photo, and the presigned URL shape. Worth one pass against staging once
the migration is applied there.

## What changed, by concern

**CORS.** New `src/lib/security/cors.ts`, wired into `src/proxy.ts` as its third
job. Origins from `CARD_APP_ORIGINS`; a literal `*` in that list is dropped, and
there is no code path that produces a wildcard. Seven exact paths are eligible,
matched by exact string, not prefix, so adding a route under `/api/v1/admin` can
never accidentally inherit CORS. Preflight is answered in the proxy because the
route handlers export no `OPTIONS`. Credentialed CORS is not enabled at all.

Payload's own `cors` config in `payload.config.ts` was deliberately left alone.
Adding `CARD_APP_ORIGINS` there would have opened the entire Payload REST API,
every collection endpoint, to the standalone. The standalone uses
`/api/v1/auth/login` instead, which gives it a refresh token as well.

**The card.** New `src/lib/memberCards/cardView.ts` assembles the whole card from
`loadRequirementMatrix`, `evaluateMember`, `isRoleScannable`, `tokenExpirySeconds`,
and `mintPassToken`. Nothing is reimplemented. `GET /api/v1/me/card` is a thin
route over it, and `/account/card` was refactored to render the same object, so
the web page and the standalone cannot drift.

`buildMemberCardView` takes the already-authenticated user and has no selector
parameter at all. That is the design that makes the isolation test possible to
state as a property rather than a series of patched holes.

The requirement breakdown reports five states, not four: `valid`, `expiring`,
`expired`, `missing`, and `pending`. `pending` is this app's real fourth
certification status, uploaded and awaiting an admin's verification. Collapsing it
into `missing` or `expired` would tell a coach to redo work that is sitting in a
review queue. Each row also carries `satisfied`, so a front end can render the tick
without knowing the taxonomy.

**The photo.** New private `member-photos` collection following the
`CertificateFiles` and `ScoresheetFiles` posture: private ca-central-1 bucket,
Payload access control kept on, owner and super admin only, `disableLocalStorage`.
`normalizeMemberPhotoBuffer` in `src/lib/uploads/exif.ts` re-encodes through sharp
to JPEG bounded at 800px, which strips EXIF and GPS and also means the stored bytes
are produced server side rather than trusted from the upload. It runs both in the
collection's `beforeOperation` hook and on the raw buffer in the route, so the
admin panel, the REST endpoint, and the v1 route all store a clean image.

`POST /api/v1/me/photo` gates on `consents.photoOptIn` and can grant it in the same
request with `photoConsent=true`. Consent is written before the file is created, so
an interrupted request can never leave a stored headshot with no consent behind it.
The photo it replaces is deleted.

`logConsentRecord` was extended to fire on any granular opt-in change, not only on
`acceptedAt` or a policy version bump. Before this, toggling `photoOptIn` changed
the user row and left no trace in `ConsentRecords`, which for a photo consent is
the record the league would need. `acceptedAt` is deliberately not rewritten, so a
photo consent never looks like a fresh acceptance of the terms.

**The scanner.** `verifyRoute.ts` now prefers the private `memberPhoto` as a signed
URL and falls back to the public `profilePhoto`, so the face on the coach's card
and the face the official sees are the same field.

**Dependencies.** `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` at
3.1071.0 were promoted from transitive dependencies of `@payloadcms/storage-s3` to
direct ones. Both were already installed at those exact versions, so the lockfile
gained two lines and nothing else moved.

## Who may scan, confirmed

`canScan` in `src/access/index.ts` is `official`, `league_official`, `club_admin`,
`super_admin`. Asserted in `verifyRoute.test.ts`, including that `coach`,
`participant`, `parent`, and `scheduler` are refused.

Note for whoever designs the scanner sign in: `official` is in
`SELF_SERVICE_ROLES`, so a member can grant it to themselves from their account
page. The existing code comment records this as a deliberate trade, because
scanning reveals only a clearance verdict plus a photo, mutates nothing, and every
scan is attributed and audited. It does mean "can reach the scanner" is not a
trusted-staff signal, and it is worth a second look before the scanner ships to a
public domain.

## Operator actions still outstanding

1. **Apply the migration**, before deploying this branch. Not done here.
2. **Set `CARD_APP_ORIGINS`** on this app to the standalone's origin. Without it
   every cross-origin call is blocked, which is the correct default.
3. **Set `MEMBERCARD_SIGNING_*`.** Until then `/api/v1/me/card` returns
   `signingConfigured: false` and `token: null`, by design, and the standalone
   should render the card and say the QR is being set up.
4. **One photo upload against staging** once the migration is applied there, to
   close the one gap left by not writing test objects into the production bucket.
