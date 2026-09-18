# GCP production cutover status — 18 September 2026

## Executive state

The GCP production foundation is ready, but the application has **not** moved
its data authority away from Supabase. This is intentional. Both production
Cloud Run services still have every GCP authority flag absent, Supabase remains
the sole platform writer, and financial, rent and banking authority is outside
this cutover.

The read-only production foundation preflight passed on 18 September 2026:

- private regional PostgreSQL 17 Cloud SQL, encrypted-only, backups, PITR,
  deletion protection and IAM database authentication;
- separate least-privilege migration and runtime identities;
- three private data-class buckets with public-access prevention and scoped
  object roles;
- no forbidden broad IAM binding;
- isolated Identity Platform tenant with Google and password providers,
  client sign-up locked, 302 imported accounts, 301 disabled and only the
  founder account active;
- candidate and production Cloud Run services still default-off.

## Accepted migration evidence

| Surface | Accepted evidence | Current authority |
| --- | --- | --- |
| Identity | 302 imported accounts; 296 password hashes; 31 Google links; Google, reset-request and disabled-user checks passed | Supabase |
| Object data | 261 objects, 185,232,055 bytes; exact destination count, size and checksum match | Supabase |
| Database rehearsal | Two staging restores matched 62/62 tables and 13,692/13,692 rows | Supabase |
| Application seams | Server identity; browser password/reset/callback guards; community, recruitment, property, portal, renter-record, member and candidate-booking read shadows; recruitment and renter-photo observations | Supabase |

The founder existing-password check still requires founder-only entry in the
local acceptance harness. No operator or automation should receive that
password.

## Why production database authority is not ready

The managed Cloud SQL export/import path preserved Supabase legacy role and
default-privilege statements. Cloud SQL correctly refused those statements.
The resulting production databases are rehearsal artefacts, not accepted
authority targets.

The accepted route is now implemented and tested: a direct, least-privilege
source export created with `pg_dump --no-owner --no-privileges`, passed through
a streaming, fail-closed Supabase-to-Cloud-SQL transformer, sealed in a v2
manifest with SHA-256 digests, restored into an empty target and reconciled
before activation. The transformer strips known provider privilege state,
rewrites the identity anchor, defers application triggers and foreign keys, and
rejects unknown privileged statements. That route still needs approved
temporary source database access. The application has no source database
password in its runtime secrets, and one must not be copied into the repository,
shell history, logs or chat.

Do not delete the partial databases until the final package is sealed and an
operator has approved their exact names. Do not reuse a partial database for
authority.

## Remaining transaction

1. Complete the founder-entered existing-password acceptance check.
2. Approve a maintenance window and a secure temporary source database
   credential channel.
3. Create a fresh baseline package and restore it to an isolated clean shadow.
4. Apply the community, recruitment and property read contracts there; run
   exact row parity and two-actor isolation tests.
5. Finish the remaining provider-neutral Auth, Postgres and Storage access
   paths and observe them with Supabase still authoritative.
6. At the maintenance window, freeze platform writes and verify the freeze from
   both public and privileged paths.
7. Create a complete post-freeze replacement snapshot, seal its manifest,
   restore it into an empty accepted production database and reconcile all
   counts and schema checks.
8. Deploy one immutable candidate image, enable Identity Platform and GCP reads
   only for candidate acceptance, then run public, password, Google, portal,
   admin, partner, upload, evidence, webhook and scheduler checks.
9. Switch the one authoritative writer to GCP, run activation preflight, then
   unfreeze writes only after acceptance passes.
10. Keep Supabase read-only through the rollback window. Reconcile daily and
    remove Supabase runtime keys only after the direct-call inventory reaches
    zero.

If any identity, isolation, reconciliation or acceptance check fails, keep or
restore Supabase authority. Never enable both writers.
