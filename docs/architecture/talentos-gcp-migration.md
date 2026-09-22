# TalentOS → GCP: inventory and phased migration

Status: **inventory and proposal.** Nothing here is authorized, scheduled or begun. No
production data or user has been moved. Existing TalentOS domains keep working throughout.

Owner decision (14 September 2026): GCP is the destination for TalentOS databases and
authentication. This document says what is actually on Supabase today, what is already on
GCP, and how to get from one to the other without breaking people who are signed in.

## The one thing to understand first

**A database migration and an authentication migration are different projects.** Copying
rows to Cloud SQL does not move a single user account. Importing user records does not
move a single active session. They have different risks, different rollbacks and different
failure modes, and doing them in one step is how people get logged out of a product that
is otherwise working.

This document keeps them apart deliberately, and Events is built so it needs **neither**
to be finished first: Events data goes straight to Cloud SQL as new data, and Events
authentication consumes the identity bridge that ID-01 has already built.

## What is on Supabase today

### Database — 59 tables, 41 migrations *in this repository*

The inventory below is what the REPOSITORY contains. It is not confirmed to be what any
live database contains — see "Supabase projects" further down, where a connected-account
check found the staging database carrying whole feature families this repository has no
migration for.

| Domain | Tables (representative) | Notes |
| --- | --- | --- |
| Identity and profile | `profiles`, `admin_invites`, `resume_tokens`, `email_otp_codes` | Joined to `auth.users` |
| Hiring / TalentOS | `applicants`, `candidate_*`, `interviews`, `interview_scorecards`, `contributors`, `ambassadors` | Largest domain |
| Move-In property | `properties`, `property_*` (media, findings, AI runs, inspections, occupancies), `capture_*` | Migrations 0027–0037, heavy RLS |
| Legacy Move-In V1 | `move_in_records`, `move_in_rooms`, `move_in_photos` | **Frozen.** AGENTS.md forbids migration or mutation |
| Community / content | `community_*`, `story_submissions`, `reviews`, `review_*`, `heard_editions` | |
| Waitlist / marketing | `waitlist`, `email_outbox`, `email_sends`, `email_suppressions`, `notifications` | |
| Rewards bridge | `rewards_partner_access` (migration 0040) | **Written, not applied** |

`docs/DB_BASELINE.md` states migrations through **0039 are applied to production** and that
**0040 is written and unapplied**. I could not confirm either: no database I can see holds
this repository's schema with production data, and the staging project already has
`rewards_partner_access` (0040's table). Treat both as documented claims, not facts.

The baseline's own warning is the operative one: production was built through two migration
channels that did not see each other, so any migration plan starts with a fresh
introspection, never with this repository's file list.

### Storage

Supabase Storage. One private evidence bucket reached only through
`src/lib/property/evidence-storage.ts`, with signed URLs minted server-side
(`createSignedUrl`). Property evidence is the most sensitive data in the system — photos
and video inside people's homes.

### Authentication and sessions — the part that needs the most care

- Server-side password sign-in and sign-up (`src/app/auth/actions.ts`)
- Google OAuth via Supabase PKCE, exchanged server-side (`src/app/auth/callback/verify/route.ts`)
- Email verification, password reset, retained magic-link action
- Cookie-based SSR sessions (`src/lib/supabase/server.ts`), refreshed on every request by
  `src/proxy.ts` calling `getUser()`
- Native `/v1` API: bearer verification via `src/lib/auth/actor.ts`, **deliberately with no
  cookie fallback**
- ~49 source files touch Supabase auth

**Password hash export from a hosted Supabase project has not been verified.** Do not plan
on a bulk hash import until someone has proven it works on a throwaway project.

## What is already on GCP

| Thing | Where | Deployed? |
| --- | --- | --- |
| Rewards API (Cloud Run, Express) | `accqui-mobile` `backend/` | **Documented**: staging revision `accqui-rewards-api-staging-00017-gzm` per `docs/cto/SUPABASE_REWARDS_IDENTITY.md`. I have no GCP access; not verified. Production status unknown |
| Rewards ledger (Cloud SQL) | `accqui-mobile` | **Documented** — authoritative for points, 14 migrations claimed applied to staging |
| Identity Platform / Firebase auth | `accqui-mobile` | **Verified in code** as the only verifier on `main`; deployment state documented only |
| Cloud Tasks, Cloud Scheduler, Secret Manager | `accqui-mobile` | **Documented** — code and deploy scripts reference them |
| Gemini / Vertex AI provider | `accqui-talentos` `src/lib/property/ai/providers/gemini.ts` | Implemented; **feature OFF** |
| Cloud Run workers (media processing, AI dispatch) | `accqui-talentos` `services/` | Implemented and verified; **processing OFF**, no Netlify→Cloud Run production identity |
| Supabase→Rewards identity bridge | `accqui-mobile` `ola/supabase-rewards-identity` `b9db817` (PR #1) | **Implemented, unmerged, not deployed** |

Frontend hosting is **Netlify**, and the owner's decision does not change that: TalentOS
keeps the frontend, with browser → TalentOS → Cloud Run boundaries.

## Position summary — verified vs documented

**Read the middle column before the others.** "Verified" means I checked it myself
through a read-only connector or by reading the code. "Documented" means a checked-in
document says so and I did not confirm it. They are not the same kind of fact, and the
plan below only rests on the verified ones.

| Capability | State | How I know | Remains |
| --- | --- | --- | --- |
| Rewards ledger authoritative for points | Cloud SQL (GCP) | **Documented** — `accqui-mobile` code + `docs/cto/` | unchanged |
| Rewards API on Cloud Run, staging revision `…-00017-gzm` | claimed deployed | **Documented only.** `docs/cto/SUPABASE_REWARDS_IDENTITY.md`. I have no GCP access and did not confirm any revision is serving | confirm |
| Rewards API in production | unknown | **Not established either way.** No document I read claims it and I could not check | confirm |
| Rewards API accepts Identity Platform tokens only on `main` | true | **Verified** — read `backend/src/runtime/composition.ts` at `881c00b` | — |
| Dual-provider (Supabase + Firebase) identity verifier | exists, unmerged | **Verified** — read `backend/src/runtime/auth.ts` at `b9db817` (PR #1) | merge, deploy |
| Order-scoped Rewards points API | does not exist | **Verified** — full path list of `backend/contracts/openapi.yaml` at `91d381a`, plus `main` and PRs #1–4 | build |
| Web auth = Supabase (password, Google PKCE, cookie SSR) | true | **Verified** — read `src/app/auth/*`, `src/lib/supabase/server.ts`, `src/proxy.ts` | migrate |
| Property evidence in Supabase Storage | true | **Verified** — read `src/lib/property/evidence-storage.ts` | migrate |
| Netlify hosts the frontend; `main` auto-deploys production | true | **Documented** — `DEPLOY.md`, `netlify.toml` | — |
| Events ticketing data | nothing exists | **Verified** — no schema, no table, no service | greenfield |

### Supabase projects — independently checked, and the result is not what the docs say

Listed through the connected Supabase account on 14 September 2026. **This shows only
projects that account can see; a project outside it would not appear.**

| Project | Schema | Rows | Reading |
| --- | --- | --- | --- |
| `accqui-staging` | **matches this repository** (68 tables) | all zero | the repo's own empty staging |
| `Accqui Product Staging` | **ahead of this repository** | live test data | see below |
| `Accqui Product Production` | **no public tables at all** | — | empty |
| `accqui` | a *different* schema — `landlords`, `agents`, `viewings`, `briefings`, `fact_checks` | 127 profiles, 107 properties, 93 tenancies | an earlier product generation, not this repo |

Two findings that change the migration plan:

**1. `Accqui Product Staging` is substantially AHEAD of this repository.** It carries whole
feature families with no migration in `supabase/migrations/`: `property_walk_*` (spatial
capture, RoomPlan geometry, coverage/inventory/finding candidates, viewer accesses),
`property_documents` and document interpretation, `property_inventory_draft_*`,
`property_inspection_versions` (KMS-signed sealed reports),
`property_media_quality_assessments`. One table comment references **migration 0048**; this
repository stops at **0040**.

It also already contains `rewards_partner_access` **and** `rewards_partner_invitations`,
so the repo's claim that 0040 is "written but not applied" is at best true only of some
other project.

**2. I could not identify a database holding this repository's schema with production
data.** `Accqui Product Production` is empty; the project called `accqui` holds real rows
under a different, older schema. So `DB_BASELINE.md`'s "last verified against production"
and AGENTS.md's "APPLIED and runtime-verified" could not be confirmed against anything I
can see.

**Neither finding is a claim that something is broken.** The most likely explanation is
that development moved on in another workstream and this repository is a behind-the-times
checkout of a larger system. But a migration plan cannot be written against a schema
inventory that is two migration-channels out of date, which is exactly the hazard
`DB_BASELINE.md` already warns about. **Before any migration work: re-introspect the real
target and reconcile it with this repository.** Do not trust the table of 59 tables above
as the thing to migrate.

## Phased proposal

### Phase 0 — do not migrate anything (now)

Events builds directly on Cloud SQL. Nothing existing moves. This is deliberate: it proves
the GCP data path end to end on data that has no history, no users and no rollback risk,
before anything irreplaceable is touched.

### Phase 1 — finish the identity bridge that already exists

Review, merge and deploy `accqui-mobile` PR #1 rather than writing a second bridge. It
already does the hard parts correctly: issuer-routed verifier selection, strict signature,
issuer and audience checks per provider, anonymous identities refused, Supabase
`user_metadata` explicitly never mapped to authority, live `/auth/v1/user` introspection on
mutation paths so revocation and email confirmation stay current, and `supabase:<uuid>`
namespacing that keeps existing Firebase subjects byte-for-byte compatible.

Needed on top: a durable mapping table with `UNIQUE (issuer, subject)` and a stable account
id, verification provenance, and **fail-closed conflict handling**.

**Never link accounts by unverified email alone** — and not by verified email alone either.
A verified email proves control of an inbox, not ownership of an existing account.
Cross-provider linking requires authenticated proof of *both* identities in one session, or
a reviewed migration record with a named approver.

### Phase 2 — accounts to Identity Platform, cohort by cohort

1. Prove hash import on a throwaway project. If it fails, use just-in-time migration: on
   next successful Supabase sign-in, create the Identity Platform user server-side from the
   verified credential, store the mapping, never store plaintext.
2. Configure the Google provider so OAuth subjects stay continuous.
3. Roll by cohort with duplicate-account and conflict metrics.
4. **Importing users does not import sessions.** Everyone signed in stays signed in on
   Supabase until their session ends naturally or the bridge issues a new one. Plan for both
   authorities being live simultaneously, and verify refresh, logout, revocation,
   disabled-user and expiry on *each* — a logout must terminate the bridge session too.

### Phase 3 — data, domain by domain, newest-value first

Per domain: stand up the Cloud SQL schema → dual-write → backfill → **validate** (row
counts, checksums, spot-read comparisons, and RLS equivalents re-proved as application
authorization, since Cloud SQL has no Supabase RLS) → cut reads over → stop dual-write.

Order: waitlist/marketing → community/content → hiring → **property evidence last**, and
legacy `move_in_*` **never** (AGENTS.md freezes it).

Property evidence deserves its own project: RLS policies verified by
`scripts/verify-0027-rls.sql` must be re-expressed as application-layer authorization, and
every invariant in AGENTS.md — privacy pinned at insert, immutable originals, derivative
access narrowing — must be re-proved, not assumed to survive the move.

### Phase 4 — storage

Copy objects to Cloud Storage, keep the `evidence-storage.ts` seam so callers do not change,
dual-read during transition, verify a signed URL from the new provider honours the same
access checks, then cut over. Never widen access to make a migration simpler.

## Rollback

| Phase | Rollback |
| --- | --- |
| 1 | Stop issuing bridge sessions. Mappings and audit are kept — they are evidence, not state |
| 2 | Route the cohort back to Supabase sign-in; revoke issued Identity Platform sessions; keep mappings. Never delete account-linked product data |
| 3 | Cut reads back to Supabase. Dual-write means it is still current. Nothing is dropped |
| 4 | Read from Supabase Storage again; the seam makes this one configuration change |

## Recommendations, plainly

1. **Do Events on Cloud SQL now and migrate nothing.** Greenfield first.
2. **Merge and deploy the existing identity bridge before building anything on it.** It is
   good work sitting unmerged behind five other pull requests; the risk is drift, not quality.
3. **Prove the password-hash question early**, on a throwaway project. It decides whether
   Phase 2 is one migration or a months-long just-in-time drain, and everything else is
   scheduled around that answer.
4. **Migrate property evidence last, as its own project** with its own review.
5. **Do not migrate anything as a side effect of Events.**

## Decisions needed

- GCP project layout and who provisions Cloud SQL (**chargeable**).
- Is Netlify staying as the frontend host? This document assumes yes.
- Who owns the identity migration: ID-01, or a new workstream?
- Is there an acceptable window in which two auth authorities are live at once?
- Property evidence: migrate at all, or leave on Supabase indefinitely? Leaving it is a
  legitimate answer and avoids the highest-risk work in this document.
