# Events staging candidate and hosted plan — 20 September 2026

**Nothing here has been provisioned, configured, enabled, deployed or merged.**
This is the candidate, the evidence, and the request.

## 1. The candidate already existed

Ancestry was inspected rather than assumed, and the result was that **no
integration work was needed**. `claude/events-artwork-storage` (#77) already
contains every website branch in the programme — including #50, which reached it
through #71 — and current `main`, which it merged for the object store.

```
git merge-base --is-ancestor <branch> claude/events-artwork-storage
```

returned CONTAINED for all twelve website branches and for `main`. The same
check on accqui-mobile showed `claude/events-member-resolution` (#11) already
contains #7, #10 and its own `main`.

So the candidates are **named**, not built. Two branches, each a pointer to an
existing commit — no merge, no rebase, no shared branch rewritten, nothing
duplicated:

| Candidate | Repository | Commit | Contains |
| --- | --- | --- | --- |
| `candidate/events-staging-website` | accqui-talentos | `571489d` | #54, #61, #65, #67, #68, #69, #70, #50, #71, #72, #73, #76, #77, `main` |
| `candidate/events-staging-rewards` | accqui-mobile | `cdce020` | #7, #10, #11, `main` |

## 2. Checks on the candidates

| Check | Result |
| --- | --- |
| CI on #77 (`571489d`) | **success**, both jobs, run 35477739563 |
| Website unit | **1,461 / 1,461** |
| Website `tsc` (app + e2e) | clean |
| Website lint | **0 errors** (21 warnings, all pre-existing) |
| Production build with CI env values | passes |
| Events service suite, as restricted roles | **470 / 470**, 0 skipped |
| Rewards backend suite | **477 / 477** |
| Events migrations on an empty database | 15 applied in one pass, in order |

### Migration order

**Events (Cloud SQL, service-owned):** `001 → 015`, applied in one pass on a
fresh database and verified by table count. `010`/`011` are the scanner's,
`012` points-hold sync, `013` administration grants, `014` delivery contacts,
`015` unknown delivery outcomes.

**Rewards (Cloud SQL, separate financial boundary):** through `016`
(`016_event_points_service_fencing.sql`). `015` created the holds; `016` added
the generation fence.

**Website/platform:** unchanged by this candidate. No Supabase migration is part
of it.

### Dependency audit

| Tree | Result |
| --- | --- |
| Website (production deps) | **0 vulnerabilities** |
| Events booking service | **0 vulnerabilities** (one runtime dependency, `pg`) |
| Rewards **backend** | **6 moderate**, all reachable through `firebase-admin`: `@google-cloud/storage`, `gaxios`, `retry-request`, `teeny-request`, `uuid`. A non-breaking bump to `firebase-admin@14.4.0` clears all six. **Not done here** — it is a change to a service this increment is only deploying, and it should be its own commit. |
| accqui-mobile root (Expo app) | 14 moderate, rooted in `decode-uri-component` (via `query-string`, `expo-router`) and `uuid`. **Not in the staging path**: the backend has its own manifest and imports none of them. |

### Remaining defects

None open against the candidate. Three were found and fixed during this work and
are in it: the recipient-provenance hole (#73), the My-tickets session handling
(#76), and the object-store bucket map that silently ignored a new data class
(#77).

## 3. What staging actually needs — inspected first

The most recent infrastructure work changes the answer to the question everyone
has been carrying, so it is stated before the plan.

**The website already runs on Cloud Run.** `accqui-web-production` in
`europe-west2`, exposed through Firebase Hosting, with secrets in Secret Manager
exposed only to a dedicated web runtime identity (`TEAM_HANDOFF.md`). The
Netlify→Google authentication problem recorded against the AI work **does not
apply to this candidate**, because the workload that needs Google credentials is
a Cloud Run service with native ADC. There is no key to create and no policy to
weaken.

Already provisioned and reusable, per the 18 September read-only preflight:

- private regional PostgreSQL 17 Cloud SQL, encrypted-only, backups, PITR,
  deletion protection, IAM database authentication;
- separate least-privilege **migration** and **runtime** identities;
- **three private data-class buckets** with public-access prevention and scoped
  object roles — artwork's bucket is a fourth of the same shape;
- an **isolated Identity Platform tenant**, Google and password providers,
  client sign-up locked, 302 imported accounts (301 disabled), currently
  **disabled**;
- candidate and production Cloud Run services, **default-off**.

### The three tiers, kept apart

**A. Isolated test accounts — what a staging test of this candidate needs.**
New accounts created directly in the staging tenant. None of the 302 imported
accounts is touched or enabled. This tier needs: the staging tenant enabled for
sign-in, two Cloud Run services (Events, Rewards), two Cloud SQL databases, one
artwork bucket, a ticket signing key, Resend configuration, and Stripe test
mode. **Everything in the plan below is this tier.**

**B. Existing-account migration continuity — deliberately NOT in this plan.**
Proving that a person keeps their points and tickets across the Identity
Platform cutover needs the **ID-01 cross-provider member link**, which nothing
merged has: `members.external_auth_subject` is unique and
`member_auth_subject_fingerprints` holds one fingerprint per key version of one
subject. Until that exists, enabling an imported account would create a second
member for the same human. Tier B is blocked on accqui-mobile work, not on
anything here, and **no imported account should be enabled to test this
candidate**.

**C. Production launch only.** Production signing keys; the scanner's hosted
authorization, production-build validation and device verification; the
operating-policy approval; the delivery-contact retention decision; general
email sending; live payments; and the Supabase→GCP database authority cutover,
which the cutover status records as not ready.

## 4. Proposed staging setup

Region `europe-west2` throughout, matching the platform.

### Website

Reuse the existing Cloud Run web deployment pattern. A **separate staging
service**, `accqui-web-events-stg`, from the candidate image — not a revision of
the production service. Access restricted by **Cloud Run IAM**
(`roles/run.invoker` granted to named accounts only), so the staging site is not
public and needs no separate password.

### Events booking service (Cloud Run)

`accqui-events-api-stg`, its own runtime service account, private, invoked only
by the website service account. The recovery worker runs as a second service,
`accqui-events-worker-stg`, with no ingress. Both already authenticate to
Rewards with a metadata-server OIDC token — no credential to hold.

### Cloud SQL

One new database, `events_stg`, on the **existing** private PG17 instance.
Migrations `001–015` applied by the existing least-privilege migration identity;
the services connect as the runtime identity with the restricted
`ticketing_api` / `ticketing_worker` roles the migrations create.

### Rewards

`accqui-rewards-events-stg` on Cloud Run from `candidate/events-staging-rewards`,
against a new database `rewards_events_stg` on the same instance, migrations
through `016`. `EVENTS_POINTS_SERVICE_ENABLED=true` and the `events` capability
enabled **for this staging service only**.

### Artwork

New bucket `accqui-events-artwork-stg`, Standard, `europe-west2`, **public
access prevention enforced**, **uniform bucket-level access enabled** — the code
refuses a bucket without either — versioning on, noncurrent versions deleted
after 30 days. The website service account gets `roles/storage.objectCreator`
and `roles/storage.objectViewer` **on that bucket only**; not `objectAdmin`,
because nothing overwrites or deletes artwork. v4 signing needs
`roles/iam.serviceAccountTokenCreator` on **itself**. No service-account key.

### Ticket signing keys

A **staging-only** key, generated in and read from Secret Manager by the Events
runtime identity. Tickets stay labelled as test tickets. Production signing keys
are tier C and are not created.

### Email

`EVENTS_MAIL_TRANSPORT=website`, `EVENTS_MAIL_ENABLED=true` **on the staging web
service only**, `EVENTS_MAIL_ENVIRONMENT_LABEL` unset so every subject keeps
`[TEST] `. `RESEND_FROM_EMAIL` must be set explicitly to an address on the
verified `mail.accqui.com` — the code default is the unverified apex. Recipients
are restricted by the accounts that exist: only the staging test accounts have
addresses, and they are ours.

**No delivery webhook.** Provider acceptance is what this increment claims:
`ACCEPTED` with a provider message id, and `DELIVERED` never set. Adding a
webhook merely to populate a column would be building a surface to make a word
look true.

### Stripe

Test mode with the existing test keys, one staging webhook endpoint pointed at
`accqui-events-api-stg`. No live keys, no live payments.

## 5. Exact resources and permissions to create or change

| # | Action | Detail |
| ---: | --- | --- |
| 1 | Create bucket | `accqui-events-artwork-stg`, `europe-west2`, Standard, PAP enforced, UBLA enabled, versioning on, 30-day noncurrent lifecycle |
| 2 | Create service accounts | `events-api-stg`, `events-worker-stg`, `web-events-stg` |
| 3 | Grant (bucket-scoped) | `web-events-stg`: `objectCreator` + `objectViewer` on bucket 1 only |
| 4 | Grant (self) | `web-events-stg`: `iam.serviceAccountTokenCreator` on itself, for v4 signing |
| 5 | Grant (Cloud SQL) | `events-api-stg`, `events-worker-stg`: `cloudsql.client` + IAM DB auth on `events_stg` only |
| 6 | Create databases | `events_stg`, `rewards_events_stg` on the existing private PG17 instance |
| 7 | Apply migrations | Events `001–015`; Rewards `016` — by the existing migration identity |
| 8 | Deploy Cloud Run | `accqui-web-events-stg`, `accqui-events-api-stg`, `accqui-events-worker-stg`, `accqui-rewards-events-stg` — all private |
| 9 | Grant invoker | website SA → Events API; named human accounts → website; Cloud Scheduler SA → worker |
| 10 | Secret Manager | staging ticket signing key, `EVENTS_MAIL_INTERNAL_TOKEN`, `EVENTS_CONTACT_ASSERTION_TOKEN`, Resend key, Stripe test keys — each exposed only to the service that needs it |
| 11 | Identity Platform | enable **sign-in** on the existing staging tenant; create **two new** test accounts. **No imported account is enabled.** |
| 12 | Stripe | one test-mode webhook endpoint → `accqui-events-api-stg` |

Nothing above touches production services, the production tenant, production
IAM, or the 302 imported accounts.

## 6. Cost and a spending limit

Assumptions, stated so they can be disagreed with: four small Cloud Run services
scale-to-zero except the worker's minute tick; two databases on an instance that
already exists and is already paid for; < 1 GB of artwork; a few hundred test
emails; Stripe test mode is free.

| Item | Monthly |
| --- | --- |
| Cloud Run (4 services, scale-to-zero, light use) | ~$5–15 |
| Cloud SQL | **$0 marginal** — existing instance, two more databases |
| GCS storage + operations (< 1 GB) | < $1 |
| GCS egress (staging traffic only) | < $2 |
| Secret Manager (6 secrets) | < $1 |
| Identity Platform (2 accounts) | $0 (free tier) |
| Resend | $0 (existing plan) |
| **Total** | **~$10–20/month** |

**Recommended limit: a billing budget of £40/month on the staging project with
alerts at 50%, 90% and 100%.** That is roughly twice the expectation, so normal
variation does not page anyone, and a runaway is caught within a day. A budget
alert does not stop spend; if you want a hard stop, the only reliable one is
scale-to-zero with `--max-instances=2` on each service, which is included above.

## 7. Flags, and how access stays restricted

| Flag | Value | Scope |
| --- | --- | --- |
| `EVENTS_PREVIEW_ENABLED` | `true` | staging web only |
| `EVENTS_MEMBER_AUTH` / `EVENTS_STAFF_ADMIN` / `EVENTS_EVENT_STAFF_AUTH` | `rewards` / `session` / `session` | staging Events only |
| `EVENTS_ARTWORK_STORE` | `gcs` | staging web only |
| `EVENTS_MAIL_ENABLED` | `true` | staging web only |
| `EVENTS_MAIL_TRANSPORT` | `website` | staging Events + worker |
| `EVENTS_MAIL_ENVIRONMENT_LABEL` | **unset**, so `[TEST] ` is kept | staging web |
| `EVENTS_MAIL_IDEMPOTENCY_WINDOW_SECONDS` | Resend's documented window | staging Events + worker |
| `EVENTS_POINTS_SERVICE_ENABLED` | `true` | staging Rewards only |
| `EVENTS_DEV_*` | **unset everywhere** | — |

Access is restricted by **IAM, not by obscurity**: every Cloud Run service is
private; the website is invokable only by named accounts; the Events API only by
the website's service account; the worker only by Cloud Scheduler. The staging
tenant allows only the two accounts we create. Production is untouched
throughout.

## 8. Hosted tests to run

1. **Sign in** as staging account A; reach `/app/events`.
2. **Book and pay** in Stripe **test mode**; confirm `PAID`, tickets `ISSUED`,
   and the points hold `REDEEMED` in Rewards.
3. **Ticket email**: one message to account A's address, `[TEST] ` in the
   subject, `ACCEPTED` with a provider message id, one `email_sends` row with the
   same id, and a second worker run answering `already_delivered`.
4. **The email's My tickets link** opens, and — signed out — sends account A to
   sign in and back to their tickets.
5. **Cross-account**: account B sees none of account A's order, by list and by
   direct id.
6. **Staff administration** as a granted account; an ungranted account refused;
   the audit row naming the individual.
7. **Artwork**: upload through the staff form, confirm it appears on the customer
   listing and detail pages, confirm the bucket refuses public reads, and confirm
   a failed upload leaves the previous artwork displayed.
8. **Scanner**: prepare and activate a device for one event; confirm an operator
   granted event A is refused on event B.
9. **Identity outage**: stop Rewards; confirm the retryable unavailable state and
   no sign-in loop; restore and confirm recovery.

Each is already proved locally; the point of running them hosted is that the
identity provider, the object store and the payment provider are real.

## 9. Rollback and cleanup

Nothing in this plan writes to production, so rollback is **deletion, in reverse
dependency order**:

1. Delete the four Cloud Run services (the images remain in Artifact Registry).
2. Disable sign-in on the staging tenant; delete the two test accounts.
3. Drop `events_stg` and `rewards_events_stg`. **The instance and every other
   database are untouched.**
4. Delete bucket `accqui-events-artwork-stg` and its contents.
5. Destroy the six Secret Manager secrets.
6. Delete the three service accounts and, with them, every binding in §5.
7. Delete the Stripe test webhook endpoint.

No migration in this plan is destructive, and none runs against an existing
database. There is nothing to roll back in Supabase because nothing touches it.

## 10. Still pending — your decisions, not mine

### Delivery-contact retention

`ON DELETE CASCADE` prevents orphans and is **not** a retention policy. The
published `/privacy` categories cover none of this. Nothing holds a foreign key
to a contact, so any of these can be applied later without a migration:

| Option | What it means |
| --- | --- |
| **A. Keep with the order** | Simplest. The address lives as long as the financial record. Easiest to defend as "we keep what we needed to deliver what you bought"; longest exposure. |
| **B. Erase N days after the event** | Delivery is finished, the order and its amounts survive intact. 90 days covers a late support query. **My suggestion**, if you want one. |
| **C. Erase on request only** | Matches a subject-access workflow; needs that workflow to exist. |

### Scanner operating policies (O1/O2/O3)

Recorded as PENDING, and the "O2 approved" wording was corrected — there is no
such approval. Outstanding: sales cutoff, checkout window, earliest preparation,
expiry, and the manual-admission procedure for a refunded ticket. The one that
blocks staging least and launch most is **post-pack revocation**: a phone
already holding a downloaded pack does not learn about a revocation. Options:
accept it and write the door procedure; require reconnection before each session;
or shorten pack validity. **Not decided, and not assumed.**

## 11. The two stale Stripe test orders — read-only

Inspected, not touched. The handoff called them "two stale Stripe test orders";
both are real Stripe **test-mode** intents, and one holds points.

| Where | Order | State | Stripe intent | Amount | Points hold | Seats |
| --- | --- | --- | --- | --- | --- | --- |
| `events_ticketing_dev` | `6ecf4bbe…` | `PENDING_PAYMENT`, reservation expired 16 Sep 15:14 | `pi_3UGJMzJPm3x4tg5Z1…`, `REQUIRES_PAYMENT` | £12.00 | **none** (`NOT_REQUIRED`) | 1 of 50 held |
| `events_points_demo` | `72889eab…` | `PENDING_PAYMENT`, reservation expired 17 Sep 22:20 | `pi_3UGmV4JPm3x4tg5Z2…`, `REQUIRES_PAYMENT` | £10.00 | **400 points, `held`**, hold `b5f1441c…` in `rewards_service_demo`, expired 17 Sep 23:05 | 1 of 10 held |

Also found: the other four `PENDING_PAYMENT` rows in `events_ticketing_dev` are
**development**-provider, not Stripe, so the "two" figure is right about Stripe
and the database holds six open orders in total.

Neither has been cancelled. The second is the one worth deciding about: it holds
400 points and one of only ten seats, and its Rewards hold expired on 17
September, so a release would return both. **Say the word and I will release
them; I will not do it unattended.**

## 12. Approval request

**One staging environment for the Events candidate**, exactly as §5 lists:
one bucket, three service accounts, two databases on the existing instance,
four private Cloud Run services, six secrets, two new Identity Platform test
accounts, and one Stripe test webhook — in `europe-west2`, about **$10–20/month**
under a **£40/month budget**.

No production service, no production IAM, no imported account, no service-account
key, no organisation policy change, no live payment, and no merge to `main`.

Reply with the go-ahead for §5 and I will provision it; tell me the retention
option from §10 and what to do with the two stale orders in §11, and both stop
being open questions.
