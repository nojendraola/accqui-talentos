# GCP Supabase exit architecture and cutover plan

Last verified: **17 September 2026**.

## Outcome

Move the remaining Accqui-controlled website dependencies from Supabase to GCP
without changing Rewards balances, enabling financial writes, or creating two
authoritative writers.

The target is deliberately split:

```text
Firebase Hosting
      |
Cloud Run: accqui-web-production
      |-- Identity Platform (account authentication)
      |-- Cloud SQL: platform database (website, property, talent, access)
      |-- Cloud Storage: private evidence and application objects
      `-- Rewards API -> existing Cloud SQL Rewards ledger
```

The existing Rewards database remains the sole financial ledger. Website,
property, hiring and evidence data must move to a separate Cloud SQL instance or
equivalent isolated database boundary. A general-platform migration must never
restore its tables into the Rewards ledger database.

## What is still on Supabase

The 17 September read-only production inventory found:

| Area | Observed production state |
| --- | --- |
| PostgreSQL | 17.6, approximately 28 MB total |
| Public application schema | 62 tables, 37 functions, 45 non-internal triggers, 81 RLS policies |
| Auth | 302 users, 327 identities, 70 sessions, 567 refresh-token rows |
| Password identities | 296 bcrypt `$2a$`, cost 10 |
| Provider combinations | 271 email/password; 25 email/password + Google; 6 Google-only |
| MFA | No enrolled factors observed |
| User-key dependencies | 28 public foreign-key columns reference `auth.users` |
| Storage | 9 private buckets, 261 objects, approximately 180 MB |
| Populated buckets | `candidate-files` 243; `property-evidence` 9; `video-submissions` 9 |
| Static application coupling | 195 source/script files reference Supabase clients or APIs; 60 touch Auth and 13 touch Storage |

No emails, user IDs, object paths, row contents, tokens or password hashes were
printed during inventory. The repeatable scanner is
`scripts/gcp/supabase-readonly-inventory.mjs`.

This is not a `pg_dump`-only migration. The application currently relies on:

- Supabase cookie refresh and Auth endpoints;
- browser and server PostgREST query builders;
- RLS policies using `auth.uid()` and, in one legacy policy, `auth.jwt()`;
- service-role bypasses for controlled server writes;
- Auth administration, action-link and password-reset APIs;
- private Storage uploads, signed URLs, list/download/delete calls;
- database functions, triggers and RPC calls.

## Target boundaries

### Identity Platform

Identity Platform becomes the account authority. Import the existing Supabase
UUID as the Firebase `localId`/UID so all current UUID foreign keys remain
stable. Do not allocate new UIDs for imported users.

Import rules:

- preserve the 296 bcrypt hashes after proving a small isolated import can sign
  in with the existing password;
- import Google provider subjects from `auth.identities` onto the same UID;
- never join an existing Firebase/mobile account to a Supabase account merely
  because their email strings match;
- treat a verified provider subject or a user-completed authenticated linking
  ceremony as the account-link proof;
- reject UID, email or provider-subject collisions into a review file rather
  than choosing a winner automatically;
- do not export Supabase sessions or refresh tokens. They are credentials, not
  durable user data.

Cloud SQL holds a minimal identity projection such as
`app_identity.users(id uuid primary key, status, created_at, updated_at)`. It is
the relational foreign-key anchor, not an authentication system, and stores no
password hashes or refresh tokens.

### Platform Cloud SQL

Create a new PostgreSQL 17 platform database in `europe-west2`, separate from
the Rewards ledger. Production requirements:

- high availability, automated backups and point-in-time recovery;
- encryption with Google-managed keys initially unless a reviewed compliance
  requirement selects CMEK;
- Cloud Run connectivity through the Cloud SQL connector and IAM, with no
  public database password in application configuration;
- transaction pooling and a small per-instance pool; connection limits are
  budgeted across Cloud Run maximum instances;
- a migration owner role, a no-login schema-owner role and narrow runtime
  reader/writer roles; the application never connects as `postgres` or owner;
- all foreign-key columns required by runtime joins and cascades indexed after
  measured review;
- migrations applied from source control and recorded in a new, honest ledger.

The current Supabase migration ledger is incomplete, so it must not be used as
proof of the live schema. Generate the target baseline from live catalog
introspection, compare it with repository migrations, and store a signed schema
manifest before loading data.

### Authorisation after PostgREST

Browsers do not connect directly to Cloud SQL. All database access passes
through server actions, route handlers or a private platform API.

Keep defence in depth in Postgres:

1. Verify the Firebase session at the HTTP boundary.
2. Begin a database transaction using a non-owner runtime role.
3. Set the verified UID with `set local app.current_user_id = '<uuid>'`.
4. Express migrated tenant and evidence policies against a stable
   `app_identity.current_user_id()` helper.
5. Force RLS on tenant/evidence tables and explicitly test owner-bypass and
   missing-context cases.
6. Commit or roll back before returning the pooled connection so identity
   context cannot leak between requests.

Replace the legacy email-based `auth.jwt()` policy with UID-based membership.
Complex `security definer` functions require explicit `search_path`, an internal
schema, their own caller checks and revoked public execution.

### Cloud Storage

Map each private Supabase bucket to a private GCS bucket or a prefix inside a
data-class bucket. Keep property evidence separate from recruitment media so
retention, access and incident response are independently controllable.

The migration preserves object keys only as lineage, not as authority. Every
request must re-authorise the caller before minting a short-lived, object-bound
signed URL. Original property evidence remains immutable; derivatives remain
separate objects.

Supabase metadata contains an ETag but no independent checksum field. The copy
job must stream each object, calculate SHA-256 from the bytes, upload with that
digest as controlled metadata, and record source length, target length and both
digests in a reconciliation manifest. Acceptance requires exact count and byte
agreement per bucket plus successful random re-download hashing.

## Application migration seams

Do not attempt a mechanical rewrite of 195 files in one pull request. Introduce
four narrow interfaces and move one domain at a time:

| Seam | Supabase implementation | GCP implementation |
| --- | --- | --- |
| `IdentityService` | Supabase Auth/cookies | Firebase Admin session cookies + Identity Platform |
| `PlatformRepository` | PostgREST/RPC | parameterised PostgreSQL repositories |
| `ObjectStore` | Supabase Storage | GCS signed uploads/downloads and service writes |
| `AuthorisationContext` | `auth.uid()` / JWT claims | verified UID + transaction-local DB context |

Recommended domain order:

1. public waitlist and low-risk content;
2. authenticated profiles, consents and notifications;
3. talent/applicant workflows and private candidate files;
4. partner access and invitation administration;
5. property occupancy, inspection and evidence workflows;
6. background jobs, webhooks and retention tooling;
7. remove the final Supabase client and environment settings.

Property/evidence moves last because its temporal access, privacy pinning,
immutable originals and signed-capability rules are the most sensitive.

## Delivery phases and gates

### Phase 0 — inventory and freeze contract

Status: **complete for read-only discovery**.

- capture schema, row estimates, identity/provider counts and Storage totals;
- classify all runtime dependencies;
- document the separate financial boundary;
- commit the repeatable non-PII scanner.

Exit gate: reviewed inventory with no production mutation.

### Phase 1 — shadow GCP foundation

Status: **staging infrastructure acceptance complete**. The foundation was
accepted empty; phases 2–4 have since imported isolated staging data.

Accepted staging state on 17 September 2026:

- `accqui-platform-staging`: PostgreSQL 17 Enterprise in `europe-west2`, zonal,
  private IP only, encrypted connections, deletion protection, backups and PITR;
- database `accqui_platform` with migration and runtime Cloud IAM database users;
- Cloud SQL Client and Instance User grants conditioned to
  `accqui-platform-staging`, preventing those identities from receiving the
  same IAM permissions on the Rewards instance;
- three private, uniform-access GCS buckets for recruitment,
  property-evidence and community-content, each with public access prevention
  and seven-day soft delete;
- migration and runtime service accounts with Cloud SQL Client, bucket-scoped
  object permissions, and runtime-only logging, metrics and tracing roles;
- operator impersonation scoped directly to the two staging service accounts;
  the runtime identity passed object create/read/delete and was denied bucket
  IAM administration, with the acceptance object removed afterward;
- on-demand backup `1789644262839` completed successfully and restored into an
  isolated temporary clone; the restored `accqui_platform` database and both
  IAM database users were verified, the source and Rewards instances stayed
  runnable, and the temporary clone was deleted afterward;
- a temporary Cloud Run job using the runtime identity and Direct VPC egress
  connected over TLS and returned `accqui_platform`; the same identity did not
  establish a Rewards database session during the bounded negative test. Both
  temporary jobs were deleted afterward;
- Identity Platform multi-tenancy enabled and empty tenant
  `Accqui-Staging-fwi9x` created; the existing project-level mobile identity
  namespace and its users remain separate and unchanged;
- a second run of the bootstrap completed successfully, proving resource
  creation is repeatable.

At the point of the foundation acceptance no Supabase identity, row or object
had been imported. The later rehearsals documented below use only the isolated
platform resources. The existing Rewards Cloud SQL database remains unchanged
and separate.

- run `infra/gcp/bootstrap-platform-staging.sh` to create only the isolated
  staging resources; the script is idempotent and does not import users or data;
- run `scripts/gcp/ensure-identity-staging-tenant.mjs` to create the empty,
  tenant-isolated Identity Platform namespace used by import rehearsals;
- restore GCP CLI authentication;
- provision staging and production platform Cloud SQL instances, databases,
  roles, backups, alerts and connectivity;
- enable Identity Platform providers without changing the production website;
- create private GCS buckets, service identities, retention rules and audit
  logging;
- store migration credentials only in Secret Manager.

Exit gate: empty target infrastructure passes connectivity, least-privilege,
backup/restore and denial tests. No user traffic is routed to it.

### Phase 2 — identity rehearsal

Status: **all 302 accounts imported into the isolated staging tenant; Google,
reset and disabled-account acceptance pass, with the founder existing-password
check still requiring founder entry**.

The 17 September rehearsal preserved all 302 source UIDs and imported 296 valid
bcrypt hashes with zero failures. All 31 Google provider links are configured
in the isolated tenant. Google sign-in, password-reset request and an exact
disabled-account test pass. The tenant contains 302 users: 301 disabled and
only the founder account active. No sessions, refresh tokens, recovery tokens
or confirmation tokens were copied.

- run `scripts/gcp/identity-collision-report.mjs` before every import; it reads
  identifiers transiently but emits aggregate counts only;
- export a tiny founder-controlled test cohort through a non-logging stream;
- dry-run collision checks against current Firebase users;
- import preserved UIDs, bcrypt hashes and provider subjects into an isolated
  Identity Platform environment;
- verify old-password sign-in, Google sign-in, reset, confirmation, disabled
  user and account-linking behavior;
- build dual token verification for the transition window.

Exit gate: every test account maps to one UID and every failed collision is
reported without automatic linking.

Preflight on 17 September 2026 found all 302 Supabase accounts collision-free:
zero UID, normalised-email or provider-subject collisions against the one
project-level Identity Platform account, and zero collisions against the empty
staging tenant. This is evidence for selecting a test cohort, not approval to
import it.

### Phase 3 — schema and data rehearsal

Status: **two clean isolated restores and exact reconciliation complete**.

Both restores produced 62/62 matching public tables, 13,692/13,692 matching
rows, 8/8 matching schema metrics and the same structural fingerprint
`f1d0c239ae3f2354e9c7f846e6ad69a2`. The retained rehearsal database is
`accqui_platform_rehearsal_20260917`. Supabase `auth.users` foreign keys were
replaced by the password-free `app_identity.users` projection. The duplicate
second rehearsal database was deleted after its report was preserved. See
`gcp-data-migration-2026-09-17.md`.

- build a live-derived target baseline replacing Supabase-only `auth` and
  `storage` dependencies with GCP equivalents;
- restore a snapshot into staging;
- run table count, primary-key range, aggregate and sampled row-hash checks;
- execute all database functions, triggers, RLS-equivalent policies and
  retention jobs under their intended runtime roles;
- repeat from a clean target to prove the process is deterministic.

Exit gate: two clean rehearsals produce the same schema fingerprint and
reconciliation report.

### Phase 4 — object rehearsal

Status: **complete for the full source inventory in staging and the private
production data-class buckets**.

All 261 objects totalling 185,232,055 bytes were copied into private staging
GCS data-class buckets. Every target matched source length and per-object
SHA-256 metadata; missing and mismatched counts are both zero.

On 18 September the same accepted inventory was copied into the three private
production data-class buckets. Production contains 252 recruitment objects and
9 property-evidence objects; community is empty. Count, total bytes and every
available SHA-256/CRC32C/MD5 checksum match staging, with zero missing,
unexpected or mismatched objects. GCS is still non-authoritative.

- copy all nine buckets into staging GCS;
- calculate byte-level SHA-256 during transfer;
- compare object count, total bytes, MIME rules and sampled re-download hashes;
- exercise signed upload, read, replay refusal, deletion and retention paths.

Exit gate: zero unexplained object differences and no public bucket/object.

### Phase 5 — application strangler rollout

Status: **bearer and browser-session identity seams, a Cloud SQL authorisation
context, provider-neutral repository boundary and the first GCS storage domain
are implemented; all remain default-off and no traffic has moved**.

The first application seam is deliberately limited to server-side bearer API
verification. `ACCQUI_BEARER_IDENTITY_MODE` supports `supabase` (the default),
`dual` and `identity-platform`. Dual mode routes only exact known issuer values
to their matching verifier; the unverified issuer chooses the verifier but
never grants identity. Identity Platform verification is tenant-bound, checks
revocation through the Firebase Admin SDK and uses Cloud Run application-default
credentials. It requires `ACCQUI_IDENTITY_PLATFORM_PROJECT_ID` (or
`GOOGLE_CLOUD_PROJECT`) and `ACCQUI_IDENTITY_PLATFORM_TENANT_ID`.

This seam does not change browser cookies, sign-in forms, PostgREST access,
Storage access or the production authority. It must remain in `supabase` mode
until the disabled rehearsal tenant is enabled for an approved cohort and the
password, Google-provider, reset, disabled-user and rollback matrix passes.

The staging-only runtime prerequisite is provisioned. Custom role
`accquiIdentityTokenVerifier` contains exactly `firebaseauth.users.get` and is
bound only to `accqui-platform-runtime-stg`; the production web and Rewards
service accounts do not receive it. An impersonated IAM check confirmed that
the staging runtime has `firebaseauth.users.get` while user update, user delete
and tenant administration remain denied. This permission supports the Admin
SDK's revocation/disabled-user lookup and does not enable the tenant or route
traffic.

The first `PlatformRepository` slice is also implemented for the public
waitlist. The server action now depends on `WaitlistRepository` and receives
only the business outcomes `created`, `giveaway_completed` or `already_exists`;
it no longer receives a Supabase client, PostgREST row or provider error.
Production write authority is unchanged. The Cloud SQL adapter and one atomic,
parameterised `INSERT ... ON CONFLICT ... DO UPDATE` function are now present
behind exact staging-only gates. Migration, rollback-only SQL acceptance and a
real private-IAM Cloud Run smoke passed with zero retained synthetic rows. The
writer must remain disabled until PII-safe shadow reconciliation passes and a
durable welcome-email transition prevents duplicate delivery.

The browser seam supports `supabase` (default), `dual` and
`identity-platform`. Dual sign-in requires the imported Identity Platform UID
to equal the Supabase UUID, and creates an eight-hour tenant-bound HttpOnly
server session only after exact-origin, CSRF, revocation and recent-auth checks.
The final mode must stay off while page/data authorization still depends on
Supabase sessions.

Property evidence has the first provider-neutral object-store selector with
Supabase default, shadow comparison and gated GCS modes. GCS originals use
create-only generation preconditions, derivatives require exact-generation
replacement and reads are generation-bound. Direct browser upload transport
still needs migration before GCS can become authoritative.

The application-source inventory currently finds 205 files with direct
Supabase coupling: 43 auth, 149 database, 18 storage and 39 client/config files
(categories overlap). This inventory is a migration gate, not a claim that
those files are all independent work items.

- add the four interfaces above;
- move domains in the stated order;
- mirror reads from Supabase and GCP for comparison, but keep one writer;
- record mismatch metrics without logging personal row content;
- run two-user/two-tenant isolation tests for every moved domain.

Exit gate: GCP read results match the Supabase authority for a full observation
window and all migrated writes are still disabled in production.

### Phase 6 — production cutover

1. Announce a short maintenance window and disable platform writes.
2. Capture immutable database, identity and object exports.
3. Apply the final public-table delta to Cloud SQL.
4. Copy the final object delta and close the reconciliation manifest.
5. Import remaining identities and run collision checks.
6. Switch new sign-ins and platform repositories to GCP.
7. Run public, password, Google, portal, admin, partner, upload, evidence,
   webhook, scheduler and Rewards read smoke tests.
8. Enable platform writes on GCP only after acceptance; Supabase remains
   read-only.

Financial capabilities, automated rent and banking remain under their existing
independent flags throughout.

### Phase 7 — observe and retire

- retain Supabase read-only through the rollback window;
- reconcile identities, table counts, writes, jobs and objects daily;
- expire the Supabase-session grace period;
- remove Supabase keys from Cloud Run only after no call sites remain;
- take final encrypted exports before project deletion is separately approved.

## Rollback

Rollback is a controlled authority switch, not simultaneous writes.

- Before GCP writes are enabled: point reads and sign-in back to Supabase.
- After GCP writes are enabled: freeze writes first, export the GCP delta,
  reconcile it into Supabase or retain GCP as authority, and only then route
  traffic. Never simply turn Supabase writes back on.
- Keep the accepted Cloud Run image, GCS manifests, Cloud SQL backups and
  Supabase exports until the observation window closes.
- A failed identity import does not delete or modify the Supabase user.

## Remaining approvals and blockers

The source export, full staging identity import, two staging Cloud SQL
rehearsals, production platform foundation and full production Storage shadow
copy are complete. The 261 production objects reconcile exactly by count, byte
size and checksum. Community, recruitment, property and applicant-portal reads
now have default-off Cloud SQL shadow seams; recruitment uploads have a
Supabase-authoritative GCS observation seam. End-user password, reset, callback
and registration paths are provider-neutral and remain Supabase-default. Their
SQL contracts have not been applied to production. Production identity,
database and Storage authority remain unchanged.

The remaining gates are:

1. Complete the founder-entered existing-password acceptance check.
2. Rebuild a clean production shadow database from the transformed source
   package; the managed rehearsal export restored rows but exposed legacy
   Supabase default-privilege dependencies and is not accepted for authority.
3. Apply the new community, recruitment and property read contracts to a clean
   shadow database and complete their reconciliation windows. Continue the
   domain-by-domain repository and upload-transport rollout: the current source
   inventory still finds 205 files directly coupled to Supabase Auth,
   PostgREST, Storage or client configuration. Categories overlap and the count
   includes the newly isolated Supabase repository adapters, so the total can
   rise while direct page/action coupling falls. It is a removal backlog, not
   an authority claim. Auth-, database- and storage-coupled counts are now 43,
   149 and 18 respectively.
4. Select the production maintenance window and session grace period, freeze
   writes, create the final replacement snapshot and reconcile it before any
   authority switch.

Do not route production traffic to the rehearsal database or enable GCP writes
until these gates pass. Financial operations, banking and automated rent remain
outside this cutover.
