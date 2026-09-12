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
slice is not deployed. Graphify AST update completed; it reported pre-existing
partial extraction warnings in two unrelated admin reviews files.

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
