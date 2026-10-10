# Accqui Rewards web v1

## Current Rewards access and release boundary — 7 October 2026

Rewards now uses the existing tenant-bound Identity Platform session and private
GCP API transport. The September Supabase/Netlify notes below are historical.
The current Rewards workspace at `/admin/rewards` requires an exact active
Cloud SQL staff grant with role `superadmin`; signing in alone grants no role.
Offers Desk separately accepts the existing admin/super-admin/desk authorities.
Partner access requires the existing active business and partner-staff assignment.
Signed-out browser checks reached the expected admin and partner sign-in pages.
Authenticated founder-role acceptance has not been performed in this continuation.

The dedicated essential-mail candidate is default-off and covers only fresh
Offers Desk vouchers, with their original codes and terms. It does not provide
member rent-decision or account-notice email. Its staging008/009 SQL gate is
accepted; production migration and hosted application release gates remain open.
See the current
[activation receipt](../launch/rewards-essential-email-activation-2026-10-07.md).
Completed referral, loyalty and prepaid source is recovered in API draft PR60,
including the default-off reminder mount. It remains outside accepted API main.
Central reconciliation with essential-mail API PR59, missing migration045,
current-chain Wallet acceptance and hosted/provider/financial authority still
gate a combined release. The dedicated migration image and exact-image read-only
staging preflight passed. The subsequently approved single staging008/009 job
committed008 and passed synthetic rollback acceptance at23:07UTC; message
aggregates are unchanged and the completed job was removed. Runtime images and
private acceptance remain separate gates; production008 is unapproved and unapplied.
The authority port now supports one fixed source-only staging tuple under the
existing production-project staging runtime. It requires platform-staging SQL,
the existing staging identity tenant/API audience, fixed verified caller and
both mail/outbox explicitly false. Production behavior and dispatch policy are
unchanged. 286 focused checks, types and scoped lint pass; live private acceptance
and fixture/status mutation remain separate review gates.

## Catalogue source continuation — 7 October 2026, local only

Public marketing/detail pages and signed-in discovery share the existing GCP
catalogue repository through their appropriately authorized API contracts. Both
readers are uncached and paginated, with UUID links and server-derived reviewed
artwork keys. No runtime static partner/offer fallback is permitted. Confirmed
workspace writes invalidate the catalogue views; active browsing tabs refresh
within about 30 seconds. Publication rules and financial authority are unchanged.
See `../audits/catalogue-single-source-2026-10-07.md` for implementation and
verification limits. Dated rollout notes below remain historical, not a current
production claim.

## Current partner-location rollout — 13 September 2026

Enabled browser acceptance passed in run `6542020f`. Two independent authenticated
browser contexts displayed only their own live test branch, including reload and
390px mobile layout. Cross-business URLs were denied, role mismatch hid data,
restoration recovered it, and Cloud SQL revocation hid it again. Rollback showed
the disabled state in both browsers. Screenshots were visually inspected.

Temporary users/assignments/job were removed; test partners were closed/hidden,
staff revoked and locations inactive (retained records). After reviewing those
results, partner location reads were enabled on API `00016-w9p`. Web runtime remains
source `75b31f0`, deploy `6aa5dadfdace999930262384`. This supersedes the historical
pending-browser and disabled-gate notes below. Financial operations remain off;
only catalogue personalisation is in the renter-write allowlist. Production is
unchanged. Real businesses still need matching active memberships in both systems.

Rollback: set `SUPABASE_PARTNER_READS_ENABLED=false` on the staging API. The web
then renders its tested disabled state without a web redeploy. Full API fixture
and revision evidence is in the API repository's Supabase identity rollout notes.

Status: live read gateway implemented; Product Staging tenant migration applied; production financial writes disabled.

Implementation and verification handoff: [Rewards web handoff](../REWARDS_WEB_HANDOFF.md).

Events follow-up (14 September 2026): [Events ticketing design contract](events-ticketing-v1.md)
proposes an isolated booking service consuming Rewards holds/redemptions/reversals.
The requested Identity Platform destination is a phased successor to the current
Supabase web identity contract below, not an implemented replacement. Coordinate
with ID-01 / PR #25 and later partner PRs before changing shared authentication.
Application implementation is gated on explicit Figma approval; production remains unchanged.

## Product boundary

The web experience exposes the same product model as the mobile app without creating a second financial system:

- renters discover local partners, follow return journeys, submit rent evidence, view points activity and use rewards;
- partners manage offers, journeys, locations and staff, validate member codes and see aggregated outcomes;
- Accqui operations approve partners and offers, review rent evidence and risk signals, and reconcile points and redemptions.

Users are free. Local offers are merchant-funded. Rent and promotional points are issued only from controlled budgets. AI may rank and explain; it never changes a balance, confirms eligibility or settles money.

## Runtime shape

```text
Browser / installed PWA
        |
        v
Next.js on Netlify
  - Supabase session
  - route and tenant authorization
  - same-origin Rewards gateway
        |
        | authenticated server request
        v
Rewards API on Cloud Run
  - eligibility and idempotency
  - partner/member authorization
  - points ledger and redemptions
        |
        v
Cloud SQL (financial source of truth)

Supabase
  - canonical web identity
  - account/profile data
  - rewards_partner_access mapping only
```

Cloud SQL remains authoritative for points, offers, journeys, rent awards, redemptions and settlement. Supabase must not cache a mutable points balance. The UI derives the displayed balance from confirmed ledger entries returned by the Rewards API.

## Routes implemented

| Audience | Routes |
| --- | --- |
| Renter | `/app`, `/app/discover`, `/app/rewards`, `/app/journeys`, `/app/rent`, `/app/activity`, `/app/account`, `/app/partner/[slug]` |
| Public partner acquisition | `/partners` |
| Partner workspace | `/partners/portal` plus offers, journeys, validation, customers, locations, team, settlement and support |
| Operations | `/admin/rewards` plus partners, offers, ledger, redemptions, rent, fraud, economics, content and audit |

## Identity and authorization contract

The existing website uses Supabase Auth while the mobile app continues to use Firebase identities. The bridge preserves both providers deliberately:

1. Supabase becomes the canonical member identity for new web traffic.
2. The website validates the signed Supabase session and forwards its access token only from the server. The Rewards API verifies ES256, the exact Supabase issuer and the `authenticated` audience before mapping `supabase:<sub>` to one Rewards member id.
3. Existing Firebase members are linked once through a verified migration record; accounts are never joined by an unverified email alone.
4. Partner access requires an active row in `rewards_partner_access`; the partner/admin assertion bridge remains closed until that row and the Rewards operations membership can both be rechecked on every request.
5. Admin access continues to require the existing Supabase admin role, and the Rewards service separately authorizes each operation.

The browser never receives a service-role credential, a Google service-account key or direct Cloud SQL access.

## Same-origin gateway contract

The web app calls only server-side Rewards code or `/api/rewards/*`; browser code never receives a downstream credential. `GET /api/rewards/overview` now returns the member's validated balance, ledger, catalogue, offers and journeys with `private, no-store` caching. The remaining v1 surface is:

- `GET /me`, `/ledger`, `/partners`, `/offers`, `/journeys`, `/rent-submissions`;
- `POST /rent-submissions`, `/redemptions`, `/visits/validate`;
- partner-scoped offer, journey, location and team operations;
- admin-scoped approval, adjustment, hold and audit operations.

Every mutation requires an idempotency key, returns a durable operation id and writes an audit event. Financial retries must return the original result rather than create a second ledger entry.

## Staging rollout

1. Deploy the API identity branch to Cloud Run staging with `SUPABASE_AUTH_PROJECT_URL` set and `SUPABASE_ALLOWED_WRITE_CAPABILITIES` empty.
2. Migrations `0040_rewards_partner_access.sql`, `0041_rewards_partner_access_policy_efficiency.sql` and `0042_rewards_partner_access_inviter_index.sql` are applied to Accqui Product Staging; generated types are checked in.
3. Deploy the web branch as a Netlify preview with `REWARDS_API_BASE_URL` pointing to the staging Rewards API.
4. Verify renter reads and zero/demo-free states. Partner/admin tenant reads remain closed until their dual-membership bridge is implemented.
5. Enable writes one capability at a time: catalogue personalisation, visit validation, rent, redemptions, then open banking when separately approved.
6. Run reconciliation, accessibility, abuse and rollback checks before promoting the same artefact to production.

## Launch controls

- `REWARDS_API_BASE_URL`: exact server-side Rewards API origin used by the website.
- `REWARDS_VISIT_CHECKIN_ENABLED`: exact server-side `true` exposes member code entry; unset and all other values fail closed.
- `REWARDS_RENT_EVIDENCE_UPLOADS_PAUSED`: default off and reversible. Exact server-side `true` pauses NEW rent uploads; unset and every other value leave behaviour unchanged. It has effect only while `REWARDS_RENT_EVIDENCE_ENABLED=true`. When paused, `/app/rent` shows "Rent uploads are paused" in place of the upload form and still shows the member's rent history; `POST /api/rewards/rent-evidence` and `submitRentEvidence` refuse with `503 paused` before contacting the Rewards API. An API `503 web_write_unavailable` on upload (the `rent` write capability removed) maps to the same paused message. Nothing is deleted; unsetting the flag on a new revision reopens uploads.
- `SUPABASE_AUTH_PROJECT_URL`: exact Supabase project origin accepted by the Rewards API.
- `SUPABASE_ALLOWED_WRITE_CAPABILITIES`: comma-separated API capability allow-list; empty is read-only.
- `SUPABASE_AUTH_PUBLISHABLE_KEY`: required only when at least one Supabase write capability is enabled so the API can introspect live Auth state. It is never a service-role key.
- Per-offer budgets, member limits, date windows and partner status are enforced by the Rewards service, not CSS or client state.

### Visit-code check-in boundary

The journeys page includes the web check-in experience but it is dark-deployed by
default. The browser submits only a partner-issued one-use code and a fresh
idempotency key to a server action. The server revalidates the Supabase identity,
forwards the session token to `POST /v1/visits/check-ins`, and accepts only a strict
`confirmed` acknowledgement whose total matches the server-provided visit and bonus
amounts. The browser never chooses a member, campaign, location or points amount and
never changes the displayed balance optimistically.

Activation requires both `REWARDS_VISIT_CHECKIN_ENABLED=true` on the web runtime and
`visits` in the Rewards API `SUPABASE_ALLOWED_WRITE_CAPABILITIES`. Either gate can
stop new check-ins. Keep both off in production and keep the API capability off in
staging until expiry, replay, two-member isolation, ledger reconciliation, abuse
limits and rollback have passed with temporary fixtures.

The development-only design preview is guarded by `NODE_ENV !== "production"`; it cannot bypass authentication in a production build.

## Staging evidence — 12 September 2026

- Draft: `https://rewards-supabase-staging--accqui.netlify.app`
- Netlify deploy: `6aa5c5afdace990ea0262394`
- Web source at that deployment: `e6351b4`
- Supabase project: `jikothqjmoefpmqukeup` (`Accqui Product Staging`)
- Rewards API: `https://accqui-rewards-api-staging-872601241637.europe-west2.run.app`
- Unauthenticated `/app` redirects to sign-in; unauthenticated
  `/api/rewards/overview` returns a private, no-store `401` response.
- This initial read-only deployment was superseded by the verified catalogue-only
  activation recorded below. Financial capabilities remain disabled.

### Authenticated smoke test and remaining work

- The exact staging `/auth/callback?next=%2Fapp` destination is now present
  in Product Staging's redirect allowlist. Google OAuth uses that project's
  callback and successfully reaches `/app`.
- Dashboard, activity and discovery were checked in a signed-in browser:
  zero points, no ledger activity, and no published partners displayed.
- The previous preview had missing static assets and a build-time production
  Auth URL. Rebuilding with staging public variables at build time AND function
  runtime fixed both. A successful HTML response alone is not a deployment test.
- Source cleanup removes invented nearby counts, rent submission status,
  pending rent points, membership number and rent profile. An unknown partner
  URL no longer falls back to another partner. These edits are deployed.
- Catalogue personalisation now has web save/remove controls and a Saved places
  filter, plus a session-authenticated server action to the existing desired-state
  PUT endpoint. Browser input cannot choose a member. Unknown reads remain unavailable
  rather than becoming an empty saved list; failed writes do not change the displayed
  saved state. Source `877388c` is deployed to staging. Catalogue-only writes are
  enabled after the live acceptance and rollback run below. Do not publish invented
  commercial partner offers.

### Favourites verification

- Eight pure contract tests cover strict UUID/boolean inputs, forbidden ownership
  fields, response validation and safe failure messages.
- Eleven mocked web-boundary tests cover absent/mismatched sessions, server-only
  bearer forwarding, downstream denial, transport failure and acknowledgement mismatch.
- Run the latter with `npx vitest run --config vitest.rewards.config.ts`.
- These unit/boundary tests are distinct from the real PostgreSQL and hosted
  browser verification recorded below.
- Nonfinancial favourites use idempotent desired-state PUT; they do not mint points
  or create a financial operation. Financial mutation requirements above remain intact.

### Saved places staging deployment — 12 September 2026

- Netlify deployment `6aa5cb513de1606ead416565`, source `877388c`, at the
  existing `rewards-supabase-staging` alias. Production was not deployed.
- A fresh signed-in browser load displays the new discovery copy and Saved places
  filter, with zero available points and an honestly empty published catalogue.
- The initial read-only API revision was `accqui-rewards-api-staging-00003-c2k`;
  the current catalogue-only revision is recorded below.

### Live favourites acceptance and activation — 12 September 2026

- Run `4601999f` used two temporary, confirmed Product Staging Auth accounts,
  independent Playwright browser contexts and an explicitly TEST ONLY partner.
  Neither test partner had an offer, campaign, funding or points award.
- Both accounts signed in using the deployed web form. Account A saved a partner,
  reloaded, and still saw it saved. Account B could not see A's saved state or
  remove A's favourite. Removing through the web persisted.
- Before enablement and after rollback, the API returned `503 web_write_unavailable`.
  The web showed the exact safe error, left the favourite unsaved and re-enabled
  the Save button. Reads continued to work. Both accounts' points activity was unchanged.
- Rollback revision `accqui-rewards-api-staging-00007-wjf` restored an empty capability
  list. After reviewing the passing checks and successful cleanup, only
  `catalogue-personalization` was enabled on `accqui-rewards-api-staging-00008-vff`.
- Visits, rent, redemptions and open banking remain absent from the capability list;
  `FEATURE_OPEN_BANKING` and `FEATURE_AUTOMATED_RENT_DETECTION` remain false.
- Temporary Auth accounts and Cloud Run jobs were deleted. Exact test partner rows
  were closed/hidden, locations made inactive, test favourites removed and Rewards
  test member records closed with required timestamps. The signed-in real-user
  discovery page was rechecked: zero points and no published partners.
- Resolved diagnostic: the one-off fixture runner passed trailing whitespace from
  `accqui-rewards-migration-db-staging:1` as part of the postgres password. The real
  migration runner already trims it. A read-only hosted check
  (`accqui-verify-migration-auth-20260912-4j9cs`) authenticated successfully as
  postgres and confirmed migration records 1–13. The earlier stale-credential
  diagnosis was incorrect; no password reset, secret change, migration or grant
  change was needed. This check did not verify schema checksums or reprovision logins.
# Partner locations — 13 September 2026

`ola/partner-locations` / draft PR #27 is stacked on partner-access PR #26 and
depends on API PR #2. Netlify staging deploy `6aa5dadfdace999930262384` serves
source `75b31f0`. The locations page now performs server-authenticated, bounded
reads through `/v1/web/partners/:partnerId/locations`, with an active own-assignment
selector and independent authoritative API tenant checks. No service-role token
enters the web reader. Private responses are uncached, validated and stripped to
display fields. Empty, denied, disabled and unavailable are distinct; no fixtures
are substituted. No edits, publication, rewards or financial writes were added.
Partner navigation now marks the current route, rather than always Overview, and
brings the selected tab into view on narrow screens.

Verification: 907 pure-domain and 36 mocked boundary tests passed, including ten
new locations-reader cases; typecheck, targeted lint and production deploy build
passed. Mobile browser checks verify no-assignment denial, active-assignment
disabled state, rejection of an unassigned requested partner and no horizontal
overflow. Temporary browser Auth accounts and assignments were removed.

API run `743c673a` passed real two-account HTTP isolation, exact role matching,
Supabase and Cloud SQL revocation, suspended-business refusal, restoration and
hosted rollback. The final API revision is `00013-shm`, partner reads disabled;
only catalogue personalisation remains enabled. See the API repository's
`docs/cto/SUPABASE_REWARDS_IDENTITY.md` for fixture IDs and cleanup records.
The enabled browser list path is NOT yet acceptance-tested: do that with exact
temporary dual memberships before retaining the enabled gate. Production is
unchanged. Web rollback is preceding source `bf0f18d`/deploy
`6aa5d3329a24fcfb22756594`; no database rollback is required.

# Partner access read boundary — 12 September 2026

Branch `ola/rewards-partner-access` builds on the identity integration, not production main.
Partner runtime pages now verify the caller with Supabase `getUser` and explicitly
filter `rewards_partner_access.user_id` to that identity, including for admins.
Only role/status and partner references are selected. At most 100 assignments are
shown, with a truncation notice. No business labels are inferred from references.

Admin Rewards pages independently verify the database profile's admin/super_admin
role before session-scoped exact status counts. These are **web access assignments**,
not numbers of businesses, applications, customers, ledger entries or liabilities.
Errors render unavailable, never fabricated zeroes. Neither reader uses service-role
credentials. Existing RLS remains unchanged; no migration is needed.

All prior sample business metrics and the validation demo are restricted to the
development-only design preview. Hosted pages do not expose those fixtures.
An active web assignment does not authorise Rewards operations: the explicit
Supabase-to-Cloud-SQL operations membership bridge remains a prerequisite.
No invitations, publications, point awards, funding or settlement writes are added.

Verification: 15 mocked partner boundary tests plus the existing 11 favourites
boundary tests and 907 pure-domain tests pass. These mocks are not deployed RLS
evidence. Local duplicate generated `.next/types` files were moved to a recoverable
temporary directory before type-checking; source configuration was not weakened.

Staging deploy `6aa5d3329a24fcfb22756594` serves source commit `bf0f18d` at
`https://rewards-supabase-staging--accqui.netlify.app`. Production build, application
type-check, targeted lint and diff checks passed. Draft PR: #26, stacked on #25.
Live acceptance used two temporary confirmed Auth accounts with separate invited,
readonly web assignments. Unfiltered session-bound table reads returned only each
account's own assignment (deployed RLS check). Signed-out portal access redirected
to sign-in; signed-in mobile rendering showed only the caller's reference, with no
horizontal overflow. Validate/settlement/offers displayed the operational block,
not fixture metrics. User-editable `role: admin` metadata did not grant admin access.
Both exact assignments and Auth accounts were removed after session revocation.
The admin-positive count path is covered by mocks, not a live privileged-session
acceptance test yet. No real user roles, financial data, API flags or production
deployments were modified. Rollback: redeploy preceding staging source `877388c`
with its staging environment; no database rollback is needed.
