# Rent Rewards web V1 — production readiness snapshot

Date: 23 September 2026
Status: **staging accepted; production Rent Rewards remains dark**

This is an evidence snapshot, not production approval. It does not authorise a
deployment, migration, DNS change, points award, redemption, business
provisioning or real-user operation.

## Accepted staging evidence

The hosted staging surface passed all three launch journeys with isolated
synthetic identities and complete cleanup:

- renter: password sign-in, real PDF rent-evidence upload, automatic verified
  decision, the former fixed 1,000-point award held as pending, zero spendable
  points, ledger and submission-history persistence, governed account/evidence
  deletion. This proves the journey but predates the founder decision below;
  amount-based immediate spending still requires a fresh acceptance run;
- business: activation, profile editing, discovery tags, location and opening
  hours, draft-offer creation, funding-required publish refusal, analytics and
  cross-business isolation;
- administration: dual Supabase + Cloud SQL authority, business listing,
  unfunded publish refusal, suspension, reinstatement, audit trail and immediate
  refusal after removal of the live super-admin role.

After acceptance, synthetic identities were removed, private fixtures were
closed/hidden, temporary Cloud Run jobs were deleted, and staging returned to:

- partner provisioning: off;
- partner invitations: off;
- open banking: off;
- automatic rent detection: off.

## Actual production state

- Rewards API exists as `accqui-rewards-api-production`, revision
  `00005-wg8`, immutable image digest ending `905fb403`.
- Its only enabled Supabase write capability is `events`.
- partner reads, partner invitations and partner provisioning are off.
- open banking and automatic rent detection are off.
- the production website and a production-candidate website exist, but there is
  no dedicated `accqui-web-rewards-production` service yet.
- the production build, API and migration service accounts exist.
- the Rewards API and migration database secrets exist; dedicated Rewards web
  secrets/service identity still need to be created with per-secret access.
- voucher expiry and account-deletion cleanup schedules exist; manual evidence
  retention and pending-evidence settlement schedules are not present.
- `rewards.accqui.com` is not present in the production Cloud DNS inventory.

Production must therefore be treated as an existing Events-capable Rewards
foundation, not as a blank project and not as a Rent Rewards launch.

## Founder decisions required before a production candidate

### 1. Rent award calculation and availability — decided

The founder decision for launch is:

- award `floor(verified rent amount in GBP × points-per-pound)`;
- launch `points-per-pound`: **1 point per £1**;
- launch monthly maximum: **1,500 points per member per rent month**;
- an automatically verified award is confirmed and spendable immediately;
- processing or rejected evidence earns nothing, and historical pending awards
  stay pending until the legacy settlement path resolves them;
- the rate and monthly cap are governed server-side settings. The browser may
  explain or estimate them but never decides the authoritative award.

Example: verified rent of £725.50 earns 725 points. Verified rent of £1,850
earns the capped maximum of 1,500 points.

Open banking remains separate and disabled. Before a production candidate, the
backend policy, database enforcement, API contract and this customer copy must
agree, and staging must pass the revised acceptance journey.

### 2. Initial `rent-v1` pool

Recommended controlled-beta tranche:

| Control | Recommended launch value |
| --- | ---: |
| Funded points | 100,000 points |
| Maximum full 1,500-point awards | 66, with 1,000 points remaining |
| Reference customer value | £500 |
| 1.10 forecast coverage planning amount | £550 |
| Fund duration | 30 days |
| Automatic action at exhaustion | Fail closed; issue no further points |

This is a hard technical ceiling, not permission to represent points as cash or
withdrawable value. Increasing or replacing the tranche requires a separately
recorded budget decision.

## Updated production sequence

Each gate needs separate approval. Never combine authority changes into a
single generic approval.

1. **Policy gate:** encode 1 point/£1, the 1,500-point monthly cap and immediate
   confirmation in a non-proposed policy version; record its SHA-256.
2. **Budget gate:** approve the exact `rent-v1` points cap, duration and planning
   coverage.
3. **Candidate gate:** build fresh API and dedicated Rewards-web images from
   accepted `main`; do not reuse the older production or staging digests.
4. **Dark infrastructure gate:** create the dedicated Rewards web service
   identity and per-secret grants; apply additive database migrations; deploy
   web/API with all Rent Rewards authorities off.
5. **Dark acceptance gate:** authenticated operator smoke, role isolation,
   scheduler configuration, logging/alerts and rollback rehearsal.
6. **Real-partner data gate:** manually create the first business, verified
   location, funding attestation and offer. No self-service onboarding.
7. **Rent pilot gate:** activate the approved pool and manual evidence only;
   run one founder-controlled production submission and confirm the award is
   floored from the verified GBP amount, capped at 1,500, and available to spend
   immediately.
8. **Redemption pilot gate:** enable redemptions only after a funded offer is
   published; reserve, reveal, validate and reject replay with founder-controlled
   accounts.
9. **Public-origin gate:** configure `rewards.accqui.com`, exact Auth callback,
   TLS and cookie isolation. Do not touch apex, `www`, Careers or mail records.
10. **Limited beta gate:** admit the approved cohort, monitor daily and keep
    provisioning/invitations off except during controlled onboarding windows.

## First real partner intake

Before enabling redemptions, collect and approve:

- legal and display name, category, customer description and discovery tags;
- verified address, postcode, coordinates and opening hours;
- named authorised business contact and Accqui-created login;
- exact offer title, benefit, points cost, dates, per-member limit, total cap
  and voucher validity;
- written statement of who funds the benefit, funding ceiling, settlement
  method, cancellation treatment and customer terms;
- publication approval and rollback contact.

No offer can be published without a recorded funding attestation. No partner
can access rent documents, renter balances, ledger entries or another business.

## Rollback order

1. stop new business provisioning and invitations;
2. stop redemptions;
3. pause the `rent-v1` fund, then stop new rent uploads;
4. keep account deletion and retention cleanup available;
5. remove the public Rewards DNS route or return traffic to the accepted prior
   revision;
6. reconcile confirmed awards, any legacy pending awards, reservations and
   evidence cleanup before any further authority change.

Never delete ledger history, evidence audit records or the previous immutable
images during the rollback window.
