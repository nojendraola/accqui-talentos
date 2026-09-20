# Accqui workstreams

Last updated: 20 September 2026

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
| GCP-01 | Web hosting and platform consolidation (owner: Codex) | Production foundation and object baseline complete. All 261 private objects (185,232,055 bytes) reconcile by checksum; production Supabase remains authoritative | `ola/gcp-production-cutover`, PR #66 | Clean transformed production database snapshot and approved maintenance window | `accqui.com` and `www` use Firebase Hosting → Cloud Run. The GCP platform target remains isolated from the authoritative Rewards ledger. |
| GCP-02 | Supabase application strangler — identity (owner: Codex) | Tenant import and Google/reset/disabled-user acceptance passed. Browser guards plus password, reset, callback and registration flows are provider-neutral and default-off; founder existing-password acceptance remains | `ola/gcp-production-cutover`, PR #66 | Founder-entered password acceptance, candidate email-action configuration and remaining application seams | Supabase default, exact-UID dual mode, then Identity Platform. Dual reset and non-Supabase registration fail closed to prevent split identities. The imported staging cohort has 302 accounts with only the founder active. |
| GCP-03 | Supabase application strangler — platform repository (owner: Codex) | Waitlist reconciliation, Community member/admin authority, outer admin shell, admin dashboard and admin-applications list staging acceptance passed. `/admin/applications` search, filter, score/submission sort and pagination now use provider-neutral exact-UID reads; request-scoped Supabase RLS, Cloud SQL admin/non-admin refusal, rollback, exact fixture cleanup, source, contract, CI and security gates all pass. Recruitment, property, applicant portal, renter record, member and candidate-booking read shadows plus recruitment/record photo observations are implemented. | `ola/gcp-admin-applications-authority`, draft PR #80 stacked on `ola/gcp-admin-dashboard-authority` / draft PR #79, then `ola/gcp-admin-shell-authority` / draft PR #78 and `ola/gcp-community-admin-authority` / draft PR #75 | Review PRs #80, #79, #78 and #75 in stack order; do not merge or activate production authority without separate approval | Supabase remains the default and sole production writer. Cloud SQL authority is staging-only, exact-target and execute-only; production activation, financial, rent and banking authority remain disabled. |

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
