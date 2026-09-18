# Accqui workstreams

Last updated: 17 September 2026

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
| EVENTS-01 | Events ticketing v1 (owner: Claude) | Draft PR stack #39→#68, unmerged: pricing, orders, Stripe test mode, tickets, offline scanner, points reliability, Rewards service boundary, customer identity, staff event administration | `claude/events-*` worktrees; latest `claude/events-staff-admin` | ID-01 for the durable cross-provider member link; accqui-mobile #7/#10/#11 for the points contract | Events service `services/events-ticketing`, `src/app/events`, `src/lib/events`; no mobile client, no staff identity, refunds manual |
| RENT-01 | Direct rent evidence verification | Planned | New dedicated branch | API-02 | Landlord/agency/friend/student accommodation flows and international prepayment |
| WALLET-01 | Apple and Google Wallet membership pass | Planned | Mobile/service repository branch | Identity bridge, ledger read API | Pass issuance and server-pushed balance updates |
| GIFTCARD-01 | Authorised supplier integration | Commercial dependency | Separate service branch | Supplier contract | Catalogue, purchase, fulfilment, reconciliation and refund handling |
| RELEASE-01 | Production launch and monitoring | Blocked | Integration/release branch | All launch gates | Feature flags, rollback, alerts, support and store/web release evidence |
| GCP-01 | Web hosting and platform consolidation (owner: Codex) | Foundation and complete data rehearsal accepted; PRs #52 and #53 merged. Two exact Cloud SQL rehearsals, 302-user disabled tenant import and 261-object reconciliation passed; production Supabase remains authoritative | `main`; evidence from `ola/gcp-supabase-exit` and `ola/gcp-supabase-data-migration` | Approved identity acceptance cohort and production cutover window | `accqui.com` and `www` use Firebase Hosting → Cloud Run. The GCP platform target remains isolated from the authoritative Rewards ledger. |
| GCP-02 | Supabase application strangler — identity (owner: Codex) | Merged; server bearer identity seam implemented default-off | `main`, PR #55 | Approved tenant activation before any hosted mode change | Supabase default, exact-issuer dual mode and tenant-bound Identity Platform verification. Staging runtime has only `firebaseauth.users.get`; the imported tenant remains disabled. |
| GCP-03 | Supabase application strangler — platform repository (owner: Codex) | Durable waitlist welcome runtime accepted; PRs #56–#62 merged. Transactional outbox, rollback matrix and real private-IAM Cloud Run smoke passed with zero retained rows; writes remain off | `main` | PII-safe shadow reconciliation, remaining waitlist access paths and observation window | `PlatformRepository` first slice. Supabase remains the production writer. Cloud SQL requires an exact staging identity plus a separate hard write gate; no financial, identity, Storage or production-authority switch. |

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
14 September: fetched latest refs and reviewed open PRs #23–30. ID-01 and partner
work have newer unmerged branches; existing rows above describe the WEB-01 base,
not their latest completion status. Events does not overwrite their implementation.
The proposed GCP identity destination needs a successor to ACC-010, preserving
Supabase session continuity during transition. O1/O2/O3 scanner freeze/revocation/
handover proposals remain unapproved. See `docs/architecture/events-ticketing-v1.md`.

14 September (later): Figma design approved. Increment 1a (pure pricing core) is
implemented and verified on `claude/events-ticketing-v1-pricing`, branched from Events
`19f68ce` in an isolated worktree; the original checkout was preserved throughout. Two
dependencies were verified against `accqui-mobile` across all branches and PRs #1–4, not
just `main`: the order-scoped Rewards hold/release/redeem/reverse contract does NOT
exist anywhere (the only reservation is offer-and-voucher-scoped and is not reusable by
Events), while the Supabase-to-Rewards identity bridge DOES exist, unmerged, on
`ola/supabase-rewards-identity` (`b9db817`, PR #1). EVENTS-01 must consume that bridge
and must not change its files without ID-01's agreement. O1/O2/O3 remain unapproved.

14 September (GCP decision): the owner set GCP as the destination for TalentOS databases
and authentication. Events ticketing data is Cloud SQL only — no Events table in Supabase,
no second mutable points balance anywhere. Three contracts are now written and awaiting
review: `architecture/events-cloud-sql.md`, `architecture/events-rewards-points-api.md`
and `architecture/talentos-gcp-migration.md`. None authorizes provisioning, migration or
edits to accqui-mobile. The recommended sequence is: build Events greenfield on Cloud SQL,
merge and deploy the EXISTING identity bridge (accqui-mobile PR #1) rather than writing a
second one, and migrate no existing TalentOS domain as a side effect of Events.

14 September (preview): the customer journey preview is on
`claude/events-ticketing-v1-preview`. The next backend increment targets **local
PostgreSQL**, not Cloud SQL — nothing chargeable is provisioned. The order-scoped Rewards
points API stays owned by `accqui-mobile`; a coordinated implementation proposal is in
`architecture/events-rewards-points-api.md` and no file in that repository has been changed.
Zero-cash orders are an OPEN decision with three options costed in
`architecture/events-cloud-sql.md`; a positive minimum price is respected in all of them.

15 September (PostgreSQL foundation): events, Accqui allocation inventory and audit
history now exist as a real schema in `services/events-ticketing/`, applied to a local
PostgreSQL 16 cluster. Nothing is provisioned in GCP. The blocking dependency for staff
administration is named in code and in TEAM_HANDOFF: `accqui-mobile` PR #1's identity
bridge. The order-scoped Rewards points contract is finalised on the Events side and now
needs the Rewards owner's decision — that is the gate on Events inventory and orders.
Zero-cash policy and O1/O2/O3 remain unresolved.

16 September (Mac run and tickets): the local handoff was run on a real Mac. Setup fixes are on
`claude/events-local-mac-setup`. DEVELOPMENT ticket issuance and My tickets are on
`claude/events-ticketing-v1-tickets`, stacked on it. Stripe is reachable from that Mac,
but test keys are not configured yet, so there is still no Stripe evidence. Surfaced and
NOT fixed: `markPaid` calls Rewards inside its transaction, and `ticketing_worker` lacks
the write grants the worker process uses. Mobile client screens are unchanged.

When a workstream changes state, update its row with:

- owner;
- branch and pull request;
- completed verification;
- new dependency or blocker;
- next reviewer or approval required.

If two workstreams need the same file or schema contract, stop implementation and agree the interface in a small contract PR first.
