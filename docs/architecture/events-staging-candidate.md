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

## 4. Corrections applied after review (20 September)

Five things in the first draft were wrong or unsupported. They are corrected in
place below; this section says what changed so the diff is not the only record.

1. **Stripe ingress** was unspecified — §5.1.
2. **"Named accounts get `run.invoker`"** does not make a site openable in a
   browser. A private Cloud Run URL needs an `Authorization` header a browser
   never sends — §5.2.
3. **The Rewards verifier does not check the Identity Platform tenant.** A real
   isolation gap, found by reading it. It must be closed before provisioning —
   §5.3.
4. **`roles/cloudsql.client` is instance-level, not database-scoped.** Database
   isolation has to come from PostgreSQL roles and grants — §5.4.
5. **£40 is an alert threshold, not a cap**, and Cloud SQL is not zero-marginal
   — §6.

## 5. The staging setup, corrected

Region `europe-west2` throughout.

### 5.1 Stripe reaches one path, and nothing else is exposed

Signature verification is **already implemented and already mandatory**:
`handleWebhook` refuses unless a signing secret is configured, then verifies an
HMAC-SHA256 over the **raw bytes** with a constant-time compare and a timestamp
tolerance. `resolveWebhookSecret` returns null in production without
`STRIPE_WEBHOOK_SECRET`, and the route then rejects every delivery. Nothing new
is needed in code; `STRIPE_WEBHOOK_SECRET` must be set from the Stripe endpoint's
own secret.

**Ingress, so the rest of the API is not published:**

- `accqui-events-api-stg` runs with ingress **`internal-and-cloud-load-balancing`**.
  It is not reachable from the public internet directly.
- One external HTTPS load balancer with a serverless NEG. Its **URL map routes
  exactly one path**, `/v1/payments/webhook`, to that service. Every other path
  has no rule and is answered by the LB's default backend, not by the booking
  API. `/v1/orders`, `/v1/staff/*`, `/v1/scanner/*` and the rest are unreachable
  from outside.
- **Cloud Armor** on that backend allows only Stripe's published webhook egress
  ranges and denies the rest, so the signature check is the second gate rather
  than the only one.

The website reaches the Events API privately, service-to-service, not through
the load balancer.

### 5.2 How you actually open the staging site

**A private Cloud Run URL does not open in a browser.** With
`--no-allow-unauthenticated` the request needs `Authorization: Bearer <identity
token>`, which no browser sends; `gcloud run services proxy` works on a laptop
and is useless on a phone. The first draft was wrong to imply otherwise.

**Proposal: Identity-Aware Proxy in front of the same load balancer**, on a
hostname such as `events-stg.accqui.com` with a Google-managed certificate.

- You open `https://events-stg.accqui.com` in Safari or Chrome, on laptop or
  phone, and get a normal **Google sign-in** page. That is **IAP**, using your
  Google identity and `roles/iap.httpsResourceAccessor` granted to named
  accounts only.
- Passing IAP puts you on the site. **It gives you no application identity.**
- You then sign in **again**, to the application, with one of the two new
  Identity Platform test accounts — that is the customer/staff login, and an
  Events administration grant is a further, separate check.

Two gates, deliberately: Google IAM decides who may reach the deployment;
Identity Platform and the Events grants decide who you are inside it. Neither
implies the other.

The website service itself stays `--no-allow-unauthenticated`, invokable only by
the load balancer's service agent, so the run.app URL remains closed.

### 5.3 The Rewards verifier does NOT check the tenant — fix required first

`createIdentityPlatformVerifier(projectId)`
(`backend/src/runtime/auth.ts`) verifies the signature against Google's
securetoken JWKS, `aud === projectId`, `iss === https://securetoken.google.com/<projectId>`,
a non-empty `sub` and a sane `auth_time`.

**It never reads `firebase.tenant`.** Identity Platform tenanted tokens carry the
same `iss` and `aud` as the project, and identify their tenant only in that
claim. So this verifier accepts:

- a token from the **staging tenant** — which is what we want, and answers the
  question asked: yes, it would accept them; **and**
- a token from **any other tenant in the same project**, including the
  production tenant; **and**
- a **project-level, non-tenanted** user.

The staging tenant lives in the same project as production identity, so this is
an isolation gap, not a theoretical one. **It must be closed before provisioning.**

**Smallest change** — an optional tenant id on the verifier, fail-closed in both
directions:

```ts
// createIdentityPlatformVerifier(projectId, tenantId?)
const tenant = (payload.firebase as { tenant?: unknown } | undefined)?.tenant;
if (tenantId) {
  if (tenant !== tenantId) throw new Error('Invalid token tenant');
} else if (typeof tenant === 'string') {
  throw new Error('Unexpected tenanted token');
}
```

Roughly eight lines plus tests: a matching tenant accepted, a different tenant
refused, a non-tenanted token refused when a tenant is configured, and a
tenanted token refused when one is not. **Not applied** — identified, as asked,
because it touches a verifier on production identity paths and deserves its own
review.

Only the **two new isolated test accounts** are used. None of the 302 imported
accounts is enabled, and tier B stays out of scope.

### 5.4 Cloud SQL: what the instance is, and how isolation actually works

**What is recorded in this repository:** the instance is
**`accqui-platform-staging`**, PostgreSQL 17, reached over **private IP** with
**automatic IAM database authentication** through
`@google-cloud/cloud-sql-connector` using Cloud Run ADC; **no database password
is accepted**. Its current occupant is the platform rehearsal database
`accqui_platform_rehearsal_20260917`. It is explicitly **not** the Rewards
ledger.

**What is NOT recorded here, and must be confirmed before provisioning:** the
machine tier, current storage size and headroom, connection limit, and whether
automatic storage increase is on. Adding two databases to a shared instance
without those numbers is how a rehearsal database runs out of connections.

**Correction:** `roles/cloudsql.client` and `roles/cloudsql.instanceUser` are
**instance-level**. They authorise connecting to the *instance*; they cannot
scope a principal to one database. The first draft said otherwise and was wrong.

**Database isolation is PostgreSQL's job:**

```sql
REVOKE CONNECT ON DATABASE events_stg FROM PUBLIC;
GRANT  CONNECT ON DATABASE events_stg TO "events-api-stg@…iam";
-- and the same, in reverse, for every other database on the instance:
REVOKE CONNECT ON DATABASE accqui_platform_rehearsal_20260917
  FROM "events-api-stg@…iam", "events-worker-stg@…iam";
```

plus no `CREATEDB`, no `CREATEROLE`, no `BYPASSRLS`, and inside the database the
existing restricted `ticketing_api` / `ticketing_worker` roles the migrations
already create. This is the same pattern the waitlist runtime uses.

**Explicit shared-instance changes**, named because they are shared:
two new databases; two new IAM database principals; instance-level
`cloudsql.client` + `cloudsql.instanceUser` for two new service accounts; and
`REVOKE CONNECT` statements on the existing rehearsal database so those
principals cannot reach it.

**The Rewards ledger instance is owned by `accqui-mobile`** and its identity is
not recorded in this repository. It must be confirmed by that owner; do **not**
assume it shares `accqui-platform-staging`. If a separate staging ledger
instance is needed, that is additional cost not estimated below.

### 5.5 Everything else, unchanged from the first draft

Artwork bucket `accqui-events-artwork-stg` (PAP enforced, UBLA enabled,
versioned, 30-day noncurrent lifecycle), `objectCreator` + `objectViewer` on
that bucket only, `serviceAccountTokenCreator` on the website SA for v4
signing, no service-account key. A **staging-only** ticket signing key in Secret
Manager. Email through the existing Resend integration with `[TEST] ` retained
and `RESEND_FROM_EMAIL` set explicitly to `mail.accqui.com`. **No delivery
webhook** — provider acceptance is the claim.

## 6. Cost, and what a budget does and does not do

**£40 is an alert threshold, not a cap.** A Google Cloud budget **sends
notifications and stops nothing**. There is no spending hard stop unless
billing is detached from the project, which breaks everything on it. The first
draft implied otherwise and was wrong.

Estimated incremental monthly cost:

| Item | Estimate | Note |
| --- | --- | --- |
| **HTTPS load balancer + IAP** | **~£15–20** | Now required, for §5.1 and §5.2. Charged hourly whether used or not — the one item that does not scale to zero. |
| Cloud Run, 4 services | ~£4–12 | Scale-to-zero; the worker's minute tick dominates. `--max-instances=2` each. |
| **Cloud SQL** | **~£1–5, NOT zero** | The instance exists, but two databases add storage and connections. If storage auto-increase is on, growth is **permanent** — disk never shrinks. A tier bump, if headroom is short, is £20+ and is not in this figure. |
| Cloud Build | ~£0–3 | Per-build minutes for the candidate images; a handful of builds. |
| Logging + monitoring | ~£0–5 | Ingestion beyond the free 50 GiB. Verbose request logging on four services is the usual surprise. |
| Network egress | ~£1–3 | Staging traffic and artwork reads. |
| GCS storage + ops | < £1 | Under 1 GB. |
| Secret Manager, Identity Platform | < £1 | 6 secrets, 2 accounts. |
| **Total** | **~£22–45/month** | |

**Recommendation: a £60/month budget with alerts at 50%, 90% and 100%**, which
sits above the realistic top of that range so a normal month is quiet. £40 would
alert on an ordinary month now that the load balancer is in.

**The stop procedure is manual, and it is the only reliable one:**

1. `gcloud run services delete` the four services — compute stops immediately.
2. Delete the forwarding rule and the load balancer — this is the recurring
   charge, and deleting the services does not stop it.
3. Drop the two databases; revoke the instance-level grants.
4. Delete the bucket and its contents.
5. Destroy the six secrets; delete the three service accounts.
6. Delete the Stripe test webhook endpoint; disable sign-in on the tenant and
   delete the two test accounts.

Steps 1 and 2 stop essentially all recurring spend and take a few minutes. The
rest is cleanup.

## 7. Flags, and how access stays restricted

| Flag | Value | Scope |
| --- | --- | --- |
| `EVENTS_PREVIEW_ENABLED` | `true` | staging web only |
| `EVENTS_MEMBER_AUTH` / `EVENTS_STAFF_ADMIN` / `EVENTS_EVENT_STAFF_AUTH` | `rewards` / `session` / `session` | staging Events only |
| `EVENTS_ARTWORK_STORE` | `gcs` | staging web only |
| `EVENTS_MAIL_ENABLED` | `true` | staging web only |
| `EVENTS_MAIL_TRANSPORT` | `website` | staging Events + worker |
| `EVENTS_MAIL_ENVIRONMENT_LABEL` | **unset**, so `[TEST] ` is kept | staging web |
| `EVENTS_POINTS_SERVICE_ENABLED` | `true` | staging Rewards only |
| `STRIPE_WEBHOOK_SECRET` | from the staging endpoint | staging Events + worker |
| `EVENTS_DEV_*`, `EVENTS_ALLOW_LIVE_STRIPE_KEY` | **unset everywhere** | — |

Three independent gates: **IAP** (who reaches the deployment), **Identity
Platform** (who you are in the application), **Events grants** (what you may
administer). The Cloud Run services stay private; the load balancer publishes
one webhook path and the IAP-protected website, and nothing else.

## 8. Hosted tests to run

As before — sign-in; book and pay in Stripe test mode; one ticket email with
`[TEST] `, `ACCEPTED` plus a provider id, a matching `email_sends` row and a
second run answering `already_delivered`; the email's My tickets link including
the signed-out path; cross-account isolation; staff administration granted and
refused; artwork upload, customer display, public-read refusal and failed
replacement; scanner preparation and cross-event refusal; and an identity outage
showing the retryable state with no sign-in loop.

Two added by these corrections:

10. **Stripe reaches only its path.** A request to `/v1/orders` on the public
    hostname is refused by the load balancer; a webhook with a bad signature is
    refused by the service.
11. **A token from another tenant is refused** by the Rewards verifier, once
    §5.3 lands.

## 9. Rollback

Deletion in reverse dependency order, as §6's stop procedure. No migration in
this plan is destructive and none runs against an existing database. Nothing
touches Supabase, production services, production IAM or the imported accounts.

## 10. Still pending — and NOT blocking this staging window

Both remain open, and **neither blocks isolated staging**: the accounts are
synthetic, the data is synthetic, and no real person's address or admission is
involved. They block **launch**, not this test.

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

**One isolated staging environment for the Events candidate**, in `europe-west2`:

| | |
| --- | --- |
| **Create** | 1 GCS bucket; 3 service accounts; 2 databases on `accqui-platform-staging`; 4 private Cloud Run services; 1 external HTTPS load balancer with IAP and Cloud Armor; 6 Secret Manager secrets; 2 new Identity Platform test accounts; 1 Stripe **test-mode** webhook endpoint |
| **Change** | Instance-level `cloudsql.client` + `cloudsql.instanceUser` for 2 new SAs, with `REVOKE CONNECT` on the existing rehearsal database; `iap.httpsResourceAccessor` for named humans; `objectCreator`/`objectViewer` on the new bucket only; `serviceAccountTokenCreator` on the web SA for its own v4 signing; enable sign-in on the existing staging tenant |
| **Cost** | ~**£22–45/month**, the load balancer being the part that does not scale to zero. Recommended budget **£60/month** with 50/90/100% alerts — an **alert**, not a cap |
| **Access** | IAP (Google sign-in, named accounts) → application login (2 test accounts) → Events grants. Three separate gates |
| **Stop** | Delete the services and the forwarding rule; the rest is cleanup |

**Not included, and not asked for:** any production service, production IAM, any
of the 302 imported accounts, a service-account key, an organisation-policy
change, a live Stripe key, general email sending, a merge to `main`.

**Two things must happen before provisioning, and one is code:**

1. **§5.3 — the tenant check in the Rewards verifier.** Without it, staging
   tokens and production-tenant tokens are indistinguishable to Rewards. Say the
   word and I will write it as its own reviewed commit.
2. **§5.4 — confirm `accqui-platform-staging`'s tier, storage headroom and
   connection limit**, and confirm with `accqui-mobile` which instance the
   Rewards ledger uses. Neither number is in this repository, and I will not
   guess them.

Reply with the go-ahead for the table above and an answer on those two, and I
will provision exactly that and nothing else.
