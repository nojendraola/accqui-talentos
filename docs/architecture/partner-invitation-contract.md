# Partner invitations: implementation contract

13 September 2026. Status: acceptance and administrator provisioning code
complete; Supabase staging schema applied; NOT an enabled workflow. Owner: Ola/Codex,
`ola/partner-invitation-admin`, stacked on `ola/partner-invitation-acceptance`.

## Implemented in this slice

The existing own-assignment screen now explains invited, active, suspended and
revoked states, provides next steps and links active assignments to the existing
independently authorised locations reader. No new query, token, mutation, email,
schema, business verification or automatic membership provisioning is introduced.
An active web assignment is never labelled an approved business or a completed
onboarding. Existing hosted read capability is unchanged.

Verification: 915 pure-domain tests and 44 mocked Rewards boundary tests passed
(16 new cases), plus application typecheck, targeted ESLint and diff checks.
The rendered-component tests cover redirect, unavailable, empty, each assignment
state and truncation. These are not browser acceptance or live RLS tests. This
slice subsequently passed hosted acceptance below. Graphify AST update completed; it reported pre-existing
partial extraction warnings in two unrelated admin reviews files.

## Hosted acceptance and deployment — 13 September 2026

PR #28, runtime source `d324f8d`, is deployed to
`https://rewards-supabase-staging--accqui.netlify.app` as
`6aa5e05eb05d0260d4962bf5`. Full Next.js build, typecheck and Netlify adapter
packaging passed. Candidate `6aa5df7a7b7306bf072ec7c1` passed before staging.

Browser acceptance passed on both URLs using two independent synthetic accounts:
signed-out redirect, empty account, invited/active/suspended/revoked guidance,
own-tenant references only, no acceptance controls, active web-only assignment
denied by the authoritative API, 390px mobile and 1440px desktop layouts without
horizontal overflow. Mobile and desktop screenshots were visually inspected.
Local evidence: `outputs/staging-onboarding-mobile.png` and
`outputs/staging-onboarding-desktop.png` in the parent workspace.

All temporary assignments, sessions and Auth accounts were cleaned up after each
run, including failed diagnostics. No Cloud SQL fixtures or real memberships were
created. API remains `00016-w9p`; no API flag or production change was made.

Deployment lessons (do not repeat blindly):

- Initial candidate `6aa5debf88403e242697cb76` compiled inherited non-staging public
  Auth values despite shell environment overrides. It was never promoted. Apply
  the verified staging values inside the build subprocess, not only around the
  Netlify command; also supply deploy-specific function values. Verify compiled
  project URL and real browser sign-in before promotion. A temporary local build
  wrapper was used; the repository's normal netlify.toml was restored afterwards.
- Preserve accepted_at when moving synthetic active assignments to suspended or
  revoked: the acceptance-coherence constraint requires it. The failed fixture
  was corrected, not the constraint.
- Bare `netlify deploy --no-build` selected the raw .next file set instead of the
  adapter's publish set. Upload `6aa5e01ccfe13798a0f65267` was interrupted before
  readiness and explicitly cancelled (state error). Use the verified full adapter
  build for this workflow. Do not pass --context with --no-build; CLI rejects it.

Rollback: redeploy preceding source `75b31f0` using the same verified staging
build/runtime configuration (previous deployment `6aa5dadfdace999930262384`). No
schema rollback is needed. Sending/accepting invitations was still unimplemented
at that deployment.

## Acceptance implementation — code complete, staging schema applied

Branch `ola/partner-invitation-acceptance` adds the default-off web acceptance
path, stacked on the deployed onboarding-status branch. Migration
`20260912235408_rewards_partner_invitation_acceptance.sql` is applied and
registered on Accqui Product Staging. It is not applied to production.

The migration creates a service-role-only invitation record bound by a composite
foreign key to one exact assignment ID, user UUID, partner UUID and role. It
stores a peppered hash, never the token, and adds a two-minute claim lease so
concurrent or crashed requests can safely retry. Service-role-only transaction
functions claim, fail or complete one exact operation. Completion changes the
assignment from invited to active and inserts the acceptance audit in the same
transaction. Failure leaves the assignment invited and records only a bounded
error code. Browser roles have no table policy and no RPC execution grant.

The signed-in server action has a separate
`REWARDS_PARTNER_INVITATIONS_ENABLED` gate, which is false unless set to the exact
string `true`. It revalidates the user and exact session, requires confirmed
email, rate-limits by subject, claims by hash, calls API draft PR #3 with the
session bearer token, completes Supabase only after the API acknowledges the
same invitation/business/role tuple, then reads both active authorities back
before showing success. It does not touch points, rewards, payments or settlement.

Invitation links use `/partners/invitations/accept#<token>`. The fragment is
captured into session storage and immediately removed from browser history; it is
not sent in the page request, referrer or sign-in redirect. Opening the page never
accepts. The explicit same-origin form POST is the only activation action.

Runtime controls remain independent: the web requires
`REWARDS_PARTNER_INVITATIONS_ENABLED=true`, the API requires
`SUPABASE_PARTNER_INVITATIONS_ENABLED=true`, and the web hashes credentials with
the server-only `REWARDS_PARTNER_INVITE_PEPPER` secret (minimum 32 characters).
Rotating that pepper intentionally invalidates every still-pending link, so issue
fresh invitations after a rotation. Never expose this secret as a `NEXT_PUBLIC_`
variable.

Local evidence: 18 invitation boundary/action tests pass, including default-off,
malformed token, unconfirmed session, rate limit, downstream failure, exact
acknowledgement and two-authority read-back cases. Application type-check and
targeted ESLint pass. The complete local suites also pass: 62 Rewards-boundary
tests and 915 unit tests. Both the repository's normal Turbopack production build
and an independent webpack production build pass with documented non-secret CI
placeholders; the new acceptance page is emitted as a dynamic route. An initial
build regenerated stale duplicate Next type artefacts and was stopped before these
clean passes, so it is not counted as evidence.

The migration also applied cleanly to a disposable PostgreSQL 16 container with
a minimal Supabase-compatible prelude. Executable SQL assertions passed for the
first claim, competing claim returning busy, atomic assignment/invitation
completion, exactly one acceptance audit, active replay and wrong-subject denial.
The disposable container was removed after verification. This proves SQL syntax
and transaction behaviour locally; it is not a hosted Supabase/RLS acceptance.

### Administrator provisioning and revocation — code complete, staging schema applied

Branch `ola/partner-invitation-admin` adds the authorised V1 control plane. Only
a currently signed-in and live `super_admin` may bind a confirmed Supabase user
UUID to an active partner as `readonly`. Email and display name are delivery
metadata; neither can create identity authority. The operator action creates or
rotates a hash-only invitation in Supabase, pre-binds the exact
`supabase:<uuid>` staff row in Cloud SQL, reads both records back, and only then
returns the one-time fragment link. A retry rotates the token hash instead of
persisting recoverable plaintext.

Creation is independently default-off on both sides with
`REWARDS_PARTNER_PROVISIONING_ENABLED` and
`SUPABASE_PARTNER_PROVISIONING_ENABLED`. Revocation deliberately remains
available when creation is disabled: the API revokes the broad membership first,
then the web action atomically revokes the Supabase assignment and invitation.
If the second store fails, the UI reports reconciliation required and never
claims success. Every operation is idempotent and append-only audited without a
token, hash or bearer credential.

Migration `20260913154605_rewards_partner_invitation_admin.sql` also closes a
pre-existing privilege-escalation path: every authenticated profile-role change
is rejected, including an administrator changing their own role. Only trusted
server-side service-role administration may change roles. Its provisioning and
revocation functions use an empty search path, fully qualified objects and
service-role-only execution grants. It is applied and registered on Accqui
Product Staging and is not applied to production.

The staging preflight found that `Accqui Product Staging` has the self-profile
UPDATE policy but does not have migration 0023's protection trigger. The admin
migration therefore creates the trigger explicitly instead of assuming an older
unregistered migration ran. After the security review, both invitation migrations
were applied individually to the exact staging project and only their two versions
were repaired into migration history; the legacy history mismatch was untouched.
Live catalog checks confirmed invitation-table RLS, no browser table read, no
browser RPC execution and service-role-only administration. A rolled-back
authenticated request simulation confirmed that self-promotion to `super_admin`
is rejected.

Local evidence: 13 new action/boundary tests, all 75 Rewards-boundary tests, all
915 unit tests, typecheck, targeted ESLint and a deterministic webpack production
build pass. Codex Security diff scan
`a0efb18d-d90f-4b6e-aaab-8b64672d9a07` reviewed all seven changed runtime
surfaces and completed with zero reportable findings. The migration passed
executable provision, token-rotation,
self-escalation rejection, pre-acceptance revocation, replay and audit assertions
in disposable PostgreSQL 16. Supabase CLI type generation against the applied
disposable schema matched the checked-in RPC signatures and relationship
cardinality. The container was removed. The later staging schema application
created no account, membership, invitation, role or financial row. Cloud SQL
migration 014 was then applied by one-shot staging execution
`accqui-rewards-migrate-staging-gb4nt`, with all 106 grant checks passing. API
revision `accqui-rewards-api-staging-00017-gzm` now serves reviewed image digest
`sha256:1c48087a03160c3ff6acb0298eaae366f5cf30d6681fc5e6f5356c02d6839f40`
at 100% traffic. Health checks return 200 and both disabled invitation endpoints
return their expected 503 responses.

Remaining rollout order is mandatory: run the real two-user/two-business matrix;
enable provisioning for a controlled operator test; enable acceptance only after
successful dual-store read-back; rehearse disabling creation while confirming
revocation still works. Merge the stacked pull requests in dependency order after
their gates pass. No invitation has been issued.

## Default-off web staging deployment — 15 September 2026

Netlify deploy `6aa88bd934e74ca896295b51` serves this branch at
`https://rewards-supabase-staging--accqui.netlify.app`. The exact Product
Staging Supabase URL and publishable key, staging Rewards API origin, site origin
and server-only service key/invitation pepper were supplied independently to the
build and function runtime. Both invitation switches were fixed to `false`.

The first build attempt failed before upload because local Netlify CLI did not
inject branch-context values into the Next.js subprocess. The staging wrapper
then supplied the values explicitly. Live checks against both the immutable
permalink and alias found the staging project reference in HTML and downloaded
client bundles and no production project reference. Signed-out app and partner
portal routes redirect to the same-origin sign-in page. The final deploy is ready;
production remains on its separate `main` deployment.

The root layout's Supabase preconnect hint was changed from a hardcoded production
origin to `NEXT_PUBLIC_SUPABASE_URL` after verification exposed the mismatch.
Node 22 is now pinned for future hosted builds; this manual deploy's functions run
on Netlify's supported Node 24 fallback. Typecheck and all 31 focused invitation
boundary tests pass.

## Hosted dual-store acceptance — 15 September 2026

The controlled Product Staging matrix passed against the real Supabase Auth/RPC,
Cloud Run API and Cloud SQL boundaries. Revision `00018-2gs` enabled provisioning
only; revision `00019-5rb` temporarily enabled provisioning and acceptance; final
revision `00020-xtn` returned both switches to `false` and serves the same reviewed
image digest. Netlify invitation features remained disabled throughout.

Nine dedicated Auth identities exercised exact two-user/two-business activation,
wrong user/token/role/business denial, duplicate submit, active replay, operator
role removal, expired and revoked credentials, suspended-business denial and
recovery, partial-write reconciliation, cross-business isolation, post-activation
Supabase access loss, concurrent accept/revoke, direct browser RLS/RPC denial and
feature rollback. Both disabled API gates again return their expected 503 codes.

Cleanup removed all nine Auth users and all Supabase invitation/profile residue.
The two labelled Cloud SQL test businesses are closed/hidden, with no active
locations or non-revoked staff, and the temporary Cloud Run fixture job was
deleted. The points ledger was `0` before and after. Twenty-one audit events remain
as intended; a credential-term check found zero unsafe payloads. Production,
financial operations, open banking and automated rent detection were untouched.

## Implemented write-boundary requirements

Keep business onboarding separate from staff acceptance. Accqui operations reviews
the business and representative first. A staff invitation must reference that exact
business and approved role. Supabase authentication invitations are not Rewards
business invitations. A verified email alone must never link Firebase and Supabase
identities or activate a legacy staff row.

V1 should initially provision readonly access through an authorised operator;
owner/manager self-service and financial privileges are separate releases. This is
a proposed rollout scope, not a change to existing role permissions.

Before exposing an accept action, implement all of the following together:

- A dedicated invitation record bound to an exact verified Supabase subject,
  partner UUID, role and authorising operator; an email address is delivery data,
  not the authority. New users sign up before the operator binds the identity.
- A cryptographically random single-use token, hash-only storage, explicit expiry,
  revocation, audit events and rate limits. Do not put raw tokens in analytics,
  referrers, logs or query-string navigation. Opening a link must not accept it.
- A verified signed-in subject plus token on an explicit same-origin POST; reject
  wrong identity, tenant or role, expired/revoked invitations and replay conflicts.
- A durable idempotent activation operation for the exact subject/partner/role.
  Cloud SQL membership and Supabase assignment cannot commit atomically together.
  Persist progress and reconcile only that operation's approved state. Report
  pending until both writes and read-back checks pass; never report success after
  the first write. Re-check revocation before every retry; never resurrect access.
- Independent runtime checks remain authoritative. Failure in either membership
  system denies access, even if an activation record previously said complete.
- Revocation blocks access immediately through an authoritative checked membership;
  failures updating the other store require visible reconciliation, not silent success.
- A default-off invitation-write gate separate from partner reads, and a rollback
  procedure that stops new activations without restoring revoked memberships.

Do not reuse property/household invitations: their temporal occupancy authority,
data model and lifecycle are different. Do not extend the existing Firebase-only
operations middleware to trust Supabase claims as a side effect.

## Acceptance required before enabling writes

Real staging tests: two users/two businesses; wrong user/token/role; expired and
revoked tokens; double submit; partial-write failure; retry after revocation;
concurrent accept/revoke; operator role removal; suspended business; read-back
failure; feature rollback; cleanup. Verify audit records without logging tokens.
Mocks cannot prove RLS, transaction isolation or cross-system reconciliation.

## Sources checked

Existing repositories: web `partner-access.ts`, `partner-locations.ts` and API
operations staff invite command (creates invited staff, not a Supabase acceptance).
[Supabase getUser](https://supabase.com/docs/reference/javascript/auth-getuser)
documents server-verified identity. The Supabase changelog was checked; no relevant
breaking change to the reused read path was found. No new SDK or API is required.
