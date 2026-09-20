# GCP Supabase exit execution ledger — 19 September 2026

## Governing state

- Integration base: `main` at `393af7d5e8e7ae8045236e4c60f553e47da762fb`.
- Execution branch: `ola/gcp-supabase-exit-final`.
- Supabase remains the sole production platform identity, database and object
  authority.
- Every GCP production authority and write gate remains absent/default-off.
- The Rewards Cloud SQL ledger is a separate financial boundary and is not a
  target of this migration.
- Banking, automated rent and other financial authority remain disabled.

No production cutover, write freeze or destructive operation is authorised by
this ledger. Those operations retain the checkpoints in the main cutover plan.

## Refreshed source baseline

Before the first slice, `node scripts/gcp/source-authority-inventory.mjs`
scanned 564 source files and reported 209 direct Supabase-coupled files. After
the account-shell, Community, property-identity, admin-identity and Community
administration slices, 196 coupled files
remain:

| Category | Files | Removal gate |
| --- | ---: | --- |
| Database/PostgREST/RPC | 144 | No live page, route, action or worker calls PostgREST/RPC |
| Authentication | 27 | Identity Platform sessions serve every web/native identity path |
| Storage | 18 | Every object flow uses the authorised GCS object-store boundary |
| Client/configuration | 39 | No production Supabase client or runtime variable remains |
| Realtime | 0 | No source migration required |
| Edge Functions client | 0 | No source migration required; operational hooks are inventoried separately |

Categories overlap. Adapter files remain in the count until the rollback window
closes, so the total is a removal backlog rather than an authority percentage.

## Current accepted transfer evidence

| Surface | Accepted evidence | Authority now |
| --- | --- | --- |
| Identity | 302 imported UIDs, 296 password hashes, 31 Google links | Supabase |
| Database | Two rehearsals matched 62 tables and 13,692 rows | Supabase |
| Objects | 261 objects and 185,232,055 bytes match by count, size and checksum | Supabase |
| Infrastructure | Private PG17 Cloud SQL, private GCS, isolated Identity Platform and least-privilege IAM | Default-off |

## Execution workstreams

| Order | Workstream | Immediate scope | Exit evidence |
| ---: | --- | --- | --- |
| 1 | Account/session reads | Remove page-level Auth/profile bypasses and route all reads through provider-neutral boundaries | Actor-bound source/target parity and no direct page imports |
| 2 | Member and public content | Profiles, consents, notifications, feedback, waitlist administration | Read observation window; writes still Supabase-only |
| 3 | Talent and candidate | Applications, interview repositories, candidate files, feedback and calendar workflows | Two-user isolation plus file parity |
| 4 | Partner/admin | Invitations, memberships, roles, admin reporting and operational writes | Exact-role acceptance and replay-safe writes |
| 5 | Property/evidence | Occupancy, inspections, records, photos, videos and retention | Temporal access, immutable-original and two-tenant acceptance |
| 6 | Jobs and hooks | Email outbox, webhooks, reapers, media dispatch and scheduled work | Idempotency/replay matrix on GCP |
| 7 | Final removal | Supabase middleware, packages, environment variables and adapters | Zero runtime call-site and secret inventory |

## First execution slice

The authenticated Rewards shell previously bypassed the account repository and
queried `profiles` with `supabaseAdmin`. It now obtains the same bounded name and
email projection through `getOwnProfile`, which uses the existing
Supabase-authoritative, Cloud-SQL-shadow account portal repository. The fallback
display remains `Member`, and no write or production authority behaviour
changes. The post-slice inventory is 208 coupled files, with the database
category reduced from 150 to 149.

## Community authority slice

The Community home, discussion page and write actions now resolve their actor
through `currentBrowserIdentity` and obtain persistence through one async,
provider-neutral repository selector. The Cloud SQL authority path does not
construct a Supabase client. It is currently staging-only and remains
unreachable unless all of these agree:

1. the exact staging or production Cloud SQL target and IAM database user;
2. `ACCQUI_COMMUNITY_REPOSITORY_MODE=cloud-sql`;
3. `ACCQUI_COMMUNITY_CLOUDSQL_WRITES_ENABLED=true`;
4. `ACCQUI_BROWSER_IDENTITY_MODE=identity-platform`; and
5. `ACCQUI_DEPLOYMENT_ENVIRONMENT=staging`.

The target database contract exposes two actor-bound `SECURITY DEFINER`
functions for discussion and comment creation. The runtime IAM role receives
function execution only and retains no direct table-write privileges. The
functions obtain the author solely from `app_identity.current_user_id()`, use an
empty search path, validate lengths again in PostgreSQL and run inside the
existing bounded actor transaction. Installation, catalog acceptance and a
staging-only rollback write matrix are committed as migrations 004–006.

No Community authority flag has been enabled in any deployed environment. The
source inventory fell from 208 to 205 coupled files and authentication coupling
from 46 to 43; database coupling remains 149 because the rollback-period
Supabase adapter is intentionally retained.

Production Cloud SQL authority is rejected in code even when legacy production
approval and freeze variables are present. The Community page and its member
and admin actions now share the provider-neutral repository. The outer admin
layout still uses Supabase for the wider admin shell, so a Community route under
that layout is not yet independently operable with Supabase unavailable.

The production freeze-confirmation variable is an application-side interlock,
not the freeze itself. Cutover still requires revoking/refusing Community
writes at the Supabase database boundary and proving old immutable deployments
cannot insert before any Cloud SQL writer is enabled. This prevents a rolling
deployment from becoming two simultaneous authorities.

## Property browser-identity slice

The property web actions already passed a server-verified UID into explicit
service functions and service-role database boundaries; none required a
cookie-bound PostgREST client. Their eleven page/action entry points now obtain
that UID through the same `currentBrowserIdentity` selector used by the portal
and Community. A minimal `currentBrowserUserId` projection returns only a
verified UID and collapses signed-out, rejected and unavailable sessions to
`null`.

This changes no property data provider or write authority. Supabase remains the
default identity mode and sole property database writer. When Identity Platform
is later selected, these entry points can verify its tenant-bound session
without retaining a hidden Supabase cookie dependency. A bounded call-site test
prevents the eleven surfaces from reintroducing `supabaseServer` or direct
`auth.getUser` calls. The source inventory is now 201 coupled files, including
32 auth-coupled files; database and storage counts remain 149 and 18.

## Admin and invitation identity slice

Admin settings and team pages now read the caller's profile through the account
portal repository after provider-neutral identity verification. The manual AI
review route delegates authentication and role enforcement to the shared admin
guard instead of repeating a cookie-authenticated profile query. Admin invite
landing and acceptance flows now verify the selected browser identity, require
an email verified by that identity provider, and retain their case-insensitive
email-match defence before promoting that same UID. Dual mode exposes the email
only when both verified providers agree; user-editable profile email is never
an invitation authority signal.

Invite mutation, promotion, audit and AI review persistence remain on the
Supabase authority. This slice only removes duplicate authentication/profile
reads and adds bounded call-site regression tests. The inventory is now 198
coupled files: 27 auth, 146 database, 18 storage and 39 client/config.

## Community administration authority slice

The `/admin/community` page and its five independently callable mutations no
longer import a Supabase client or admin guard directly. They obtain a verified
browser UID through `currentBrowserIdentity`, authorize that actor through the
selected Community repository and validate all untrusted strings, dates, URLs,
booleans and identifiers before persistence. The Supabase adapter remains the
default rollback-period authority and repeats the admin-role check inside every
mutation. Shadow mode observes only reads and forwards every write solely to
Supabase.

The Cloud SQL adapter routes announcement creation, event creation, post/event
deletion and announcement pinning through six exact functions in the private
`accqui_runtime` schema. Each function derives the actor from the
transaction-local verified UID, resolves `admin` or `super_admin` from the
database, uses an empty search path and writes its audit row in the same
transaction as the business change. The runtime IAM role receives only exact
function execution; direct Community and audit-table mutations are revoked.

Migrations 007–009 provide the administration authority contract, migration
identity catalog acceptance and runtime-identity functional acceptance. The
staging runner requires separate isolated admin and non-admin UUIDs, a new
phase-specific approval phrase and the exact migration/runtime IAM identity.
Fixture creation plus migration/catalog acceptance is atomic; runtime
acceptance rolls back all writes; cleanup matches both UUID and invalid-domain
email and refuses to remove fixtures with dependent rows. No actor UUID, email,
row data or provider error is emitted in logs.

The source inventory is now 196 directly coupled files: 27 authentication, 144
database, 18 storage and 39 client/configuration. Categories overlap. The
Supabase Community adapter remains intentionally present for default authority
and rollback, so this is a call-site reduction rather than a package-removal
claim.

Staging acceptance completed on 20 September. Cloud Build
`1d6758ff-22ee-4b12-9748-f1f8e366dac7` built exact branch commit `602c906` as
digest
`sha256:eba51c89407399c4f51410cf754576912349b51b9f00ca12874b80f208d3f9d9`.
The accepted execution sequence is:

| Check | Evidence | Result |
| --- | --- | --- |
| Admin authority install and catalog acceptance | `accqui-community-migrate-staging-vclxd` | Migration 007 installed atomically; two disabled collision-checked fixtures created |
| Runtime admin/non-admin acceptance | `accqui-community-accept-staging-b98tc` | Full function contract, role refusal, direct-write refusal, audit attribution and rollback parity passed |
| Exact fixture retirement | `accqui-community-migrate-staging-vvpvk` | Both profiles and disabled identity projections removed; dependent-row count was zero |
| Runtime least-privilege idle preflight | `accqui-community-accept-staging-gqfsv` | Required functions present and direct Community/audit table writes denied |
| Final migration-side inspection | `accqui-community-migrate-staging-7llfv` | Registry, identity helper and Community relations present |

The first fixture-retirement attempt, execution
`accqui-community-migrate-staging-rklcl`, failed closed with PostgreSQL code
`28000` because forced RLS correctly rejected an identity-free dependency
query. It deleted nothing. Cleanup was changed to install only the exact
disabled admin fixture as a transaction-local actor, retaining RLS enforcement
without granting a bypass role or broader table access. The corrected cleanup
then passed. A compatibility execution of the old `accept-runtime` idle phase
also failed without writes because its historic fixture no longer exists; that
stale configuration was replaced by the read-only runtime preflight above.

Both staging jobs now use the final immutable digest. The migration job is
parked at `inspect-prerequisites`; the runtime job is parked at
`inspect-runtime-prerequisites`. Neither idle phase creates fixtures or mutates
application rows. Supabase remains the production Community authority and no
production flag, database, identity, storage, financial, rent or banking
authority changed.

## Outer admin-shell read authority slice

The stacked `ola/gcp-admin-shell-authority` branch removes direct Supabase
imports from the outer `/admin` layout and shared `authorizeAdmin` /
`authorizeSuperAdmin` guards. Both now resolve a server-verified browser UID
and delegate profile authorization to one provider-neutral repository. The
layout obtains paused email-template keys through the same boundary only after
the exact actor has an `admin` or `super_admin` profile.

Supabase remains the default and rollback-period authority. Shadow mode always
returns the Supabase result and emits only operation, provider and match status.
Cloud SQL authority is allowed only for the exact staging project, instance,
database and runtime IAM user, with its explicit authority flag and
Identity Platform browser mode. Production Cloud SQL authority remains refused.

Cloud SQL exposes two fixed, actor-bound `SECURITY DEFINER` functions with an
empty search path. The profile function returns only the transaction actor and
only for an administrative role. The paused-template function repeats that
role check before reading global operational state. Public execution and direct
runtime access to `email_template_overrides` are revoked; catalog acceptance
also rejects unexpected execute grantees and runtime grant options. The
installer itself now accepts only the exact staging migration identity and
`accqui_platform` database, so staging-only behavior does not depend solely on
the runner.

The existing Community staging runner has three separate admin-shell phases:
atomic fixture creation plus installation/catalog acceptance, read-only
runtime admin/non-admin acceptance, and exact disabled-fixture retirement. It
uses a dedicated approval literal and separate migration/runtime IAM database
identities. No actor UUID, email, row data or provider diagnostic is emitted.

Local evidence:

- 78 unit files and 1,218 tests pass;
- 108 GCP SQL, migration, reconciliation and boundary contracts pass;
- application and E2E TypeScript pass;
- ESLint passes with 17 pre-existing warnings and no errors;
- the source-authority inventory reports 196 coupled files: 27 auth, 143
  database, 18 storage and 40 client/configuration;
- the immutable 23-path security diff scan reports zero findings.

Cloud Build `6dc45e78-16dc-4e06-b783-a83da24bd08b` built exact branch commit
`b1b0ec1` and published immutable digest
`sha256:d76ddf45179cefa6db5635c2c659548d8b07d81465362eea5caa8a523d9691e1`.
The accepted staging sequence is:

| Check | Evidence | Result |
| --- | --- | --- |
| Atomic install and catalog acceptance | `accqui-community-migrate-staging-4vz7t` | Both functions installed under the exact staging migration identity; two disabled collision-checked fixtures and one synthetic template key created |
| Runtime admin/non-admin acceptance | `accqui-community-accept-staging-vk6pz` | Admin profile/template reads and non-admin refusal passed under the runtime identity in a read-only rollback transaction |
| Exact fixture retirement | `accqui-community-migrate-staging-5zctn` | One template key, two profiles and two disabled identity projections removed with exact row counts |

Both jobs remain pinned to the accepted digest and are parked at
`inspect-prerequisites` / `inspect-runtime-prerequisites`. The retired
non-admin fixture environment variable is absent. The temporary Cloud Build
source-bucket `objectViewer` and repository-scoped Artifact Registry writer
grants were removed and their absence rechecked. Cloud Build emitted a
non-blocking advisory that its compute service account cannot write Cloud
Logging; no broader logging role was added for this one-off build.

Supabase remains the sole production authority, PR #75 remains unmerged, draft
PR #78 is stacked on it, and no production authentication, database, storage,
financial, rent or banking authority changed.

## Admin-applications list authority — staging accepted

The stacked `ola/gcp-admin-applications-authority` branch and draft PR #80 move
the `/admin/applications` search, status filtering, score/submission ordering,
pagination and visible scores behind the accepted admin-shell repository.
Supabase remains the default production source and now uses the request-scoped
server client so the existing `is_admin()` RLS policy is enforced on every
interactive read. The Cloud SQL path uses two parameterised, staging-owned
`SECURITY DEFINER` routines inside one verified-actor transaction. Both
routines independently require the current actor to be `admin` or
`super_admin`; mandatory sort and paging inputs reject null and out-of-range
values, and literal wildcard search is escaped at both provider boundaries.

Local and CI evidence:

- 78 unit files and 1,221 tests pass;
- 114 GCP SQL, migration and boundary contracts pass;
- application and E2E TypeScript pass;
- ESLint passes with 17 pre-existing warnings and no errors;
- the source-authority inventory reports 194 coupled files: 27 auth, 141
  database, 18 storage and 40 client/configuration;
- final Codex Security scan `afe468bc-6063-49b7-8f4e-01944f43aa95` reports zero
  findings after replacing a service-role source read with request-scoped RLS,
  constraining score reads to the selected applicant IDs and adding explicit
  database null refusal;
- GitHub Actions run `35541049411` passed lint, trust gate, TypeScript, unit
  tests, production build and Playwright.

Cloud Build `7615bb12-7fe8-432a-bb75-3dbdf04ec240` built exact final commit
`08bf292` and published immutable digest
`sha256:bc335c8167a503625fa16b34ee869d6c8b19af9a6a9c876ffbd6ad2ac945d51e`.
The accepted staging sequence is:

| Check | Evidence | Result |
| --- | --- | --- |
| Atomic install and catalog acceptance | `accqui-community-migrate-staging-blg7t` | Count/page routines installed under the exact migration identity; owner, empty search path, ACL and supporting-index checks passed; isolated disabled identities, profiles, applicants and score fixture created |
| Read-only runtime matrix | `accqui-community-accept-staging-wxpp6` | Literal `%_` search, accepted-status count, score order, submitted order, invalid/null paging refusal, non-admin refusal and rollback parity passed under runtime IAM |
| Exact fixture retirement | `accqui-community-migrate-staging-clht8` | One score, three applicants, two profiles and two disabled identity projections were removed with exact row-count checks |
| Parked migration inspection | `accqui-community-migrate-staging-q64sp` | Non-mutating prerequisite inspection passed on the accepted digest |
| Parked runtime inspection | `accqui-community-accept-staging-9jbsx` | Non-mutating runtime prerequisite inspection passed on the accepted digest |

Both jobs remain pinned to the accepted digest and are parked at
`inspect-prerequisites` / `inspect-runtime-prerequisites`. All non-admin and
fixture environment variables are absent. The temporary source-bucket
`objectViewer` and repository-scoped Artifact Registry writer grants were
removed and their absence rechecked. Production authority, database writes,
authentication, storage, financial, rent and banking capabilities did not
change.

## Admin-dashboard read authority — staging accepted

The stacked `ola/gcp-admin-dashboard-authority` branch extends the accepted
admin-shell repository to cover the `/admin` overview. Five non-draft pipeline
counts and the ten newest submitted applicants now share one provider-neutral
snapshot contract. Supabase remains the default source. The Cloud SQL adapter
uses the verified UID in one transaction-local authorisation context and calls
two staging-owned `SECURITY DEFINER` routines that independently require the
current profile role to be `admin` or `super_admin`.

Local evidence:

- 78 unit files and 1,219 tests pass;
- 111 GCP SQL, migration, reconciliation and boundary contracts pass;
- application and E2E TypeScript pass;
- ESLint passes with 17 pre-existing warnings and no errors;
- the source-authority inventory reports 195 coupled files: 27 auth, 142
  database, 18 storage and 40 client/configuration;
- the complete security diff scan reports zero findings.

Cloud Build `449361ff-701f-46a7-a8bb-203497304958` built exact commit `3a5b929`
and published immutable digest
`sha256:0cf34f74e89abca3a236c91695ddc7c21a8389ffea6a704f0994588017732a59`.
The accepted staging sequence is:

| Check | Evidence | Result |
| --- | --- | --- |
| Atomic install and catalog acceptance | `accqui-community-migrate-staging-f2zxp` | Both dashboard routines installed under the exact staging migration identity; two disabled identities plus one submitted and one draft applicant fixture created |
| Runtime admin/non-admin acceptance | `accqui-community-accept-staging-pp5ww` | Admin aggregates and latest submitted row passed; draft exclusion, non-admin refusal and rollback parity passed under runtime IAM |
| Exact fixture retirement | `accqui-community-migrate-staging-82w2c` | Both applicants, profiles and disabled identity projections were removed with exact tuple and row-count checks |
| Parked migration inspection | `accqui-community-migrate-staging-ngjxq` | Non-mutating prerequisite inspection passed on the accepted digest |
| Parked runtime inspection | `accqui-community-accept-staging-fvp9v` | Non-mutating least-privilege runtime inspection passed on the accepted digest |

Both jobs are pinned to the accepted digest and parked at
`inspect-prerequisites` / `inspect-runtime-prerequisites`. The retired
non-admin fixture variable is absent. Temporary source-bucket object-viewer and
repository-scoped Artifact Registry writer grants were removed and their
absence rechecked. Draft PR #79 is stacked on #78. Supabase remains the sole
production authority; no production authentication, database, storage,
financial, rent or banking authority changed.

## Staging platform foundation and Community acceptance

The previously empty `accqui_platform` database on the private PostgreSQL 17
instance `accqui-platform-staging` now contains the accepted 17 September
platform snapshot. A pre-import backup completed as operation
`5d34a9f0-0af4-4caf-8742-4a480000002d`; the sealed SQL package import completed
as operation `438cc0e8-c22f-4882-92d3-c87e0000002d`. The accepted package
reconciles 62 tables, 13,692 rows and 302 password-free identity projection
rows. This database is a staging acceptance target only and has not become a
production authority.

The one-time ownership bootstrap completed as operation
`eec3a8a6-d4f1-44b8-84c0-12380000002d`. Application schemas and objects are
owned by the non-login `accqui-platform-schema-owner-stg` role; the migration
identity has inherit-only owner capability, and the runtime identity has no
owner membership, database CREATE/TEMPORARY capability or implicit object
authority. The staging Cloud SQL service agent retains its original
`roles/storage.objectCreator` bucket role and no temporary object-viewer grant.

The final on-demand migration and acceptance jobs are pinned to immutable image
digest
`sha256:eba51c89407399c4f51410cf754576912349b51b9f00ca12874b80f208d3f9d9`.
They use separate migration and runtime service accounts, private VPC egress,
one task, no retry and exact staging target assertions. Results:

| Check | Evidence | Result |
| --- | --- | --- |
| Atomic foundation install | `accqui-community-migrate-staging-9zln8` | All eight install/catalog steps passed; fixture created |
| Actor-bound write-policy repair | `accqui-community-migrate-staging-lvhqm` | Exact post/comment INSERT policies passed catalog acceptance |
| Runtime acceptance | `accqui-community-accept-staging-x2qvh` | Read and write acceptance passed; rollback counts exact |
| Fixture retirement | `accqui-community-migrate-staging-j7ps2` | Exact synthetic identity removed; no dependent rows |
| Final read-only inspection | `accqui-community-migrate-staging-5lxvx` | Registry, identity helper, profiles and all Community relations present |

The runtime can write only through the two actor-bound definer functions. It
still has no direct table-write privilege. Forced RLS permits the function
owner to insert only rows whose author matches the verified transaction-local
UID; post kind and pin state are constrained at the policy boundary. UUIDs are
generated before insertion so write functions do not require a broader SELECT
policy merely to use `RETURNING`. Functional acceptance created a discussion
and comment inside a transaction, proved same-actor visibility, rolled the
transaction back and confirmed aggregate counts were unchanged.

Failed staging attempts exposed PostgreSQL 17 and IAM-role edge cases before
acceptance. Every install attempt used one outer transaction and therefore
left no partial foundation state. The fixes preserve the intended boundary:
guarded creation for already-bootstrapped schemas, exact catalog OID lookup for
IAM role names, step-coded PII-free diagnostics, packaged SQL paths and
unambiguous rollback verification. No production environment variable,
database authority, authentication authority, storage authority, rent feature,
banking feature or financial writer changed.

## Baseline validation

- ESLint: pass with pre-existing warnings only.
- Banned-language gate: pass.
- Application TypeScript: pass.
- E2E TypeScript: pass.
- Unit suite: 77 files and 1,207 tests pass.
- First-slice repository test: 13 tests pass.
- Community repository tests: 18 tests pass.
- Community SQL and staging runner contract tests: 32 tests pass.
- Live staging SQL acceptance: atomic install, catalog isolation, runtime reads,
  actor-bound writes, rollback parity, fixture cleanup and final inspection all
  pass under separate migration/runtime identities.
- Security review: the admin-invite profile-email binding finding is fixed and
  independently re-verified; the Community dual-writer finding is mitigated by
  the production freeze interlock and retains an explicit operational cutover
  check because application code cannot itself prove Supabase is read-only.
- Local production build: the clean run stalled without additional compiler
  output in Turbopack and was stopped after a bounded wait. Local Playwright
  could not start its Next development server because the host repeatedly hit
  `EMFILE` (file-descriptor exhaustion) before any browser assertion ran.
  Branch CI remains the authoritative clean-environment build and Playwright
  gate; these are environment failures, not passing test claims.

## Current checkpoints

1. Founder enters the existing password only in the masked acceptance harness.
2. An operator provides temporary source database access through a secure local
   channel for the clean transformed export.
3. The user approves the exact maintenance-window start.
4. The user separately approves switching the single production authority.
5. Supabase deletion remains a final, exact, destructive approval after the
   rollback window.

## Relevant Supabase changes checked

- The Management API `logs.all` endpoint is removed on 23 September 2026; no
  repository call site currently uses it.
- Data API auto-exposure is being tightened. The exit plan does not depend on
  newly created target tables being exposed through PostgREST.
- Explicit extension version pinning is deprecated. The transformed Cloud SQL
  baseline must continue to reject or normalise provider-specific extension
  statements rather than relying on Supabase extension versions.
