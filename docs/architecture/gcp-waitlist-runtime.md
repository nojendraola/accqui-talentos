# GCP platform waitlist runtime

## Scope

This is the first non-financial `PlatformRepository` migration slice. It covers
only the public `joinWaitlistAction` path. Supabase remains the production
authority and the sole production writer. Admin, portal, review-submission,
beta-cohort and erasure flows still use Supabase and block a domain cutover.

The target for runtime acceptance is the isolated PostgreSQL 17 database
`accqui_platform_rehearsal_20260917` on `accqui-platform-staging`. It is not the
Rewards ledger database.

## Runtime boundary

- `@google-cloud/cloud-sql-connector` uses Cloud Run application-default
  credentials and automatic IAM database authentication over private IP.
- No database password is accepted by the application.
- The pool is capped at five connections per instance and applies connection,
  query, statement and lock timeouts.
- The IAM database principal receives `USAGE` on `accqui_runtime` and `EXECUTE`
  on the waitlist join and welcome-completion functions only.
- It receives no direct `SELECT`, `INSERT`, `UPDATE` or `DELETE` privilege on
  `public.waitlist` or the welcome-transition outbox, no schema creation, no
  `BYPASSRLS` and no Rewards access.
- Both functions are `SECURITY DEFINER`, have an empty fixed `search_path`, use
  fully qualified objects and have `PUBLIC` execution revoked.

The function serialises one normalised email with a transaction advisory lock,
uses expression-index conflict handling on `lower(email)`, fills only null
giveaway fields, never resets verified/rejected status and returns only
`created`, `giveaway_completed` or `already_exists`.

Migration 003 adds a transactional welcome outbox. A fresh join or first
giveaway completion creates one unique transition in the same transaction as
the waitlist change. Pending transitions are replayed on a later duplicate
request, Resend receives a deterministic transition-based idempotency key, and
the transition is marked sent only after provider acceptance. Supabase keeps
its current behavior while it remains the live writer.

## Default-off activation contract

Cloud SQL writes require every condition below:

1. `ACCQUI_WAITLIST_REPOSITORY_MODE=cloud-sql`
2. `ACCQUI_WAITLIST_CLOUDSQL_WRITES_ENABLED=true`
3. `ACCQUI_DEPLOYMENT_ENVIRONMENT=staging`
4. `GOOGLE_CLOUD_PROJECT=accqui-rewards-production`
5. the exact staging instance connection name
6. the exact staging runtime IAM database user

Unknown modes and incomplete combinations fail closed. Production has none of
these settings and therefore continues to use Supabase.

## Acceptance evidence

The local PostgreSQL 17 matrix executes the real migration, checks that the
runtime can execute the function but cannot access the table directly, and
tests fresh, duplicate, case-insensitive, giveaway completion, no-overwrite,
verified-status, durable welcome replay/completion and mixed concurrency
behavior. The current local matrix completed nine cases and 300 concurrent
attempts with exactly zero duplicate normalised emails.

`infra/gcp/sql/002_platform_waitlist_acceptance.sql` repeats the privilege and
business-state checks against the restored staging schema inside a transaction
that always rolls back. Cloud SQL's built-in import operator cannot impersonate
an IAM database role, so hosted SQL acceptance proves the exact role's grants
and executes the definer function as the trusted import operator. The local
PG17 matrix additionally executes the function under the exact runtime role.

Staging acceptance completed on 17 September 2026:

- backup `1789677398470` was captured before migration;
- migration 001 and rollback-only acceptance 002 passed on
  `accqui_platform_rehearsal_20260917`;
- Cloud Build `5f070040-1f86-40ad-88ad-aefc90853cb5` produced immutable image
  digest `sha256:610bcf6284ad1f9c333783fe4493d6e00d4c15e6560db8a461fe0ceca1f979e5`;
- Cloud Run execution `accqui-platform-waitlist-smoke-xlcfw` connected over the
  private network using `accqui-platform-runtime-stg`, proved execute-only
  runtime access, exercised four outcome transitions and retained zero
  synthetic rows after rollback;
- the one-off Cloud Run job and temporary source-bucket grants were removed.

The durable welcome-transition follow-up was accepted on the same isolated
database after PR #62 merged:

- backup `1789681699805` was captured before migration 003;
- migration 003 import operation
  `1d44a490-7d7e-4bc3-beb2-40ac0000002d` and rollback-only acceptance 004
  import operation `1d2af4a4-11df-467f-a53b-3b5b0000002d` both completed;
- Cloud Build `59e332ca-e8c6-4dec-9708-fbcc821386ac` produced immutable image
  digest `sha256:5377a2470a99bb73ee0c86bd14e4dba3907f28e9cba606ef0aeb7e2f7b241f65`;
- Cloud Run execution `accqui-platform-waitlist-welcome-smoke-vx8th` used the
  exact staging runtime identity and private network, proved that the legacy
  outbox-free function is no longer executable, exercised four outcomes,
  replayed and completed overlapping durable transitions, and retained zero
  synthetic rows after rollback;
- the execution returned `result=pass`, `privateIamConnection=true`,
  `executeOnlyRuntime=true`, `durableWelcomeTransitions=true`, `outcomes=4`
  and `persistedSyntheticRows=0`;
- the one-off job and all temporary Cloud Build and migration-bucket grants
  were removed. The immutable image, build record and execution logs remain as
  audit evidence.

Application Cloud SQL writes remain disabled. The smoke establishes runtime
reachability and privilege isolation; it does not make Cloud SQL authoritative.

The PII-safe shadow reconciliation follow-up completed on 18 September 2026:

- backup `1789684977919` was captured before reconciliation migration 005;
- final migration 005 import operation
  `479f655a-203b-4df8-b1e5-13ee0000002d` and rollback-only acceptance 006
  operation `b7d9d008-a08d-4487-8442-4d3a0000002d` both completed;
- migration 005 removes the legacy `migration_control` definer functions and
  schema grant, recreates the reconciliation functions with an explicit ACL,
  and places an `EXCLUSIVE` table barrier around apply-mode upserts;
- Cloud Build `e9a15bd0-d2d2-41f8-a31f-d3ea4bf79f4e` produced immutable
  image digest
  `sha256:8166b587bb36228b40e3e851e337493c330818eed3155ac8d784694460169e50`
  from commit `fb1e02b9309380cb6610426a18b78de5448442c4`;
- Cloud Run execution `accqui-platform-waitlist-reconcile-compare-mrczk` used
  atomic, created-at-bounded Supabase source snapshots and matched all 56 rows:
  zero missing, target-only, mismatched or duplicate-normalised-email rows and
  zero field mismatches;
- the aggregate report explicitly recorded `piiIncluded=false`,
  `stableRowDigestsIncluded=false`, `productionAuthorityChanged=false` and
  `result=pass`;
- compare mode was already exact, so no unnecessary apply-mode write was run;
- the one-off reconciliation job, source/import bucket grants and migration
  identity's two temporary Supabase secret grants were removed after evidence
  capture.

Supabase remains authoritative and the sole live waitlist writer. No deployed
service or job has either Cloud SQL waitlist-write activation flag.

## Remaining cutover blockers

- Move review insertion, admin reads/updates/exports, beta-cohort selection and
  GDPR export/deletion behind repository contracts.
- Run an observation window with Supabase still authoritative.
