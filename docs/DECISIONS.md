# Accqui decision register

Last updated: 18 September 2026

Accepted decisions are changed through a reviewed pull request that explains the reason, migration and rollback. Do not silently replace them in implementation.

| ID | Decision | Status |
| --- | --- | --- |
| ACC-001 | Accqui is completely free for renters in v1. | Accepted |
| ACC-002 | The reference value is 1,000 Accqui Points ≈ £5; an individual reward may have a different disclosed rate. | Accepted |
| ACC-003 | Every points movement is represented in an append-only, auditable ledger. Cloud SQL Rewards is the financial source of truth. | Accepted |
| ACC-004 | Local partner discounts and return-visit journeys are merchant-funded and protected by explicit budgets and limits. | Accepted |
| ACC-005 | Discounted gift cards must come from authorised wholesale or API suppliers; no unsupported scraping or consumer-account purchasing. | Accepted |
| ACC-006 | Rent and promotional points come from a controlled Accqui marketing pool, with issuance and liability controls. | Accepted |
| ACC-007 | AI may personalise discovery, rank relevant places, explain activity and assist operations. AI never decides balances, eligibility, fraud outcomes or settlement. | Accepted |
| ACC-008 | Rent verification v1 uses direct evidence and asks whether rent is paid to a landlord, letting agency, friend or student accommodation. Open banking is a later enhancement. | Accepted |
| ACC-009 | International students may verify prepaid accommodation using tenancy/accommodation evidence and payment proof without requiring a partner integration. | Accepted |
| ACC-010 | The website uses Supabase Auth. Existing Firebase mobile identities require an explicit, verified account-linking bridge; email alone is insufficient. | Accepted |
| ACC-011 | Supabase stores web identity and tenant access only. It must not hold a second mutable Rewards balance. | Accepted |
| ACC-012 | Partner access is tenant-scoped and role-based. Every privileged operation rechecks user, partner, role and partner status server-side. | Accepted |
| ACC-013 | The web app calls a same-origin Rewards gateway; browsers never receive service credentials or direct Cloud SQL access. | Accepted |
| ACC-014 | Production financial writes remain behind a kill switch until staging reconciliation, authorization and rollback checks pass. | Accepted |
| ACC-015 | Apple Wallet and Google Wallet membership passes reflect server-confirmed membership and points state; the pass itself is not a financial ledger. | Accepted |
| ACC-016 | Accqui-controlled production runtimes consolidate on GCP. Web hosting moves to Cloud Run first; Supabase Auth, Postgres and Storage move through a reversible rolling migration with one authoritative writer at every stage. App stores and GitHub remain external distribution/source systems. | Accepted |
| ACC-017 | The non-financial platform production boundary is the separate `accqui-platform-production` PostgreSQL instance/database plus three private GCS data-class buckets. Provisioning and data-copy work must keep browser identity, repository, object-store and authorisation authority defaulted to Supabase until acceptance and rollback gates pass. | Accepted |

## Open decisions

- Final Supabase-to-Rewards identity assertion mechanism and existing Firebase account migration sequence.
- Identity Platform session-grace duration and the controlled cohort used to prove bcrypt and Google-provider imports.
- Production maintenance window and the direct Supabase export method; temporary database access currently requires SSL enforcement.
- Launch gift-card supplier and commercial rates.
- Exact v1 rent-award limits, evidence retention period and manual-review service level.
- Whether Samsung Wallet is included at launch or follows Apple and Google Wallet support.
