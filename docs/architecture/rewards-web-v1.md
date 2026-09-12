# Accqui Rewards web v1

Status: live read gateway implemented; Product Staging tenant migration applied; production financial writes disabled.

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
- `SUPABASE_AUTH_PROJECT_URL`: exact Supabase project origin accepted by the Rewards API.
- `SUPABASE_ALLOWED_WRITE_CAPABILITIES`: comma-separated API capability allow-list; empty is read-only.
- `SUPABASE_AUTH_PUBLISHABLE_KEY`: required only when at least one Supabase write capability is enabled so the API can introspect live Auth state. It is never a service-role key.
- Per-offer budgets, member limits, date windows and partner status are enforced by the Rewards service, not CSS or client state.

The development-only design preview is guarded by `NODE_ENV !== "production"`; it cannot bypass authentication in a production build.

## Staging evidence — 12 September 2026

- Draft: `https://rewards-supabase-staging--accqui.netlify.app`
- Netlify deploy: `6aa5c5afdace990ea0262394`
- Web source at that deployment: `e6351b4`
- Supabase project: `jikothqjmoefpmqukeup` (`Accqui Product Staging`)
- Rewards API: `https://accqui-rewards-api-staging-872601241637.europe-west2.run.app`
- Unauthenticated `/app` redirects to sign-in; unauthenticated
  `/api/rewards/overview` returns a private, no-store `401` response.
- Supabase write capabilities remain empty. The first capability,
  `catalogue-personalization`, must not be enabled until a real staging member
  completes the signed-in read smoke test and rollback rehearsal.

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
  URL no longer falls back to another partner. These follow-up edits require
  a new preview deployment.
- Catalogue personalisation now has web save/remove controls and a Saved places
  filter, plus a session-authenticated server action to the existing desired-state
  PUT endpoint. Browser input cannot choose a member. Unknown reads remain unavailable
  rather than becoming an empty saved list; failed writes do not change the displayed
  saved state. Source `877388c` is deployed to staging; writes remain disabled.
  Provide a clearly labelled staging test partner, verify
  persistence and cross-member isolation, and rehearse rollback before enabling
  the capability. Do not publish invented commercial partner offers.

### Favourites verification

- Eight pure contract tests cover strict UUID/boolean inputs, forbidden ownership
  fields, response validation and safe failure messages.
- Eleven mocked web-boundary tests cover absent/mismatched sessions, server-only
  bearer forwarding, downstream denial, transport failure and acknowledgement mismatch.
- Run the latter with `npx vitest run --config vitest.rewards.config.ts`.
- These are not live database isolation or browser interaction tests. Real-member
  persistence, second-member isolation, visual QA and rollback remain release gates.
- Nonfinancial favourites use idempotent desired-state PUT; they do not mint points
  or create a financial operation. Financial mutation requirements above remain intact.

### Saved places staging deployment — 12 September 2026

- Netlify deployment `6aa5cb513de1606ead416565`, source `877388c`, at the
  existing `rewards-supabase-staging` alias. Production was not deployed.
- A fresh signed-in browser load displays the new discovery copy and Saved places
  filter, with zero available points and an honestly empty published catalogue.
- Staging API remains on `accqui-rewards-api-staging-00003-c2k`.
- Save/remove persistence and cross-member isolation have NOT been verified in the
  deployed browser. They require isolated staging identities and a clearly labelled
  test partner, followed by capability enable/disable rehearsal. Do not interpret
  this read-only smoke test as approval to enable financial operations.
