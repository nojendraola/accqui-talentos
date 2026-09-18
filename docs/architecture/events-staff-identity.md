# Individual staff authentication and authorization

Until now, Accqui event administration was reached with a shared development
token: a credential, not a person. Every change landed in the audit trail as
`dev:local-operator`, and anybody holding the token held everything.

This increment makes staff **individuals**: each one verified at the existing
authentication boundary, each one requiring an explicit Events grant, each one
named in the audit trail. It builds no permissions platform and redesigns no
screen.

## Two questions, asked in order

This is the division migration 010 already established for per-event scanner
staff, kept deliberately:

| | Question | Answered by | Where |
| --- | --- | --- | --- |
| **Who** | which person is this | the existing authentication boundary | `createRewardsStaffAuthorizer` |
| **What** | may they administer | the database, on every request | `AdministrationGrants.requireAdministration` |

**Who.** The staff member signs in exactly as a customer does. The website
forwards *their own* session to the Events service, which asks Rewards to
resolve it — `POST /v1/service/events/members/resolve` — and gets back
`accqui:<member id>`. There is one authentication boundary in this system and
this reuses it. A second verifier inside Events would be a second thing to keep
correct through an identity-provider migration, and the first time the two
disagreed, one of them would be wrong about who published an event.

Rewards returns a member reference and nothing else. It has no notion of Events
permissions and must not acquire one, or the points ledger becomes the authority
on who may set a price floor.

**What.** `ticketing.administration_grants` (migration 013) is read on every
privileged request. Being able to sign in is not permission to administer
anything. The check is live and uncached — a cached decision would leave a
revoked administrator with their powers until it expired, which is exactly the
moment the revocation was for.

## The grant model, in full

```sql
create table ticketing.administration_grants (
  id          uuid primary key default gen_random_uuid(),
  member_ref  text not null,   -- accqui:<uuid>, pinned by CHECK
  role        text not null,   -- EVENTS_ADMIN, and only that
  granted_by  text not null,
  granted_at  timestamptz not null default now(),
  revoked_by  text,
  revoked_at  timestamptz
);
```

- **One role.** A read-only support role is the obvious second one and is
  deliberately absent.
- **Programme-wide.** "Create an event" is not scoped to an event, so there is no
  `event_id` column — and a test asserts there never is one.
- **The member reference format is pinned by a CHECK**, unlike
  `event_staff_grants.staff_ref` which is free text. A development reference such
  as `dev:local-operator` *cannot* be written into a real grant row.
- **Revocation is a timestamp, never a delete** — the rule 010 set. Who held
  what, and when it was taken away, is exactly the question asked afterwards.
- **A partial unique index** over active rows: one live grant per person per
  role, and the same person can be granted again after a revocation.

### The serving role cannot write it

Migration 013 grants `ticketing_api` **SELECT and nothing else**. 010 gives the
API insert and a narrow update on `event_staff_grants`, because an administrator
grants door roles through the API — but this is the table that makes somebody an
administrator in the first place. A compromised API cannot write itself a grant,
and cannot revoke one to lock somebody out either. Proved by a test that runs as
the restricted role and expects `permission denied` on insert, update and delete.

## Separation from scanner grants

| | Table | Scope | Roles |
| --- | --- | --- | --- |
| Administration | `administration_grants` (013) | programme-wide, `accqui` | `EVENTS_ADMIN` |
| Event staff | `event_staff_grants` (010, PR #50) | per-event | `EVENT_MANAGER`, `SCANNER_OPERATOR` |

The two vocabularies are **disjoint at the database**: neither CHECK constraint
accepts the other's values, so a door role cannot be written into the
administration table and `EVENTS_ADMIN` cannot be written into a per-event grant.
The separation does not depend on any code path staying careful, and a test
asserts the administration check's code names only its own table.

A second table rather than a nullable `event_id` on the first also keeps this
migration independent of #50, which is a **parallel branch, not an ancestor** —
a dependency on its schema would reverse the merge order.

**What this branch cannot test:** the full cross-event case, because
`event_staff_grants` does not exist here. That a `SCANNER_OPERATOR` on event A
cannot administer event B, and cannot administer at all, is enforced
structurally by the disjoint vocabularies and by the administration check reading
only its own table; the end-to-end version belongs to whichever of #50 and this
branch merges second.

## Granting the first administrator

`services/events-ticketing/scripts/grant-administration.mjs`, run by the owner
against the database:

```
DATABASE_URL=... node scripts/grant-administration.mjs \
  --member accqui:<uuid> --granted-by "ola@accqui.com"
DATABASE_URL=... node scripts/grant-administration.mjs --list
DATABASE_URL=... node scripts/grant-administration.mjs \
  --member accqui:<uuid> --revoke --granted-by "ola@accqui.com"
```

Somebody has to be the first administrator, and at that moment there is no
administrator to authorise it. The three usual answers are an environment
variable naming a member (a standing backdoor that survives every deploy), a
seeded row in a migration (a grant nobody decided to make, in every
environment), or an act by whoever already holds database access. The third is
the honest one: database access is already the highest authority in the system,
so bootstrapping there adds no power that did not exist, and it leaves a trail —
the script writes `administration.grant` / `administration.revoke` into the same
audit table as everything else.

It stays the only route afterwards, because of the SELECT-only grant above. The
screen at `/staff/event-administration/access` **lists** who holds access and
says plainly that granting is not available there and cannot be.

It will not look anybody up by email. Events does not own the member registry and
must not learn to resolve people; Rewards does that, from a session. The member
reference is supplied, and the durable form is required.

## Failures stay distinct

| Situation | Answer |
| --- | --- |
| No credential, or a malformed one | 401 |
| Session expired | 401, with "your sign-in has expired" |
| Session valid, no membership | 403 — cannot hold a grant |
| Signed in, no active grant | 403 — "you do not have access" |
| Identity authority unreachable | **503**, retryable — never a refusal |

The last one matters most. Telling an administrator "you do not have access"
during somebody else's outage sends them to look for the wrong problem, and at
scale signs everybody out at once.

The website mirrors this in three different screens rather than one: **not
configured** is a 404 and the pages do not exist; **not signed in** is a redirect
to sign in, because somebody who has not signed in has not been refused
anything; **signed in without a grant** says so plainly, because hiding it behind
a 404 would leave an administrator whose grant was revoked guessing.

## Development access stays isolated

`EVENTS_STAFF_ADMIN` names the mode **exactly** — `session` or `development`,
with no trimming, no case folding, and no default that switches anything on. A
typo switches administration off rather than picking something. There is no
fallback between the two: a machine set to `session` whose user is not signed in
gets a sign-in prompt, never a shared token.

The development principal is exempt from the grant check because it is not a
person — it has no member reference a grant could be keyed on. Its isolation
comes from the three conditions on `createDevelopmentAuthorizer`, which cannot be
satisfied in production, where the authorizer cannot be constructed at all.

## Not automatically authorized

No Supabase session claim, `profiles.role`, partner claim or
`rewards_partner_access` row is consulted anywhere in this path. A TalentOS
`super_admin`, a partner and an ordinary customer all arrive identically and are
all refused unless they hold an Events grant. Verified in a browser: a real
second person signed in successfully and was told plainly he had no access, on
every page of the subtree.

## What changed for the production authorizer

`createProductionAuthorizer()` used to refuse **every** request and name two
missing dependencies. One of them — the identity bridge — now exists and is
consumed, so the refusal is no longer unconditional: a service configured with a
Rewards adapter that can resolve a session gets the real authorizer instead.

That is a deliberate removal of a blanket refusal, and the fail-closed weight
moves onto the things that remain: no grant means refused; the grants table is
empty until somebody with database access acts; and the development authorizers
still cannot be constructed in production. A service started *without* a Rewards
adapter still gets the refusing authorizer.

## Evidence

Local, against real PostgreSQL 16, an isolated database, and the **real local
Rewards service**, with two separate TEST ACCOUNTS in a local identity stub.
"Alice" and "Bob" below are fixtures in that stub — not people, not hosted
accounts, and not evidence that hosted authentication works.

- `staff-identity.integration` **35/35**: the seam's six distinct failures;
  a verified principal that carries no token; an authorized staff member admitted
  and recorded individually; an ordinary customer refused on **every** privileged
  route and recorded by name; a missing grant; a revocation taking effect on the
  very next request through the same app instance; the revoked row surviving and
  the person being grantable again; a duplicate active grant refused; expired,
  missing and malformed sessions; a 503 that is not a refusal; the scanner roles
  refused by the administration CHECK and vice versa; a development reference
  refused in a real grant; no `event_id` column; the check's code naming only its
  own table; the serving role refused insert, update and delete; and a revocation
  that does not say who did it refused.
- Whole Events service suite **352/352** as the restricted roles (317 before).
- Website unit **1,119/1,119**; lint **0 errors** (20 warnings, identical to the
  base branch); both type-checks; production build with the CI environment values.
- Browser, two TEST ACCOUNTS in a local identity stub — fixtures, not people, and
  not hosted authentication — **6/6**
  (`events-staff-identity.spec.ts`): signed out → sent to sign in; an ordinary
  customer signed in → refused plainly on every page; a granted staff member →
  admitted, banner naming them, access page showing their own grant; no grant
  button anywhere; the two authorities described as separate.
- The previous increment's administration suite **7/7**, unchanged, on the
  development path.
- Driven by hand end to end: both people refused before any grant existed; the
  script refusing `dev:local-operator` and a bare UUID; the first account granted
  and admitted while the second stayed refused; the granted account creating and
  publishing an event with every row attributed to its own member reference; the
  ungranted account's attempt to close sales
  refused and recorded against him; revocation taking effect immediately;
  re-granting; and an unreachable identity authority answering 503.

## Simulated, and not to be reported otherwise

**The identity provider.** A local stub signs real-shaped ES256 tokens and
answers the few Supabase Auth endpoints the SSR client and the Rewards verifier
use. The token claims, the verification rules, the member resolution, the grant
check and the audit rows are real. **Nothing has contacted hosted Supabase,
Identity Platform or any GCP service**, and no hosted configuration was touched.
A hosted token has never been verified anywhere.

**Migration continuity is still unproved.** A grant keyed on `accqui:<member id>`
survives an identity-provider change exactly as an order does — which is to say,
only once a token from the new provider resolves to the same member. That
cross-provider link (ID-01) is still missing, so a staff grant is exactly as
migration-safe as an order, and no more.

**A staff member must already be an Accqui member.** Resolution is a lookup and
answers `account_setup_required` otherwise, which is refused here rather than
read as "not an administrator". Granting access to somebody who has never signed
up fails until they do.

## Still missing

1. The cross-provider member link (ID-01), as above.
2. Hosted verification: a real Supabase or Identity Platform token, and a real
   Google OIDC service token, in staging.
3. A read-only support role, and granting through a screen rather than the
   script. Both deliberately out of scope.
4. The end-to-end cross-event scanner separation test, which needs #50 and this
   branch in one tree.
