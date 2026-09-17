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

Application Cloud SQL writes remain disabled. The smoke establishes runtime
reachability and privilege isolation; it does not make Cloud SQL authoritative.

## Remaining cutover blockers

- Apply migration 003 and rollback-only acceptance 004 to staging, then rerun
  the private-IAM Cloud Run smoke against the immutable reviewed image.
- Move review insertion, admin reads/updates/exports, beta-cohort selection and
  GDPR export/deletion behind repository contracts.
- Add PII-safe row-level reconciliation preserving `waitlist.id` and
  `created_at` before any shadow replay.
- Run an observation window with Supabase still authoritative.
