# Partner invitations: implementation contract

13 September 2026. Status: proposed next-write contract, NOT an enabled workflow.
Owner: Ola/Codex, `ola/partner-onboarding-status`, stacked on `ola/partner-locations`.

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
schema rollback is needed. Sending/accepting invitations is STILL unimplemented.

## Next write boundary (requires implementation and review)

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
