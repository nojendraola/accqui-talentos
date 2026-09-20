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

## 4. Second pass: what inspection found, and what it changed

The first two drafts proposed building a staging environment. **One already
exists**, and reading both repositories properly found it. Facts below are
marked **[CONFIRMED]** where a repository record states them, **[ESTIMATE]**
where I have calculated them, and **[UNKNOWN]** where nothing records them and I
will not guess.

### 4.1 There is already an isolated Rewards staging environment

**[CONFIRMED — `accqui-mobile/docs/cto/STAGING_DEPLOYMENT_RECORD.md`, last
verified 12 September 2026]**

| | |
| --- | --- |
| Google Cloud project | **`accqui-rewards-staging`** — "isolated from the existing property/media workloads" |
| Region | `europe-west2` |
| Cloud SQL instance / database | `accqui-rewards-staging` / `accqui` |
| API service (deployed, live) | `accqui-rewards-api-staging`, at a `*.run.app` URL |
| Worker service (deployed) | `accqui-rewards-worker-staging` |
| Migration job pattern | `accqui-rewards-migrate-staging` |
| **Identity Platform project** | **`accqui-rewards-staging`** — its own, not the platform's |
| Budget | **a £50/month staging budget alert already exists**, at 50/80/100% |
| Verified | `/health/ready` 200 against real Cloud SQL; database privilege verification **100 passed, 0 failed**; the API's PostgreSQL login cannot create databases or roles; the runtime reaches only Cloud SQL and its own secrets |

**This supersedes the proposal to add databases to `accqui-platform-staging`.**
That instance belongs to the platform migration rehearsal; Events has no reason
to share it when an isolated Rewards staging project already exists, in the same
region, with the same shape.

### 4.2 Clarification 1 — the 302 imported accounts

**[CONFIRMED]** The 302 imported-but-disabled identities are **staging platform**
identities, in the **talentos** platform environment's Identity Platform tenant
(`TEAM_HANDOFF.md`: "302 imported-but-disabled staging identities"; "the imported
staging tenant remains disabled").

**`accqui-rewards-staging` is a different Google Cloud project with its own
Identity Platform.** So the guarantee you asked for is available in the strongest
form: **not a tenant setting, a project boundary.**

- The two synthetic test accounts are created in **`accqui-rewards-staging`**.
- **The platform staging tenant is never enabled, never configured, never
  referenced.** Nothing in this plan touches the project the 302 live in.
- Their continued exclusion does not depend on anyone remembering to leave a
  toggle off.

With PR accqui-mobile#12, `IDENTITY_PLATFORM_TENANT_ID` stays unset, which is now
an *enforced* project-level mode in that project — a tenanted token from anywhere
is refused rather than accepted.

**[CONFIRMED]** The website verifier on `main` is already tenant-aware
(`src/lib/auth/actor.ts`: "verifies the signature, audience, issuer, expiry,
**tenant** and user state", and it handles `auth/mismatching-tenant-id`). The
Rewards backend was the one lagging; #12 brings it into line.

### 4.3 Clarification 3 — reuse, and no load balancer

**[CONFIRMED]** The existing staging convention is a **public `*.run.app` URL
with application-level authentication**, verified in that record: *"A protected
points request without a Firebase bearer token returns 401."* A 401 is the
application answering; an IAM-private service would never have been reached.

So the load balancer, Cloud Armor and IAP in the previous draft are **not the
house pattern and are not needed**. Removing them removes the single largest
cost line and most of the complexity.

**Two options, and I recommend the first:**

| | **R — reuse the existing pattern (recommended)** | **H — hardened** |
| --- | --- | --- |
| Website | public `*.run.app`, application login + `EVENTS_PREVIEW_ENABLED` | behind IAP on an HTTPS load balancer |
| Events API | public `*.run.app`; every route already requires a customer session, a staff session, a scanner credential or a valid Stripe signature | private, LB publishes only the webhook path |
| Browser and phone | a `*.run.app` URL opens normally in any browser | Google sign-in first, then the app login |
| Extra cost | **£0** | **+£15–20/month** |
| Trade-off | the surface is reachable by anyone who learns the URL; protection is the application, proved by the 470-test suite | network-level restriction as well |

For synthetic accounts and synthetic data, R is proportionate and matches what is
already running and verified. H remains available as an upgrade and needs no code
change.

### 4.4 Clarification 2 — how each caller is permitted, under R

A missing URL-map rule is not the mechanism here, because there is no URL map.
The mechanism is Cloud Run IAM plus per-route authorization:

| Service | `run.invoker` | What actually protects it |
| --- | --- | --- |
| `accqui-web-events-stg` | `allUsers` | The application: `EVENTS_PREVIEW_ENABLED` gates the whole Events subtree, and every page behind it requires an Identity Platform session. Staff pages additionally require an Events grant. |
| `accqui-events-api-stg` | `allUsers` — **required**, because Stripe must reach the webhook from outside | Per-route: `/v1/orders*` and `/v1/me/*` need a verified customer session; `/v1/staff/*` needs a session **and** an `administration_grants` row; `/v1/event-staff/*` and `/v1/scanner/*` need a per-event grant or a device credential; `/v1/payments/webhook` needs a valid Stripe signature over the raw bytes. **There is no unauthenticated route that returns data.** |
| `accqui-events-worker-stg` | **Cloud Scheduler SA only**, never `allUsers` | IAM. It has no ingress from the internet. |
| `accqui-rewards-events-stg` | the Events API's SA only | IAM, plus its own Google OIDC verification of the caller |

**Stripe specifically:** signature verification is **[CONFIRMED] already
implemented and already mandatory** — HMAC-SHA256 over the raw bytes, constant-time
compare, timestamp tolerance, and `resolveWebhookSecret` returns null without
`STRIPE_WEBHOOK_SECRET` so the route refuses every delivery. Public reachability
is what lets Stripe deliver; the signature is what makes delivery meaningful.
Under option H this becomes an LB path rule as well.

### 4.5 Clarification 4 — Cloud SQL capacity: I cannot read it, and here is exactly what I need

**[CONFIRMED]** The Rewards staging instance is `accqui-rewards-staging` /
database `accqui`, `europe-west2`, and its API login cannot create databases or
roles.

**[UNKNOWN]** Machine tier, vCPU/memory, storage size and headroom,
`max_connections`, whether automatic storage increase is enabled, and current
utilisation. **No repository in either checkout records any of these.**

**[CONFIRMED] `gcloud` is not installed on this machine** (`gcloud`, `gsutil` and
`bq` are all absent), so I could not run the read-only commands you authorised.
Rather than guess, here is exactly what would answer it — all read-only:

```bash
gcloud sql instances describe accqui-rewards-staging   --project accqui-rewards-staging   --format="yaml(settings.tier,settings.dataDiskSizeGb,settings.storageAutoResize,
                 settings.databaseFlags,settings.ipConfiguration,state)"

gcloud sql databases list --instance accqui-rewards-staging   --project accqui-rewards-staging

gcloud monitoring time-series list   --project accqui-rewards-staging   --filter='metric.type="cloudsql.googleapis.com/database/postgresql/num_backends"'
```

**Access needed:** `roles/cloudsql.viewer` and `roles/monitoring.viewer` on
`accqui-rewards-staging`, for whichever identity runs them — plus `gcloud`
installed here if you want me to run them. Either grant that and I will read the
numbers, or paste the output of the three commands and I will read them from
that. **I am not asking you to guess anything; I am asking for output.**

**Why it matters:** adding an `events_stg` database to a shared instance consumes
connections and storage from the same pool as `accqui`. The Events API and worker
each cap at five connections, so the ask is small — but "small relative to what"
is the number I do not have.

### 4.6 Database isolation is PostgreSQL's job — unchanged

`roles/cloudsql.client` and `roles/cloudsql.instanceUser` are **instance-level**
and cannot scope a principal to one database. Isolation is:

```sql
REVOKE CONNECT ON DATABASE events_stg FROM PUBLIC;
GRANT  CONNECT ON DATABASE events_stg TO "events-api-stg@…iam";
REVOKE CONNECT ON DATABASE accqui FROM "events-api-stg@…iam", "events-worker-stg@…iam";
```

plus no `CREATEDB`, no `CREATEROLE`, no `BYPASSRLS`, and the restricted
`ticketing_api` / `ticketing_worker` roles the Events migrations already create.
**[CONFIRMED]** this matches the existing Rewards staging posture, whose API
login already cannot create databases or roles.

**The Rewards ledger question is answered:** the Events test system connects to
**`accqui-rewards-staging` / `accqui`**, the isolated staging ledger — never to
production. `EVENTS_POINTS_SERVICE_ENABLED` and the `events` capability would be
enabled **on the staging Rewards service only**.

### 4.7 Third pass — tooling, and five corrections that change the IAM ask

**gcloud is genuinely absent, and so is any credential. [CONFIRMED]**
Searched beyond `PATH`: no binary at `/usr/local/bin`, `/opt/homebrew/bin`,
`~/google-cloud-sdk`, any Homebrew Caskroom, or anywhere under `$HOME`, `/opt`
or `/usr/local`; `brew list` shows no `google-cloud-sdk` cask or formula; and
**there is no `~/.config/gcloud` directory at all**, so there is no ADC file, no
credential store and no configuration. Docker is installed but its daemon is not
running, so a containerised `gcloud` is not available either. The repositories'
own tooling (`scripts/gcp/*.mjs`) uses Node SDKs that authenticate through ADC —
which does not exist here.

**So read-only inspection could not be performed, for want of both a client and
a credential — not for want of an IAM role.** Minimal steps, kept separate and
not performed:

```bash
brew install --cask google-cloud-sdk     # ~1 GB, installs the CLI only
gcloud auth login                        # browser sign-in as you
gcloud config set project accqui-rewards-staging
```

`gcloud auth login` alone is enough for the three read-only commands in §4.5 if
your own account already holds viewer access; no service account, no key and no
new grant is implied by installing the client.

#### Correction A — £6–28 is INCREMENTAL, not the total

**[ESTIMATE]** £6–28/month is the **additional** cost of adding Events to
`accqui-rewards-staging`. It does **not** include what that project already
spends on `accqui-rewards-api-staging`, `-worker-staging` and the Cloud SQL
instance, which is **[UNKNOWN]** — the £50 alert exists but no actual figure is
recorded. **Total staging spend after this change is therefore unknown**, and
that is the reason the alert should be read rather than raised blind. The three
commands in §4.5 plus a billing report would settle it.

#### Correction B — the Rewards IAM policy is NOT touched, and must not be

**[CONFIRMED]** The Rewards service authenticates callers at the **application**
layer, not through Cloud Run IAM. `createGoogleOidcInvokerVerifier` checks that
the token was issued by Google, that its audience is this service's own URL, and
that the caller's `email` is on an allowlist (`InternalAuthConfig.allowedServiceAccounts`).
That is why the deployed staging API answers **401** to an unauthenticated
request rather than being refused at the network edge.

The previous draft proposed granting `run.invoker` on Rewards to the Events
API's service account. **That was wrong twice over**: it would have replaced a
working posture with an IAM one, and existing clients — the mobile app among them
— send a Firebase token to a publicly reachable service and would have been cut
off.

**So: no IAM binding is added to, removed from, or replaced on the Rewards
service. Its policy is untouched and existing clients keep working.**

#### Correction C — both the API AND the worker, and it is configuration

**[CONFIRMED]** The Rewards backend already models exactly this. `config.ts`
reads **two** separate values:

| Variable | Caller |
| --- | --- |
| `EVENTS_POINTS_API_SERVICE_ACCOUNT` | the Events **API** |
| `EVENTS_POINTS_WORKER_SERVICE_ACCOUNT` | the Events **worker** |

and refuses to boot if `EVENTS_POINTS_SERVICE_ENABLED` is set with neither —
*"Enabling without naming a caller would leave routes that verify a credential
and then permit nobody; say so at boot rather than at 03:00."*

The worker is not an afterthought in that design, and it was one in mine. Both
service accounts are named as **configuration on the staging Rewards service**;
neither becomes an IAM grant.

#### Correction D — how the two authentications coexist

**[CONFIRMED]**, and documented in `rewards-adapter.js`: *"TWO CREDENTIALS, AND
THEY ARE NOT INTERCHANGEABLE."*

| Header | Carries | Used for |
| --- | --- | --- |
| `Authorization: Bearer …` | **This service's** Google OIDC token, for the Rewards audience, fetched per call from the Cloud Run metadata server and never stored | every hold mutation — attach, clear, settle, release, recovery |
| `X-Accqui-Member-Authorization: Bearer …` | **The customer's own** session | `reserve` only — spending someone's points needs that person |

Everything after checkout runs on the service identity alone, deliberately,
*"because a payment does not stop mattering when an access token expires an hour
after checkout."* Before Rewards migration 016 one member credential was
forwarded for everything, which let a customer move their own hold and left the
worker unable to act at all.

**No service-account key exists or is needed** — the OIDC token comes from the
metadata server, which is the keyless convention this platform already uses.

#### Correction E — every externally reachable route, audited

A preview flag is a kill switch, not access control, and the audit does not rely
on one. **[CONFIRMED]** by reading every route in `services/events-ticketing/src/api.js`:

| Route group | Guard |
| --- | --- |
| `/v1/orders*` (11 routes) | `member(req, …)` on **every** route; the repository filters `member_ref` in the WHERE clause, so a mismatched id is a 404, not a leak |
| `/v1/me/points`, `/v1/me/tickets` | `member(req, …)` |
| `/v1/staff/*` (20 routes) | `staff(req, …)` — verified identity **then** a live `administration_grants` read |
| `/v1/event-staff/*` (10 routes) | `eventStaff(…)` — per-event grant |
| `/v1/scanner/*` (6 routes) | `scannerDevice(req)` resolved **once at the top of the block**, before any route body |
| `/v1/payments/webhook` | Stripe signature over the raw bytes; unverified deliveries are refused and never acknowledged |

**Deliberately unauthenticated, and each returns only public data:**

| Route | Why it is safe |
| --- | --- |
| `/health/live`, `/health/ready` | Return `{status}` only. `ready` performs `select 1` and reports reachable/unavailable — no schema, no counts, no detail |
| `/v1/events`, `/v1/events/:id` | The published catalogue — public information. Reads the `published_events` **view**, so a draft cannot leak through this path |
| `/v1/ticket-verification-keys` | **Public** verification keys, which is what verification keys are for. Labelled `DEVELOPMENT` with an explicit warning that production verifiers must not trust the domain |

**No route returns member, order, ticket, staff or scanner data without a
credential.** On the website side, the staff subtree calls `administrationAccess()`
— the same identity-then-grant check the service enforces — so *"what the banner
says cannot disagree with what the service will allow"*; `administrationMode() === "off"`
is an additional kill switch layered on top, never the mechanism. The Events
customer journey is gated by an Identity Platform session, with
`EVENTS_PREVIEW_ENABLED` likewise additional.

## 5. Everything else, unchanged

Artwork bucket `accqui-events-artwork-stg` in `accqui-rewards-staging` (PAP
enforced, UBLA enabled, versioned, 30-day noncurrent lifecycle);
`objectCreator` + `objectViewer` on that bucket only;
`serviceAccountTokenCreator` on the website SA for v4 signing; **no
service-account key**. A staging-only ticket signing key in Secret Manager.
Email through the existing Resend integration with `[TEST] ` retained and
`RESEND_FROM_EMAIL` set explicitly to `mail.accqui.com`. Stripe **test mode**.
**No delivery webhook** — provider acceptance is the claim.

## 6. Cost — revised down, and what a budget does

**[CONFIRMED]** A Google Cloud budget **notifies and stops nothing**. There is no
hard spending cap. **[CONFIRMED]** a £50/month alert already exists on
`accqui-rewards-staging` at 50/80/100%.

**[ESTIMATE]** Incremental monthly cost of adding Events to that project:

| Item | Estimate | Basis |
| --- | --- | --- |
| Cloud Run, 3 new services | £4–12 | Scale-to-zero; the worker's tick dominates; `--max-instances=2` each |
| Cloud SQL | £1–4, **not zero** | One more database on an existing instance: storage and connections. **[UNKNOWN]** whether headroom exists — §4.5. A tier bump, if needed, is £20+ and is **not** in this figure |
| Cloud Build | £0–3 | A handful of image builds |
| Logging + monitoring | £0–5 | Ingestion beyond the free 50 GiB |
| GCS storage, operations, egress | £1–3 | Under 1 GB, staging traffic |
| Secret Manager, Identity Platform | < £1 | 6 secrets, 2 accounts |
| **Load balancer / IAP** | **£0** | **Removed** — option R reuses the existing public-with-app-auth pattern |
| **Total** | **£6–28/month** | |

**Recommendation: raise the existing `accqui-rewards-staging` alert from £50 to
£75/month**, keeping 50/80/100%. That covers the current Rewards staging spend
plus this, and needs no new budget object. It remains an **alert**.

**Manual stop, the only reliable one:**

1. `gcloud run services delete` the three new services — compute stops at once.
2. Drop `events_stg`; revoke the instance grants.
3. Delete the artwork bucket and contents.
4. Destroy the new secrets; delete the new service accounts.
5. Delete the Stripe test webhook; delete the two test accounts.

With no load balancer there is no hourly charge to forget about, which was the
previous draft's main cleanup trap.

## 7. Flags, and the three gates

| Flag | Value | Scope |
| --- | --- | --- |
| `EVENTS_PREVIEW_ENABLED` | `true` | staging web only |
| `EVENTS_MEMBER_AUTH` / `EVENTS_STAFF_ADMIN` / `EVENTS_EVENT_STAFF_AUTH` | `rewards` / `session` / `session` | staging Events only |
| `EVENTS_ARTWORK_STORE` | `gcs` | staging web only |
| `EVENTS_MAIL_ENABLED` | `true` | staging web only |
| `EVENTS_MAIL_TRANSPORT` | `website` | staging Events + worker |
| `EVENTS_MAIL_ENVIRONMENT_LABEL` | **unset**, `[TEST] ` kept | staging web |
| `EVENTS_POINTS_SERVICE_ENABLED` | `true` | staging Rewards only |
| `IDENTITY_PLATFORM_TENANT_ID` | **unset** = enforced project-level (PR #12) | staging Rewards |
| `STRIPE_WEBHOOK_SECRET` | from the staging endpoint | staging Events + worker |
| `EVENTS_DEV_*`, `EVENTS_ALLOW_LIVE_STRIPE_KEY` | **unset everywhere** | — |

Three gates: the **project boundary** (the 302 are in a different project),
the **application login** (two synthetic accounts), and **Events grants** (what
you may administer).

## 8. Hosted tests

As listed before — sign-in; book and pay in Stripe test mode; one `[TEST] `
ticket email reaching `ACCEPTED` with a provider id and a matching `email_sends`
row, plus a second run answering `already_delivered`; the email's My tickets link
including the signed-out path; cross-account isolation; staff administration
granted and refused; artwork upload, customer display, public-read refusal and
failed replacement; scanner preparation and cross-event refusal; an identity
outage showing the retryable state with no sign-in loop.

Added by this pass:

10. **A bad Stripe signature is refused** by the service, and an unauthenticated
    request to `/v1/orders` and `/v1/staff/events` returns 401/403 — the
    protection under option R, demonstrated rather than assumed.
11. **A tenanted token is refused** by the Rewards verifier (PR #12).

## 9. Rollback

§6's stop procedure, in reverse dependency order. No migration is destructive and
none runs against an existing database. Nothing touches production, the platform
staging tenant, or the 302 accounts.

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

## 12. Approval request — final, pending two reads

**NOT YET ASKING TO PROVISION.** Two things must be read first, and neither is a
judgement call I can make for you.

### Still outstanding

1. **Cloud SQL capacity.** `gcloud` is absent and there is no credential on this
   machine — §4.7. Install steps are there, separately; the three read-only
   commands are in §4.5. I will read tier, storage headroom and `num_backends`
   from their output before anything is created.
2. **Current staging spend.** £6–28/month is **incremental only**; what
   `accqui-rewards-staging` already costs is unrecorded, so the total is unknown
   and the existing £50 alert should be read, not raised blind.

### What the plan would then be

| | |
| --- | --- |
| **Create** | 3 Cloud Run services (`accqui-web-events-stg`, `accqui-events-api-stg`, `accqui-events-worker-stg`); 3 service accounts; database `events_stg` on the existing instance; bucket `accqui-events-artwork-stg`; ~6 Secret Manager secrets; **2 synthetic Identity Platform accounts in `accqui-rewards-staging`**; 1 Stripe **test-mode** webhook |
| **IAM added** | `cloudsql.client` + `cloudsql.instanceUser` for the 2 new SAs (instance-level — see §4.6); `objectCreator` + `objectViewer` on the new bucket only; `serviceAccountTokenCreator` on the web SA over **itself** |
| **IAM NOT touched** | **The Rewards service's policy — not replaced, not added to, not removed from.** Existing clients, the mobile app included, keep working. Service identity is verified at the application layer, not by Cloud Run IAM |
| **Configuration on staging Rewards** | `EVENTS_POINTS_SERVICE_ENABLED`, **and both** `EVENTS_POINTS_API_SERVICE_ACCOUNT` **and** `EVENTS_POINTS_WORKER_SERVICE_ACCOUNT` — the service refuses to boot with one and not the other |
| **Database isolation** | `REVOKE CONNECT ON DATABASE accqui` from both new principals, so the Events test system cannot reach the staging ledger database at all; `GRANT CONNECT` on `events_stg` only |
| **Untouched** | Production anything; `accqui-platform-staging`; the platform staging tenant and its **302 imported accounts — a different Google Cloud project**; the production Rewards ledger; existing budgets |
| **Cost** | **[ESTIMATE]** £6–28/month **incremental**. Total **[UNKNOWN]** until the billing read |

**Authentication, stated once:** `Authorization` carries the calling service's
Google OIDC token from the metadata server — no key anywhere.
`X-Accqui-Member-Authorization` carries the customer's session, on `reserve`
alone. Every route on every externally reachable surface requires one of:
a member session, a staff grant, a per-event grant, a device credential, or a
Stripe signature — except health, the published catalogue and public
verification keys, which return nothing private (§4.7 Correction E).

**CI:** both candidate commits currently have **no CI evidence** — GitHub Actions
is blocked account-wide on billing. Once you have cleared that, I will rerun CI
on `571489d` and `c85562e` and report the result **before** calling either green.

Reply with the two reads and I will bring back a provisioning request with real
numbers in it.
