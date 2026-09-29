# Accqui Rewards controlled production launch — 29 September 2026

Status: **GCP runtime promoted; custom-domain TLS provisioning in progress**

This record covers the approved Rent Rewards web/API launch only. Careers,
Property AI, move-in, visits, open banking and banking authority were not
changed. Supabase remains read-only as a rollback source and was not deleted.

## Accepted release inputs

| Component | Source | Immutable image | Serving revision |
| --- | --- | --- | --- |
| Rewards web | `nojendraola/accqui-talentos@8c30005c3aa13a7396832b73f322857f6fa09ccf` | `sha256:a2fd79a73b2e187cef5d3801dd3b381f866721e7e354fd047dc92778a331aeaa` | `accqui-web-rewards-production-00008-bav` |
| Rewards API/worker | `nojendraola/accqui-mobile@f219201e56b41ebdcf796e83f0d0bd99518660df` | `sha256:303c52db95ca8449368ab80ac612e0763255aceacc3a75da24ed79f31115f616` | `accqui-rewards-api-production-00021-wuf` |

The web image was produced by Cloud Build
`b5ae8f16-d29c-44c6-aba1-18dc64095dba`. Firebase Hosting release
`1790686961348000` pins site `accqui-rewards-web` to Cloud Run tag
`launch2-web`.

## Data and rollback evidence

- Pre-launch Cloud SQL backup: `1790679834019` (successful).
- Production `rent-v1` marketing pool: 100,000 funded points, with no test
  reservations or spend left behind.
- Prior API rollback revision: `accqui-rewards-api-production-00008-zux`.
- Prior web rollback revision: `accqui-web-rewards-production-p3b`.
- Prior Firebase release remains available for release rollback.
- Supabase remains read-only during the rollback window.

## Acceptance evidence

The private candidates and promoted Firebase release passed:

- all 16 published partners and their offers visible;
- no synthetic partner visible in the public catalogue;
- unauthenticated balance access refused;
- Firebase session challenge and secure session creation;
- authenticated renter dashboard access;
- renter refusal from Super Admin routes;
- exact business access boundary read;
- Super Admin business creation;
- unified business access provisioning;
- business dashboard read and profile editing;
- account deletion, deleted-token rejection and Identity Platform removal;
- rent evidence upload/verification and points award acceptance;
- quote, reserve, reveal, partner validation, replay refusal and ledger
  reconciliation for local redemptions;
- no post-cutover 5xx responses on the accepted web or API revisions.

Synthetic users were deleted. Synthetic businesses were closed and hidden,
their locations were disabled, and staff access was revoked. Immutable audit
rows were retained by design.

## Runtime policy and gates

The accepted commercial policy remains version 1.1.0:

- 1 point per verified £1 of rent;
- maximum 1,500 points per member per rent month;
- one award per rent month;
- automatically verified points are immediately spendable.

Enabled: rent evidence, points, redemptions, partner editing/provisioning,
Super Admin and account deletion.

Disabled/unchanged: partner invitations, visits, Property AI, move-in, open
banking, banking authority, Deal Assistant and Google Places.

The attached QR pilot proposal's alternative fixed 1,000-point monthly award
and locked-points phase were not adopted because they conflict with the
approved production policy above.

## Hosting and operations

- Firebase Hosting default domain: `https://accqui-rewards-web.web.app`.
- Custom domain: `rewards.accqui.com`.
- Authoritative DNS CNAME:
  `rewards.accqui.com -> accqui-rewards-web.web.app`.
- At handoff, public resolvers returned the CNAME while Firebase ownership/TLS
  reconciliation was still pending. Firebase documents that certificate
  provisioning can take up to 24 hours.
- Evidence-retention Scheduler now targets the promoted production API with
  OIDC using the dedicated Rewards scheduler identity.
- A three-region uptime check monitors the Firebase Hosting Rent Rewards page.
- A quiet follow-up monitor checks custom-domain ownership, certificate state,
  catalogue visibility and sign-in readiness.

The obsolete custom Firebase user-deleter IAM binding was removed after the
self-deletion path passed again. No downloadable service-account key or broad
Firebase/Identity Platform administrator role was introduced.
