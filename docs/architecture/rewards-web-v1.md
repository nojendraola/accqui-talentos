# Accqui Rewards web v1

Status: interface implemented; staging integration contract defined; production financial writes disabled.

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

The existing website uses Supabase Auth while the first mobile Rewards service accepts Firebase identities. Staging must add a deliberate bridge before live data is switched on:

1. Supabase becomes the canonical member identity for new web traffic.
2. The Rewards gateway verifies the Supabase access token server-side and maps its immutable subject to one Rewards member id.
3. Existing Firebase members are linked once through a verified migration record; accounts are never joined by an unverified email alone.
4. Partner access requires an active row in `rewards_partner_access`; the partner id and role are rechecked on every privileged operation.
5. Admin access continues to require the existing Supabase admin role, and the Rewards service separately authorizes each operation.

The browser never receives a service-role credential, a Google service-account key or direct Cloud SQL access.

## Same-origin gateway contract

The web app should call only `/api/rewards/*`. Each handler obtains the server-validated Supabase user, creates a short-lived downstream identity assertion, and calls the private Rewards API. The minimum v1 surface is:

- `GET /me`, `/ledger`, `/partners`, `/offers`, `/journeys`, `/rent-submissions`;
- `POST /rent-submissions`, `/redemptions`, `/visits/validate`;
- partner-scoped offer, journey, location and team operations;
- admin-scoped approval, adjustment, hold and audit operations.

Every mutation requires an idempotency key, returns a durable operation id and writes an audit event. Financial retries must return the original result rather than create a second ledger entry.

## Staging rollout

1. Deploy this branch as a Netlify preview with all financial actions read-only.
2. Apply migration `0040_rewards_partner_access.sql` to staging and regenerate Supabase types.
3. Add the identity bridge and private Netlify-to-Cloud-Run authentication without long-lived keys.
4. Connect read endpoints and verify renter, partner and admin tenant isolation.
5. Enable writes one capability at a time: partner validation, rent evidence, then redemptions.
6. Run reconciliation, accessibility, abuse and rollback checks before promoting the same artefact to production.

## Launch controls

- `REWARDS_WEB_ENABLED`: exposes the authenticated renter experience.
- `REWARDS_PARTNER_PORTAL_ENABLED`: exposes approved partner workspaces.
- `REWARDS_FINANCIAL_WRITES_ENABLED`: final kill switch; off until staging reconciliation passes.
- Per-offer budgets, member limits, date windows and partner status are enforced by the Rewards service, not CSS or client state.

The development-only design preview is guarded by `NODE_ENV !== "production"`; it cannot bypass authentication in a production build.
