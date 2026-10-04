# Rewards Super Admin — Daily workspace v1

Prepared 30 September 2026. Web baseline `cffb3cf`; API baseline
`f219201e56b41ebdcf796e83f0d0bd99518660df` in `accqui-mobile`.

## Implemented

One official-logo navy/cream/blue Rewards shell with responsive navigation,
keyboard tool search, mobile focus containment, skip navigation, visible focus,
and reduced-motion support. Careers keeps its separate shell and authority.

| Destination | Working connection |
| --- | --- |
| `/admin/rewards` | Authorised business/audit readers and new GCP workspace totals; missing data is not zero |
| `/partners` | Search/filter business directory, existing profile/location/offer editing and publication commands, existing business access workflow |
| `/offers` | Cross-business offer directory, bounded four-concurrent reads, Vertex Gemini analysis → human review → private draft; separate pilot distribution-desk link |
| `/rent` | Submission metadata, month, declared rent and service status; no document download or manual approval facade |
| `/ledger` | Append-only entries and latest state; no direct balance editing |
| `/redemptions` | Positive-point local-offer voucher lifecycle only, not all zero-point pilot offer taps |
| `/members` | Account status and authoritative confirmed/pending/available balances |
| `/events` | Individually authorised Events read view and existing editor/order/scanner tools; separate origin/session and per-event scanner grants |
| `/messages` | GCP-only outbox sample (200 active rows) and recent 20 send outcomes; no recipient PII, resend action or claimed delivery guarantee |
| `/audit` | Existing immutable governed activity history |
| `/economics` | Existing audited earning-rule editor and business-access link; earning does not enable spending |

Suffixes are under `/admin/rewards`. Legacy overview/content/fraud links redirect
to overview/offers/audit rather than retaining fictitious risk tooling.

Business and offer changes retain existing backend validation, authorisation,
idempotency, publication/funding rules and audit. AI cannot publish, choose
financial authority, award points or create attestations. It extracts a draft
only after exact super-admin authorisation and authorised active-business lookup.

## API dependency

Backend branch `codex/rewards-admin-workspace-api-v1` provides private GETs at
`/v1/web/admin/ops/workspace/{summary,members,rent,ledger,redemptions}`.
All reuse the existing email-verified Identity Platform + exact active Cloud SQL
superadmin grant and default-off provisioning gate. Responses are no-store.
Reads are parameterised, read-only and timeout bounded. Counts/balances preserve
bigint precision as decimal strings. Pagination uses indexed UUID order, not
chronology, with a filter-bound cursor. Search accepts full record/member UUIDs,
not names, email or evidence text.

Checked-in grants support these readers without a new migration. Real
PostgreSQL 17 integration used existing migrations 001–024 and the non-owner API
role in a disposable localhost cluster; 7/7 checks passed and fixtures/container/
network were removed. This does not establish production IAM/schema acceptance.

## Policy and capability gaps — not hidden by the redesign

The accepted backend source has no staff manual rent-document review/read
endpoint. Its existing rent commands are not evidence approval/rejection or
completed ledger reversal. Raw evidence access also lacks the required GCS read
workflow. The page therefore displays metadata only and exposes no fake approval
button. A separately reviewed manual-review workflow is still needed for the
founder's latest pilot operating model.

The existing `local_offer_redemptions` constraint requires a positive points
cost. The separate Offers Desk stores recipient distribution vouchers, not
member-level zero-point customer redemptions. That pilot activity must not be
misrepresented as covered by this dashboard. Its durable schema and workflow
remain a separate implementation requirement.

The 29 September pilot plan supersedes older assumptions about spending, but
this UI change does not silently change the active earning/spending policy,
fund a pool or enable redemptions. Current parameters are read from the service;
the lifetime ceiling remains an existing backend policy, not a new UI decision.

## Local verification

- Web: 1,767 unit tests; 353 Rewards boundary tests; application and E2E
  TypeScript; standalone Rewards source boundary; trust lexicon gate.
- Full lint: no errors, 23 existing warnings outside the new workspace code.
- Production build passed; two pre-existing dynamic artwork file-tracing warnings.
- Browser: all 36 applicable signed-out/navigation/responsive/keyboard/focus/
  reduced-motion/accessibility cases passed across the final main run plus
  focused rerun after the tool button's accessible-name fix. Other project
  copies are intentionally skipped. These are local preview checks, not a
  positive founder-session acceptance test against hosted GCP.
- Backend: 343 unit/HTTP tests, TypeScript and Node 22 build; 7 real PostgreSQL
  integration cases. Production deployment and grants were not changed.

The local design preview is development-only and uses an unavailable loopback
API, never production credentials or manufactured customer totals. It cannot
substitute for a verified super-admin session for any reader or mutation.

### Release-gate follow-up — 30 September 2026

The initial CI security audit rejected the inherited Next 16.3.5 and
brace-expansion dependencies. Next and its matching ESLint configuration are
now 16.3.8; affected brace-expansion copies are 1.1.21 and 5.0.12. Both full and
production-only dependency audits report zero vulnerabilities. No audit gate
was bypassed or weakened.

The refreshed production build, 1,767 unit tests and 353 Rewards boundary tests
passed. The complete Daily workspace browser run on Next 16.3.8 passed 61 cases
across Chromium and both Rewards preview projects; 47 incompatible project
copies were intentionally skipped. This remains local development-preview and
signed-out evidence, not hosted founder-session acceptance.

Security scan `dd0cbffe-9de6-48b8-a498-099a8ce84a42` is sealed for the immutable
web range `cffb3cf..45224da`. It accounts for all 32 changed files and reports no
reportable findings within that source scope. It does not cover this subsequent
dependency/documentation follow-up, backend PR #50 or live deployed IAM. Web
PR #157 and backend PR #50 remain separate review and rollout gates.

## Rollout and acceptance

1. Review the API change before the web change. No migration is introduced.
2. Build immutable images and test in an isolated staging candidate. Preserve
   all authority/feature settings; do not enable banking, visits or financial
   actions for a dashboard release.
3. Verify a founder's exact-UID session can load real workspace data, and that
   signed-out, ordinary member, business and wrong-product sessions cannot.
4. Use isolated synthetic fixtures to verify business creation → profile edit →
   offer draft → publication guards → access/revocation → audit. Exercise AI only
   with explicit deployment credentials/flag and verify it saves a draft only.
5. Verify list filters/cursors, empty vs unavailable responses, authorised Events
   tools, outbox data-class boundaries, mobile and keyboard navigation.
6. Retire fixtures and return temporary flags to their prior state. Production
   rollout requires an accepted pinned image and authenticated dark smoke checks.
7. Roll back to the prior web/API images if any authority or critical flow fails.

No production deployment, cloud configuration, real balance, payment, email send,
account change, financial policy or Careers deployment was performed by this
implementation. Do not call the entire pilot end-to-end complete on this evidence.
