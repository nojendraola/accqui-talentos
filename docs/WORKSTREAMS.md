# Accqui workstreams

Last updated: 12 September 2026

Claim an owner and branch before changing code. One person owns a workstream at a time. Work may run concurrently only when file and contract boundaries are clear.

| ID | Workstream | State | Base / branch | Depends on | Primary boundary |
| --- | --- | --- | --- | --- | --- |
| WEB-01 | Rewards renter, partner and admin interface | In review | `feat/rewards-web-v1`, PR #23 | — | `src/app/app`, `src/app/partners`, `src/app/admin/rewards`, Rewards CSS/components |
| SEC-01 | Dependency remediation (owner: Codex) | Draft PR; CI verification | `fix/rewards-web-dependency-vulnerabilities`, PR #24; base WEB-01 | Browser CI and maintainer review | Dependency manifests/locks, worker installs, regression tests; no financial behavior changes |
| ID-01 | Supabase ↔ Rewards identity bridge | Ready | Branch from WEB-01 until merged | WEB-01 | Same-origin gateway and Rewards authentication; no UI redesign |
| DB-01 | Partner tenant access migration | Ready for staging review | Migration 0040 on WEB-01 | Identity contract | `rewards_partner_access`; apply staging only, regenerate types afterward |
| API-01 | Web Rewards read gateway | Blocked by ID-01 | New dedicated branch | ID-01 | `/api/rewards/*` reads; no financial mutation |
| API-02 | Governed Rewards writes | Blocked | New dedicated branch | API-01, DB-01, reconciliation | Idempotent rent submissions, validations and redemptions behind kill switch |
| PARTNER-01 | Partner onboarding and tenant management | Planned | New dedicated branch | DB-01, API-01 | Invitations, roles, branches and status; no direct client writes |
| RENT-01 | Direct rent evidence verification | Planned | New dedicated branch | API-02 | Landlord/agency/friend/student accommodation flows and international prepayment |
| WALLET-01 | Apple and Google Wallet membership pass | Planned | Mobile/service repository branch | Identity bridge, ledger read API | Pass issuance and server-pushed balance updates |
| GIFTCARD-01 | Authorised supplier integration | Commercial dependency | Separate service branch | Supplier contract | Catalogue, purchase, fulfilment, reconciliation and refund handling |
| RELEASE-01 | Production launch and monitoring | Blocked | Integration/release branch | All launch gates | Feature flags, rollback, alerts, support and store/web release evidence |

## Integration order

```text
WEB-01
  ├─ ID-01 ── API-01 ── API-02 ── RENT-01
  └─ DB-01 ── PARTNER-01 ──────────┘

ID-01 + API-01 ── WALLET-01
Supplier contract ── GIFTCARD-01
All launch gates ── RELEASE-01
```

## Coordination updates

SEC-01: local audits report zero vulnerabilities across all three dependency
trees; 899 unit tests, six dispatcher tests, lint/type/build and 23 production
request checks pass. Local Chromium launch is sandbox-blocked. CI exposed
missing optional native lockfile entries; portable npm 10 lockfile verification
is part of this fix. Next reviewer: maintainer after CI/browser confirmation.
Detailed evidence and limitations: `docs/REWARDS_WEB_HANDOFF.md`.

When a workstream changes state, update its row with:

- owner;
- branch and pull request;
- completed verification;
- new dependency or blocker;
- next reviewer or approval required.

If two workstreams need the same file or schema contract, stop implementation and agree the interface in a small contract PR first.
