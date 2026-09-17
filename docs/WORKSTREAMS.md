# Accqui workstreams

Last updated: 18 September 2026

Claim an owner and branch before changing code. One person owns a workstream at a time. Work may run concurrently only when file and contract boundaries are clear.

| ID | Workstream | State | Base / branch | Depends on | Primary boundary |
| --- | --- | --- | --- | --- | --- |
| WEB-01 | Rewards renter, partner and admin interface | In review | `feat/rewards-web-v1`, PR #23 | — | `src/app/app`, `src/app/partners`, `src/app/admin/rewards`, Rewards CSS/components |
| SEC-01 | Dependency remediation (owner: Codex) | In review; CI passed | `fix/rewards-web-dependency-vulnerabilities`, PR #24; base WEB-01 | Maintainer review | Dependency manifests/locks, worker installs, regression tests; no financial behavior changes |
| ID-01 | Supabase ↔ Rewards identity bridge | Staging deployed; signed-in read smoke passed | `ola/supabase-rewards-identity` in web and API repos | WEB-01 | ES256 issuer/audience verification; provider-namespaced member mapping |
| DB-01 | Partner tenant access migration | Applied to Accqui Product Staging | Migrations 0040–0042 on ID-01 branch | Identity contract | Read-only RLS verified; anonymous and authenticated writes denied |
| API-01 | Web Rewards read gateway | Signed-in staging read smoke passed | `ola/supabase-rewards-identity` | ID-01 | Live balance, ledger, catalogue, offers and journeys; no fixture fallback |
| API-02 | Governed Rewards writes | Catalogue-only enabled in staging after live persistence/isolation/rollback; financial writes off | API branch `ola/supabase-rewards-identity` | API-01, DB-01, reconciliation | Independent personalisation, visits, rent, redemptions and open-banking gates |
| VISIT-01 | Web merchant-code check-in | Implemented behind default-off dual gates; verification pending | Web `ola/rewards-web-visit-checkin` | API-02, approved partner fixtures | One-use codes, idempotent server confirmation, ledger reconciliation and journey refresh |
| PARTNER-01 | Partner onboarding and tenant management | Hosted dual-store matrix passed; staging returned fail-closed with all invitation flags off | Web `ola/partner-invitation-admin` PR #30; API `ola/partner-invitation-admin` PR #4 | DB-01, API-01 | Exact readonly subject/partner binding; hash-only invitations; dual-store activation/revocation; financial access remains disabled |
| RENT-01 | Direct rent evidence verification | Planned | New dedicated branch | API-02 | Landlord/agency/friend/student accommodation flows and international prepayment |
| WALLET-01 | Apple and Google Wallet membership pass | Planned | Mobile/service repository branch | Identity bridge, ledger read API | Pass issuance and server-pushed balance updates |
| GIFTCARD-01 | Authorised supplier integration | Commercial dependency | Separate service branch | Supplier contract | Catalogue, purchase, fulfilment, reconciliation and refund handling |
| RELEASE-01 | Production launch and monitoring | Blocked | Integration/release branch | All launch gates | Feature flags, rollback, alerts, support and store/web release evidence |
| GCP-01 | Web hosting and platform consolidation (owner: Codex) | Foundation and complete data rehearsal accepted; PRs #52 and #53 merged. Two exact Cloud SQL rehearsals, 302-user disabled tenant import and 261-object reconciliation passed; production Supabase remains authoritative | `main`; evidence from `ola/gcp-supabase-exit` and `ola/gcp-supabase-data-migration` | Approved identity acceptance cohort and production cutover window | `accqui.com` and `www` use Firebase Hosting → Cloud Run. The GCP platform target remains isolated from the authoritative Rewards ledger. |
| GCP-02 | Supabase application strangler — identity (owner: Codex) | Merged; server bearer identity seam implemented default-off | `main`, PR #55 | Approved tenant activation before any hosted mode change | Supabase default, exact-issuer dual mode and tenant-bound Identity Platform verification. Staging runtime has only `firebaseauth.users.get`; the imported tenant remains disabled. |
| GCP-03 | Supabase application strangler — platform repository (owner: Codex) | PII-safe waitlist shadow reconciliation accepted on 56/56 exact rows; PR #64 in review. Durable outbox/runtime acceptance remains valid; writes remain off | `ola/gcp-waitlist-shadow-reconciliation`, PR #64 | Remaining waitlist access paths and observation window | `PlatformRepository` first slice. Atomic source snapshots fail closed above their bounded cap; Supabase remains the production writer. Cloud SQL requires an exact staging identity plus a separate hard write gate; no financial, identity, Storage or production-authority switch. |

## Integration order

Invitation follow-up: Ola/Codex owns web `ola/partner-invitation-admin` (PR #30,
stacked on #29) and API `ola/partner-invitation-admin` (PR #4, stacked on #3).
Acceptance and super-admin readonly provisioning/revocation are implemented. The
two Supabase migrations are applied and registered on product staging with live
grant, RLS and role-guard verification. Cloud SQL migration 014 and the API
and web deployments are complete. The hosted dual-store runtime matrix passed on
15 September 2026, cleanup completed, and API revision `00020-xtn` restored both
invitation flags to off. Next: review and merge the stacked pull requests before
any separately approved controlled enablement.

Partner locations follow-up: Ola/Codex owns `ola/partner-locations`, PR #27 stacked
on #26. The read-only screen is staging-deployed. API PR #2 passed live
dual-membership HTTP and browser isolation/revocation/rollback. Partner reads are
enabled on API `00016-w9p` after cleanup. Next: governed onboarding/invitations;
no real business memberships have been automatically granted. Financial operations remain off.

```text
WEB-01
  ├─ ID-01 ── API-01 ── API-02 ── RENT-01
  └─ DB-01 ── PARTNER-01 ──────────┘

ID-01 + API-01 ── WALLET-01
Supplier contract ── GIFTCARD-01
All launch gates ── RELEASE-01
```

GCP consolidation follows a separate gated chain:

```text
read-only inventory
  -> shadow Identity Platform / platform Cloud SQL / GCS
  -> identity + schema + object rehearsals
  -> domain-by-domain application seams
  -> one-writer production cutover
  -> reconciliation window and Supabase retirement
```

## Coordination updates

SEC-01: local audits report zero vulnerabilities across all three dependency
trees; 899 unit tests, six dispatcher tests, lint/type/build and 23 production
request checks pass. Local Chromium launch is sandbox-blocked, but Linux CI run 34707900582
passed the full suite: 121 Playwright tests, one existing skip. Portable npm 10
lockfile verification and all CI gates passed. Next reviewer: maintainer.
Detailed evidence and limitations: `docs/REWARDS_WEB_HANDOFF.md`.

When a workstream changes state, update its row with:

- owner;
- branch and pull request;
- completed verification;
- new dependency or blocker;
- next reviewer or approval required.

If two workstreams need the same file or schema contract, stop implementation and agree the interface in a small contract PR first.
