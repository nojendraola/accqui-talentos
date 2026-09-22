# Rent Rewards web V1 — route and gap audit

Date: 22 September 2026. Baseline: web `main` `1ae08f7` (PR #95/#96), API `main`
`33b4780` (PR #23). Both confirmed as the tips of `origin/main` at the last
fetch available to this audit (the audit workstation could not re-fetch GitHub,
so re-confirm before merging).

Legend: **B** launch blocker · **G** gap, fix before public beta · **OK**.
"Live" means the page reads the Rewards API through the server-side gateway
with the renter's own Supabase session; no service-role key is used.

## Renter (`/app/**`, `src/app/app`)

| Route | Today | Live API | Demo/fixture reachable in prod | Missing states / notes | Verdict |
| --- | --- | --- | --- | --- | --- |
| `/` on rewards surface | 307 to `/app` (`product-surface.ts:152`) | — | — | No signed-out Rewards landing page; renters meet a sign-in wall with no explanation | **G** |
| `/auth/signup`, `/auth/signin`, reset, verify | Shared `AuthShell`, product title, product cookie `accqui_rewards_supabase` | Supabase (Product Staging) | — | Several redirects still hard-code `/portal` and rely on the proxy bounce (`auth/actions.ts:529`, `SignInForm.tsx:130`, `SignUpForm.tsx:28`, `ResetPasswordForm.tsx:130`) | **G** |
| `/app` home | Balance, rent card, partners, journeys, activity | points balance/activity, catalogue, journeys | "Good afternoon" hard-coded; rent card shows a static 0 % bar | Balance from API only (good) | **G** |
| `/app/rent` | **Rebuilt in this branch** (see below). Previously a Server Action form | `POST/GET /v1/rent/evidence-submissions` | — | Server Action path could not accept files over 1 MB (Next default body limit) — every normal phone screenshot failed | was **B**, now OK pending staging |
| `/app/activity` | Ledger list and totals | `/v1/points/activity` | — | Event types shown raw-ish; no pagination | **G** |
| `/app/discover` | Filters, saved places | catalogue + favourites | — | No recently viewed (API `PUT /v1/catalogue/recent-views/:id` exists, unused) | **G** |
| `/app/partner/[slug]` | Partner detail | catalogue list (not `GET /v1/catalogue/partners/:id`) | Disabled "Reserve after staging connection" button; "directions available at launch" | No offer list, no quote, no hours/address block | **B** |
| `/app/rewards` | Offer grid, one-click redeem, history | quote → reserve → reveal in one action | Disabled Apple/Google Wallet buttons (out of V1 scope) | No terms/cost confirmation step before spending; voucher lives only in component state (lost on reload); no countdown; history shows raw status strings | **B** |
| `/app/journeys` | Visit check-in (flag off) | `/v1/visits/journeys` | — | Not in V1 scope; should leave navigation while `visits` is off | **G** |
| `/app/account` | Links to Careers-era `/portal/settings`, `/portal/data` | — | — | Those routes are Careers surface; on rewards they bounce to `/app`. No Rewards account deletion entry (API `DELETE /v1/member/account` exists) | **B** |

## Business (`/partners/**`)

| Area | Today | Verdict |
| --- | --- | --- |
| Sign-in / sign-out | Shared renter sign-in; sign-out lands in the renter app | **G** |
| Profile, location, hours editing | `profile.update`, `location.update` via `POST /v1/web/partners/:id/commands`; API re-checks Supabase assignment + Cloud SQL staff on every call | OK (no tests for edit commands) |
| Offer create/edit/pause/publish | Exists. Partner `offer.publish` sets active directly (`operations/repository.ts:1227`); activation without a funding attestation is refused by the DB check added in API migration 013 (`status <> 'active' OR funding_attestation_id IS NOT NULL`). No Accqui review step, and the web surfaces the refusal only as a generic error | **G** |
| Funding responsibility fields | Not shown in web; a business cannot see why an offer will not publish | **B** |
| Voucher validation + replay | Exists behind `REWARDS_REDEMPTIONS_ENABLED`; disabled button visible when off | OK functionally, **G** copy |
| Redemption history | Last 12, validate tab only | **G** |
| Analytics (profile/offer views, reservations, redemptions) | No web UI and no API endpoint | **B** |
| Workspace load failure | Silently falls back to stale "editing unavailable" copy (`portal/[[...section]]/page.tsx:78`) | **B** |
| `/partners` public page | Hard-coded sample metrics ("GREEN ROOM KITCHEN") ship in production | **G** |

## Rewards administration (`/admin/rewards/**`)

Exists: create hidden business, prebind/assign login (by pasted UUID), revoke.
Missing in web: publish/hide business, suspend/reinstate, offer review, rent
exceptions, governed reversal, pool utilisation, reconciliation, audit. The API
has these as `/v1/ops/commands` but they require ops claims (`authenticateOps`),
not the Supabase web session, so web admin needs a server-side ops bridge.
Verdict: **B** — today a business cannot be made visible to renters from the web.

## Backend / cross-cutting

| Item | Finding | Verdict |
| --- | --- | --- |
| Evidence retention | No retention/deletion job for rent evidence objects; member deletion does not remove them; numeric retention not approved (`STORE_PRIVACY_QUESTIONNAIRES_V1.md`) | **B** (policy + job) |
| Rent metadata transport | Sent as HTTP headers, so non-Latin recipient names cannot be carried. Web now validates Latin names with a clear message; move metadata into the body in API v2 | **G** |
| Idempotency | API fingerprints key + fields + SHA-256 of bytes; web now sends one stable key per exact payload | OK |
| Main-surface exposure | `main` surface serves `/app`, `/partners/portal`, `/admin/rewards` with the main Supabase project (`product-surface.ts:150`) | **G** (deny on main once rewards.accqui.com is live) |
| Production deploy config | Only `cloudbuild-rewards-web-staging.yaml` exists | **B** for Phase 9 |

## Changed in `codex/rewards-rent-journey-v1`

- `POST /api/rewards/rent-evidence` route handler replaces the 1 MB-limited Server
  Action: same-origin + custom-header CSRF refusal, 8 MB bound before parsing,
  field validation, magic-byte type check, renter-safe error mapping, `no-store`.
- `RentEvidenceForm`: recipient/payer choice cards, bounded month/date inputs,
  inline and summary errors with focus management, upload progress, processing
  state, repeat-submit lock, `beforeunload` guard, preserved form on failure,
  retry with the SAME idempotency key (new key after any edit), result states
  for verified / duplicate / needs clearer evidence / processing, sign-in
  recovery, privacy copy that makes no retention promise.
- Points are shown only from the server response; the browser never infers them.
- Tests: 20 policy unit tests, 13 route boundary tests, 10 new gateway boundary
  tests, 7 browser journeys × desktop and Pixel 7 (Playwright project
  `rewards-preview`, axe clean, no horizontal overflow).

## Next highest-priority work (in order)

1. Renter redemption: offer detail with quote and terms → explicit confirm →
   voucher screen with countdown that survives reload (`GET /v1/redemptions/:id`)
   → redeemed/expired status. Remove Wallet buttons.
2. Account: Rewards-owned account page with data deletion via
   `DELETE /v1/member/account`; stop linking to Careers `/portal/*`.
3. Admin ops bridge (server-side, super-admin re-check) for publish/hide,
   offer review, rent exceptions, reversal, reconciliation, audit.
4. Business: surface load failures, funding fields, analytics endpoint + UI.
5. Backend: evidence retention/deletion job and member-deletion coverage.
6. Staging browser acceptance with synthetic identities, then cleanup.
