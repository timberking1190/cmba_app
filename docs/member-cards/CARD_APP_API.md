# Coach Digital ID API contracts

The exact request and response shapes the standalone coach Digital ID front end
consumes. Written for the v0 build, so it is precise rather than narrative.

Everything here is served by this app. The standalone has no database, no signing
keys, and no copy of coach records. Revoking a coach here revokes them everywhere,
at once.

## Before anything works

Set `CARD_APP_ORIGINS` on this app to the standalone's origin (see `.env.example`).
Without it the browser blocks every call, because no `Access-Control-Allow-Origin`
header is sent to an unlisted origin.

Authenticate with `Authorization: JWT <accessToken>`. Not `Bearer`, and not a
cookie: cookies are CSRF rejected for headless callers, and CORS here is
deliberately never credentialed.

Base URL is this app's origin, for example `https://connect.cmba.ca`.

## CORS

Cross-origin requests are answered on exactly these paths and no others:

```
POST /api/v1/auth/login
POST /api/v1/auth/refresh
POST /api/v1/auth/logout
GET  /api/v1/me/card
POST /api/v1/me/photo
POST /api/v1/member-cards/verify
POST /api/v1/member-cards/verify-serial
```

Matching is by exact path, not prefix, so nothing under `/api/v1/admin`,
`/api/v1/import`, or `/manage` can ever emit a CORS header.

Preflight responses carry:

```
Access-Control-Allow-Origin: <the calling origin, echoed only if allowlisted>
Access-Control-Allow-Methods: GET, POST, OPTIONS
Access-Control-Allow-Headers: authorization, content-type, x-device-id, idempotency-key
Access-Control-Max-Age: 600
Vary: Origin
```

`Access-Control-Allow-Credentials` is never sent. A disallowed origin gets no
`Access-Control-*` header at all.

One thing to expect in the browser devtools: a request to an `/api/v1/...` path
that has no route handler in this app falls through to Payload's own REST
catch-all, which sets `Access-Control-Allow-Headers` and
`Access-Control-Allow-Methods`. It never sets `Access-Control-Allow-Origin` for
the card origin, so the browser still blocks the read. This is pre-existing
behaviour and is not a grant.

## Sign in

### POST /api/v1/auth/login

Use this one, not `POST /api/users/login`. The Payload REST endpoint returns an
access token but no refresh token, and it is deliberately not on the CORS
allowlist, so a browser on another origin cannot call it.

Request:

```json
{ "email": "coach@example.org", "password": "..." }
```

Response 200:

```json
{
  "ok": true,
  "accessToken": "eyJhbGciOiJIUzI1NiIs...",
  "exp": 1790795868,
  "refreshToken": "267643fd2b599d14f410d3c2...",
  "user": { "id": 1, "email": "coach@example.org", "roles": ["coach"] }
}
```

`exp` is seconds since epoch. The access token lives two hours. `refreshToken` is
opaque; store it in the most private storage the platform offers and never log it.

Failures: `400` missing fields, `401` `{ "error": "Invalid email or password." }`,
`429` after 10 attempts per email per minute.

### POST /api/v1/auth/refresh

Request:

```json
{ "refreshToken": "267643fd2b..." }
```

Response 200: the same shape as login, with a rotated `refreshToken`.

Rotation is strict and single use. Presenting a refresh token that has already
been rotated, or one that was revoked, is treated as a token theft: the whole
token family is revoked and the caller gets `401`. That means the client must
replace its stored refresh token with the new one on every refresh, and must never
run two refreshes concurrently. Call refresh once on a `401`, replay the original
request, and if refresh itself returns `401`, send the user back to sign in.

### POST /api/v1/auth/logout

```json
{ "refreshToken": "..." }
```

Always `200 { "ok": true }`. Idempotent. It revokes the refresh family; the access
token stays valid until it expires, so clear it client side too.

## The coach's own card

### GET /api/v1/me/card

Headers: `Authorization: JWT <accessToken>`. No body, no query parameters.

This endpoint takes no selector of any kind. There is no id, email, or filter it
will read, from the query string, the body, or any header. An admin calling it
gets their own card, the same as anyone else. Do not build a "view another coach"
feature on it, because it cannot do that.

Response 200:

```json
{
  "memberNumber": "CMBA-00001",
  "displayName": "Coach One",
  "photoUrl": "https://<project>.supabase.co/storage/v1/s3/<bucket>/member-1.jpg?X-Amz-...",
  "roles": ["coach"],
  "status": "active",
  "scannable": true,
  "season": "2026-27",
  "passSerial": "994e89ce-b2f1-41b5-8c5d-c1ac4465f106",
  "token": "eyJhbGciOiJFZERTQSIsImtpZCI6...",
  "tokenExpiresAt": "2027-10-23T19:18:24.000Z",
  "signingConfigured": true,
  "requirements": [
    {
      "id": "1",
      "name": "Criminal record check",
      "state": "valid",
      "satisfied": true,
      "expiresOn": "2030-01-01",
      "actionUrl": "https://example.org/record-check"
    }
  ],
  "requirementsRemaining": 0
}
```

Field notes:

| Field | Meaning |
|---|---|
| `memberNumber` | Display-safe id printed on the card and spoken at gyms. Null until issuance has run. |
| `displayName` | Preferred name, else full name, else email. |
| `photoUrl` | Short lived signed URL, five minutes. Null when no photo is uploaded. Put it straight in an `<img src>`; do not cache it. |
| `roles` | Raw role keys, for example `coach`, `official`, `league_official`. |
| `status` | See the table below. |
| `scannable` | Whether this role carries a QR at all. `false` means an ID-only card. |
| `season` | Season label stamped on the pass, for example `2026-27`. |
| `passSerial` | The serial an official types into the manual fallback when a QR will not scan. Show it on the card. |
| `token` | The QR payload. Render it as a QR code. Null unless the card is active and signing keys are configured. |
| `tokenExpiresAt` | ISO timestamp. Refetch the card before this. |
| `signingConfigured` | `false` means this app has no signing keys yet. Render the card and say the QR is being set up; do not show an error. |
| `requirements` | One row per gating credential, always present for a scannable role. |
| `requirementsRemaining` | Count of rows with `satisfied: false`. |

`status` values:

| Value | What to render |
|---|---|
| `active` | Cleared. Show the QR. |
| `not_active` | Scannable role, credentials incomplete. Show the pathway checklist. |
| `id_only` | Role has no gating credentials. Photo ID card, no QR, no checklist. |
| `member_inactive` | Account is not active. No QR. |
| `revoked` | The pass was revoked. No QR. |
| `not_issued` | No pass record exists yet. No QR. |

`requirements[].state` values: `valid`, `expiring`, `expired`, `pending`,
`missing`.

`pending` is the one that is easy to miss. It means the coach has submitted the
credential and an admin has not verified it yet. It does not satisfy the gate, but
it is not the coach's fault and it is not expired, so say something like
"submitted, awaiting verification" rather than sending them to redo the work.
Prefer `satisfied` for the tick or cross, and `state` for the wording.

`actionUrl` is where the coach completes or renews that credential, or null.

Failures: `401` `{ "error": "Not authenticated" }`. Response carries
`Cache-Control: no-store, private`; honour it, the token is short lived.

### POST /api/v1/me/photo

Multipart form, `Authorization: JWT <accessToken>`.

| Field | Required | Notes |
|---|---|---|
| `file` | yes | PNG, JPEG, or WebP. 8 MB ceiling. |
| `photoConsent` | no | `"true"` grants the member's photo consent in the same request. |

Like the card endpoint, it takes no selector. The photo always attaches to the
authenticated caller, whatever the form says.

Response 201:

```json
{
  "ok": true,
  "photoId": 555,
  "photoUrl": "https://<project>.supabase.co/storage/v1/s3/<bucket>/member-1.jpg?X-Amz-..."
}
```

Failures:

| Status | Body | When |
|---|---|---|
| 401 | `{ "error": "Not authenticated" }` | No or bad bearer token. |
| 403 | `{ "error": "Photo consent is required...", "code": "photo_consent_required" }` | `consents.photoOptIn` is off and `photoConsent=true` was not sent. |
| 400 | `{ "error": "A file is required." }` | No file part. |
| 400 | `{ "error": "That file could not be read as an image..." }` | The bytes do not decode as an image. |
| 413 | `{ "error": "That image is too large. The limit is 8 MB." }` | Over the ceiling. |
| 429 | `{ "error": "Too many uploads. Please slow down." }` | More than 10 per member per minute. |

Build the consent moment into the UI properly. Show the coach what the photo is
for, that officials at gyms will see it, and get an affirmative action before
sending `photoConsent=true`. Do not default it on.

What the server does with the file, so the front end does not have to: EXIF and
GPS are stripped, the image is re-encoded to JPEG bounded to 800px on the long
edge, and it is stored in the private ca-central-1 bucket, readable only by the
owner and a super admin. The previous photo is deleted.

## The scanner

### POST /api/v1/member-cards/verify

Headers: `Authorization: JWT <accessToken>`, `x-device-id: <device id>`.

Request:

```json
{
  "token": "<the string decoded from the coach's QR>",
  "venueId": 12,
  "gameId": 340,
  "clientUuid": "b2f1-..."
}
```

Only `token` is required. `venueId` and `gameId` are numeric ids or omitted;
`clientUuid` makes a retry idempotent in the scan audit.

Response 200, always this shape whatever the verdict:

```json
{
  "result": "valid",
  "cleared": true,
  "message": "Cleared",
  "serialFallback": false,
  "memberNumber": "CMBA-00001",
  "displayName": "Coach One",
  "photoUrl": "https://...signed...",
  "guardianName": null,
  "missing": [],
  "expiredOrInvalid": []
}
```

`cleared` is true only for `result: "valid"`. Drive the banner off `cleared` and
show `message` verbatim; it is written for a gym doorway.

`result` values and their messages:

| `result` | `message` |
|---|---|
| `valid` | Cleared |
| `expired_credentials` | Not cleared, credential missing or expired |
| `revoked` | Revoked, do not admit |
| `revoked_token` | Old or replaced pass, ask for a refreshed card |
| `not_found` | Unknown pass |
| `not_scannable` | ID-only card, no sideline clearance applies |
| `token_expired` | Expired pass token, ask the member to refresh their card |
| `invalid_signature` | Invalid pass, not issued by CMBA |
| `member_inactive` | Inactive member, do not admit |
| `rate_limited` | Too many scans, slow down and retry |

`missing` and `expiredOrInvalid` are arrays of credential type ids. They are for
diagnostics, not for display to a coach at a door.

Failures:

| Status | Body | When |
|---|---|---|
| 401 | `{ "error": "Not authenticated" }` | No or bad bearer token. |
| 403 | `{ "error": "Not authorized to scan" }` | The signed-in user is not allowed to scan. |
| 400 | `{ "error": "Missing x-device-id" }` | Header absent. |
| 403 | `{ "error": "Device revoked" }` | The device was revoked by an admin. Sign the device out and make it register again. |
| 400 | `{ "error": "Missing token" }` | No token in the body. |
| 429 | The verdict shape with `result: "rate_limited"` | More than 50 scans per user per minute. |

### POST /api/v1/member-cards/verify-serial

Same auth, same device header, tighter rate limit of 10 per minute. For a damaged
or unreadable QR.

```json
{ "serial": "994e89ce-b2f1-41b5-8c5d-c1ac4465f106", "venueId": 12, "gameId": 340 }
```

Same response shape, always with `serialFallback: true`. Show a persistent "check
photo ID carefully" warning on every serial verdict: this path skips the signature
and single-use token checks by design, so it proves the pass record exists, not
that the person holding it is the owner. An admin can disable it league wide, in
which case every lookup returns `not_found`.

## Who may scan

`canScan` is currently: `official`, `league_official`, `club_admin`,
`super_admin`. A `coach`, `participant`, `parent`, or `scheduler` gets `403`.

Worth knowing when you design the scanner sign in: `official` is a self-service
role, so a member can grant it to themselves from their account page. That is an
accepted trade, because scanning reveals only a clearance verdict plus a photo,
changes no data, and every scan is attributed and audited. Do not treat "can sign
into the scanner" as a trusted-staff signal.

## Device id

Every scanner call needs `x-device-id`. Rules for the v0 build:

1. Generate it once, on first run, with `crypto.randomUUID()`. Never derive it
   from anything about the user or the hardware.
2. Persist it in `localStorage` under a single explicit key, for example
   `cmba.scanner.deviceId`. Read it back on every launch and only generate when
   the read comes back empty.
3. Send the same value on every verify and verify-serial call.
4. Never regenerate it to work around an error. A device that regenerates its id
   silently re-registers itself and defeats revocation, which is the whole point
   of the registry.
5. On `403 { "error": "Device revoked" }`, stop scanning, show the official a
   clear message that this device was revoked and to contact CMBA. Do not clear
   the stored id and retry.

The server registers an unknown device to the official who first presented it and
records `lastSeen` on every call. An admin revokes it by setting `revokedAt` on
the `scanner-devices` record, and the next call from that device is rejected with
`403` before any lookup happens.

## What the standalone must never do

- Never store a coach record, a credential, or a verdict of its own. Read it each
  time. That is what keeps revocation instant.
- Never hold a signing key. The QR token is minted by this app and only verified
  by this app.
- Never cache `photoUrl` or `token`. Both are short lived on purpose.
- Never verify a QR locally. There is no offline verdict. If the network is down,
  the scanner says so.
