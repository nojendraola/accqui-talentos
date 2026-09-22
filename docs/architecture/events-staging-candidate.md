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

## 11b. READ-ONLY INSPECTION PERFORMED — 20 September 2026

Signed in as `ola@accqui.com` in the isolated configuration `accqui-events-readonly`;
`default` restored as active afterwards, still with no account and no project, and **no
application-default credentials were written**.

### [CONFIRMED — read from the live project]

| Resource | Finding |
| --- | --- |
| Cloud SQL instance | `accqui-rewards-staging`, `europe-west2`, **RUNNABLE** |
| **Engine** | **PostgreSQL 16** — *not* 17. The PG17 reference in `gcp-waitlist-runtime.md` is a different instance (`accqui-platform-staging`) |
| **Tier** | **`db-f1-micro`** — shared-core, ~0.6 GB RAM |
| Storage | **10 GB PD_SSD**, `storageAutoResize: true`, **limit `0` = unlimited** |
| Availability | `ZONAL` (no HA). Backups **on**, PITR **on**, deletion protection **on** |
| **Network** | **`ipv4Enabled: true` (public IP)** and **`requireSsl: false`** — *not* the private-IP/IAM-auth posture recorded for the other instance |
| **Database users** | `accqui_api`, `accqui_worker`, `postgres` — **all `BUILT_IN`**, i.e. password auth. **No IAM database authentication on this instance** |
| Databases | `postgres`, `accqui`. **Two.** No rehearsal database here |
| `databaseFlags` | **none set** |
| **Live connections** | **0–2 current, max 2 over six hours.** Two series, latest `0` and `2` |
| Cloud Run | `accqui-rewards-api-staging` and `accqui-rewards-worker-staging`, `europe-west2` |
| API shape | **1 vCPU, 512 MiB, `minScale: 1`** — it does **not** scale to zero — `maxScale: 20`, Cloud SQL attached |
| **Invoker** | **`run.googleapis.com/invoker-iam-disabled = true`**, ingress `all`. Verified live: `/health/live` answers **200 unauthenticated**; the worker answers 404 (reached the app, no such route) |
| Service IAM | one binding only: `run.invoker` → `accqui-rw-schedule-staging@…`. No `allUsers` anywhere, at service or project level |
| Buckets | **one**: `accqui-rewards-staging_cloudbuild`, located **US**. No artwork-shaped bucket exists |
| Billing | account `0178F2-D1D1E4-E8580F`, enabled |
| **Budget** | **"Accqui Rewards Staging £50"**, GBP 50, monthly, project `872601241637`, thresholds **50 / 80 / 100 %** on `CURRENT_SPEND` |
| Identity Platform | `identitytoolkit.googleapis.com` **enabled** |

### Access restrictions found — reported, not worked around

1. **Identity Platform tenants could not be listed.** The REST call returned
   `PERMISSION_DENIED`, and the message is about a **quota project for ADC**, not a missing
   role. Resolving it means configuring application-default credentials, which is outside
   what was approved. **So whether this project contains tenants, and how many users, is
   [UNVERIFIED].** `gcloud` has no `identity-platform` command group to do it with user
   credentials.
2. **Month-to-date spend could not be read.** `gcloud beta` is not installed, and — checked —
   **there is no BigQuery dataset in the project**, so no billing export exists to query.
   Current spend is only available from the Cloud Billing **Reports** page in the console.
   This is a missing export, not a missing permission.

### What the numbers change

**The capacity question is answered, and the answer is "tight but fine".**
`db-f1-micro` has a Cloud SQL default `max_connections` of **25**
*[DOCUMENTED DEFAULT — no flag is set on this instance, but the value itself was not read]*.
Measured usage is **0–2**. The Events API and worker cap at **five connections each**, so
the worst case is **~12 of 25**. That fits, with room — but on a shared-core instance it is
worth saying plainly that this is a 25-connection box, not a large one.

**Three documented claims were wrong and are corrected here:** the engine is 16 not 17, the
instance is **public-IP with SSL not required** rather than private-IP, and it uses
**built-in password users, not IAM database authentication**. Those all came from
`gcp-waitlist-runtime.md`, which describes `accqui-platform-staging`. Reusing this instance
means accepting *its* posture, not the other one's.

**`invoker-iam-disabled = true` settles the IAM question empirically.** The Rewards service
authenticates in the application and Cloud Run performs no invoker check at all. Adding
`run.invoker` bindings would be meaningless, and switching the service to IAM-enforced would
break every existing client. **Its configuration is not to be touched.**

**`minScale: 1` means the project already has an always-on service**, which is the main
reason its current spend is not near zero — and the reason the £50 alert exists.

## 11c. Implementation details, settled against measurement — 20 September

### 1. Database isolation — my previous proposal was INSUFFICIENT, proved

Run on local **PostgreSQL 16.15**, the same major version as the staging instance.

A fresh database has `datacl = NULL`, which means **PUBLIC holds CONNECT**. A user granted
nothing at all connects successfully. And `REVOKE CONNECT ON DATABASE … FROM <user>` — what
the previous plan proposed — **changes nothing**:

```
after REVOKE … FROM iso_events:  datacl = {=Tc/owner, owner=CTc/owner}
iso_events -> STILL CONNECTED          ← 'c' for PUBLIC is still there
```

The privilege comes from PUBLIC, so revoking it from the user is a no-op. What works:

```
REVOKE CONNECT ON DATABASE … FROM PUBLIC;
GRANT  CONNECT ON DATABASE … TO <the users that should have it>;
→ datacl = {=T/owner, owner=CTc/owner, iso_rewards=c/owner}
iso_rewards -> reads its row      iso_events  -> cannot connect at all
```

**What a connected-but-ungranted user can actually do**, also measured:

| Attempt | Result |
| --- | --- |
| `SELECT` from a table it was not granted | **permission denied** |
| `CREATE TABLE` in `public` | **permission denied** (PG15+ removed PUBLIC's CREATE; `nspacl = {pg_database_owner=UC/…, =U/…}`) |
| List table **names** via the catalog | **allowed** — metadata is visible to any connected role |

**Smallest change that preserves existing Rewards access — two options:**

**Option A (recommended, zero risk to Rewards): do not touch `accqui` at all.**
Protect only the new database:

```sql
REVOKE CONNECT ON DATABASE events_stg FROM PUBLIC;
GRANT  CONNECT ON DATABASE events_stg TO events_api, events_worker;
```

The Events users could still *connect* to `accqui` — but can read nothing and create
nothing, proved above. Only table names are visible. Nothing about Rewards changes.

**Option B (stronger, small risk): also close `accqui`.**

```sql
REVOKE CONNECT ON DATABASE accqui FROM PUBLIC;
GRANT  CONNECT ON DATABASE accqui TO accqui_api, accqui_worker;
```

**This must not be run blind.** Anything currently relying on PUBLIC CONNECT — a migration
job, a console session, an operator — would stop working. It requires reading
`select datname, datacl from pg_database` and `\du` on the live instance **first**, which
needs a database credential I do not have. Offered, not assumed.

**Acceptance test, to run after either change:**

```sql
-- as events_api against accqui (Option B: must fail to connect;
--                               Option A: must connect and then fail every read)
SELECT count(*) FROM accqui.event_points_holds;   -- expect: permission denied
```

### 2. Connection budget — recalculated, and I under-counted before

**[UNCERTAIN, treated as such]** `max_connections` was **not read**. The `db-f1-micro`
documented default is 25, on ~0.6 GB RAM. Both the number and the memory are treated as
limits to stay well under, not as capacity to fill.

My earlier "~12 of 25" ignored `maxScale`. Corrected:

| Source | Worst case |
| --- | --- |
| Events API, `maxScale 2` × pool 5 | 10 |
| Events worker, `maxScale 2` × pool 5 | 10 |
| **Deployment overlap** (old + new revision both live) | **×2 → 40** |
| Migration job | +5 |
| Rewards API, `minScale 1`, `maxScale 20` × pool 5 | up to **100** theoretical; **measured 0–2** |

**40+ against an assumed 25 is not viable.** Conservative proposal:

| Setting | Value | Why |
| --- | --- | --- |
| Events API `maxScale` | **1** | Staging serves one tester |
| Events worker `maxScale` | **1** | It is a singleton drainer by design |
| Both pools (`PGPOOLMAX` / `max`) | **2** | 5 is the production default; staging needs two |
| Migration job pool | **1** | One-shot |
| Worst case including deployment overlap | **(1×2 + 1×2) × 2 + 1 = 9** | |

**9 on top of Rewards' measured 2–3 ≈ 12 of an assumed 25.** Headroom kept deliberately,
because the number is unverified and the box is small.

**Not proposed: raising `max_connections`.** On 0.6 GB RAM that trades connection errors for
OOM, and it is a change to a shared instance. If 9 proves too tight, the answer is a separate
micro instance for `events_stg` (**[ESTIMATE]** ~£8–10/month), not a bigger flag.

### 3. Encrypted database access — Cloud Run's Cloud SQL socket

**No public-IP connection, and no change to `requireSsl` on the shared instance.**

`--add-cloudsql-instances accqui-rewards-staging:europe-west2:accqui-rewards-staging` mounts
a Unix socket at `/cloudsql/<connection-name>`. Traffic goes over Google's internal encrypted
path, not the public IP, and the instance's `requireSsl: false` is irrelevant because no TCP
connection is made. The existing Rewards API already carries exactly this annotation
(`run.googleapis.com/cloudsql-instances`, read from the live service).

`DATABASE_URL=postgresql://events_api@/events_stg?host=/cloudsql/<connection-name>` — `pg`
connects over the socket, so **the Events service keeps its single runtime dependency**. The
`@google-cloud/cloud-sql-connector` package is deliberately not added.

**Not proposed:** changing `requireSsl`, adding authorised networks, or giving the Events
services a public database path.

### 4. Enabling Events requires DEPLOYING the candidate Rewards code

**[CONFIRMED]** The deployed staging image is source commit `686ed09` (12 September). It is
an ancestor of the candidate, and it contains **migrations only through 013** and **no Events
points code at all**. Setting `EVENTS_POINTS_SERVICE_ENABLED` on that image would enable
nothing — the routes do not exist.

**So: deploy `c85562e`, and apply migrations 014, 015, 016.**

| Step | Detail |
| --- | --- |
| Migrations | `014_partner_invitation_activation`, `015_event_points_holds`, `016_event_points_service_fencing`, through the existing `accqui-rewards-migrate-staging` job — checksum-recorded and proved idempotent on rerun |
| **Note** | **014 is a partner-invitation migration, unrelated to Events.** It comes along because it sits between 013 and 015. Worth knowing before approving |
| Deploy | `accqui-rewards-api-staging` and `-worker-staging` from the candidate image |
| **Rollback** | Redeploy revision **`accqui-rewards-api-staging-00003-c2k`** (and `-worker-staging-00003-7g4`). All three migrations are **additive** — new tables and constraints for Events only — so the previous image runs against them unchanged. Dropping them is optional, separate, and not required to roll back |
| Rollback trigger | Any Rewards regression; Events flags off first, image second |

### 5. Identity Platform — resolved with CLI credentials, no ADC

**The error was not a missing role and not a need for ADC.** Passing an explicit
`x-goog-user-project` header with the CLI access token resolves it:

```bash
curl -H "Authorization: Bearer $(gcloud auth print-access-token)" \
     -H "x-goog-user-project: accqui-rewards-staging" \
     https://identitytoolkit.googleapis.com/v2/projects/872601241637/config
```

**[CONFIRMED] results:**

| Question | Answer |
| --- | --- |
| Identity Platform configured here? | **Yes** — email sign-in enabled, password required |
| Tenants? | **None.** The v2 tenants endpoint returns 400 `INVALID_PROJECT_ID` while `/config` on the same project succeeds — multi-tenancy is not enabled |
| **How many accounts?** | **5** (`accounts:query`, count only — no user data was retrieved or printed) |

**Synthetic-account isolation is therefore confirmed by measurement, not by documentation:**
this project holds **5** accounts, not 302. The imported platform identities are not here.
Adding two takes it to seven, and **the five existing accounts are not to be touched**.

`gcloud` has no `identity-platform` command group, which is why the REST call is the
mechanism. No ADC was configured and none is needed.

## 11d. Live privilege inspection — BLOCKED, and exactly why

**No credential-free path to the live grants exists.** Checked, not assumed:

| Path | Result |
| --- | --- |
| `gcloud sql` query/execute/studio command | **does not exist** — no such command group |
| Cloud SQL Admin API `databases/accqui` | returns `charset, collation, etag, instance, kind, name, project, selfLink` — **no ACLs** |
| Cloud SQL Admin API `users` | returns exactly three logins: `accqui_api`, `accqui_worker`, `postgres`, all `BUILT_IN`. **No IAM database users exist** |

Database ACLs live in `pg_database.datacl`, which is only readable **from inside a
PostgreSQL session**. The three logins are password-authenticated and I hold no password.

### What I retract until that inspection happens

The local PostgreSQL 16.15 experiment proves the **mechanism** — that `REVOKE … FROM <user>`
is a no-op while PUBLIC holds CONNECT, and that a default database grants a connected role
no table access. **It proves nothing about `accqui`'s actual grants.**

So, explicitly withdrawn: **Option A is not "zero risk", and I cannot claim the Events users
would be unable to read Rewards data under it.** If `accqui` has ever been granted
`SELECT … TO PUBLIC`, or PUBLIC holds `USAGE` on its schema with table grants attached, a
connected Events user would read exactly as much as those grants allow. That is a question
about `accqui`, and it is unanswered.

**Option B is therefore the preferred design** — deny CONNECT at the database boundary so
the question stops mattering — and it **cannot be prepared safely without the real ACLs**,
because revoking from PUBLIC breaks every client that currently depends on PUBLIC rather
than on a named grant.

### The exact requirement, with no secret in it

Someone holding a database credential — through **Cloud SQL Studio** in the console, or the
Cloud SQL Auth Proxy with a password they already have — runs these **read-only** queries
against `accqui` and pastes the output. The output contains role names and ACL strings; it
contains **no passwords and no customer data**.

```sql
-- 1. Database-level ACLs. The whole Option B question.
SELECT datname, datacl FROM pg_database ORDER BY datname;

-- 2. Every role, its attributes and its memberships.
SELECT r.rolname, r.rolcanlogin, r.rolsuper, r.rolcreatedb, r.rolcreaterole,
       ARRAY(SELECT b.rolname FROM pg_auth_members m
             JOIN pg_roles b ON b.oid = m.roleid WHERE m.member = r.oid) AS member_of
FROM pg_roles r WHERE r.rolname NOT LIKE 'pg\_%' ORDER BY r.rolname;

-- 3. Known clients: who is actually connecting, and as what.
SELECT usename, application_name, client_addr, count(*)
FROM pg_stat_activity WHERE datname = 'accqui' GROUP BY 1,2,3 ORDER BY 4 DESC;

-- 4. Schema ACLs, and any table privileges held by PUBLIC.
SELECT nspname, nspacl FROM pg_namespace WHERE nspname NOT LIKE 'pg\_%';
SELECT table_schema, table_name, privilege_type
FROM information_schema.role_table_grants WHERE grantee = 'PUBLIC' LIMIT 50;
```

**I am not asking for a credential, and not asking for a grant.** Query 3 matters as much as
query 1: *"preserve every legitimate current client"* cannot be satisfied by assuming the
clients are `accqui_api` and `accqui_worker`. The migration job, any operational session and
anything else that connects will show up there, and each needs an explicit `GRANT CONNECT`
before PUBLIC is revoked.

**Option B, to be finalised once that output exists:**

```sql
BEGIN;
REVOKE CONNECT ON DATABASE accqui FROM PUBLIC;
GRANT  CONNECT ON DATABASE accqui TO accqui_api, accqui_worker /*, + every client query 3 reveals */;
COMMIT;
-- rollback, if a client was missed: GRANT CONNECT ON DATABASE accqui TO PUBLIC;
```

Existing sessions are unaffected by a CONNECT revoke — it applies to **new** connections —
so the failure mode is a later reconnect, not an instant outage. That is also why it should
be applied when someone is watching.

## 12. Execution plan — final

### 12.1 Create

| Resource | Detail |
| --- | --- |
| Cloud Run ×3 | `accqui-web-events-stg`, `accqui-events-api-stg`, `accqui-events-worker-stg`. **`minScale: 0`, `maxScale: 1`**, 1 vCPU / 512 MiB. Each with `--add-cloudsql-instances accqui-rewards-staging:europe-west2:accqui-rewards-staging` |
| Service accounts ×3 | one per service |
| Database | **`events_stg`** on the existing instance |
| Database logins ×2 | built-in `events_api`, `events_worker`; passwords generated into Secret Manager, never printed |
| Bucket | `accqui-events-artwork-stg`, **`europe-west2`**, PAP enforced, UBLA enabled, versioned, 30-day noncurrent lifecycle |
| Secrets | ~6, each exposed only to the service that needs it |
| Identity Platform | **2 synthetic accounts.** The project holds **5** today; those five are not read, modified or deleted, and the total becomes 7 |
| Stripe | 1 **test-mode** webhook endpoint |

### 12.2 Connectivity — managed encrypted socket, no public path

`--add-cloudsql-instances` mounts a Unix socket at `/cloudsql/<connection-name>`. Cloud Run
terminates the connection inside Google's network; the public IP is not used, and
`requireSsl: false` is irrelevant because **no TCP connection is made**. The existing Rewards
API already carries this annotation.

`DATABASE_URL=postgresql://events_api@/events_stg?host=/cloudsql/<connection-name>` — `pg`
speaks the socket directly, so the Events service keeps its **single runtime dependency** and
`@google-cloud/cloud-sql-connector` is not added. **No change to `requireSsl`, no authorised
networks, no public database path.**

### 12.3 Capacity — conservative, with the uncertainty named

| Setting | Value |
| --- | --- |
| `maxScale`, Events API and worker | **1** each |
| Connection pool, each service | **2** |
| Migration job pool | **1** |
| Worst case incl. deployment overlap | **(2 + 2) × 2 + 1 = 9** |

**[UNCERTAIN]** `max_connections` was **not read**; `db-f1-micro`'s documented default is 25
on ~0.6 GB RAM. Both are ceilings to stay well under, not capacity to fill. Measured Rewards
usage is **0–2**, but its API is `maxScale: 20` with a pool of 5, so its own theoretical
worst case exceeds the instance limit. **That is a pre-existing property of this instance,
not something this plan introduces** — and it is why Events is sized at 9, not 20.

**Raising `max_connections` is not proposed:** on 0.6 GB it trades connection errors for OOM
on a shared instance. If 9 proves tight, a separate micro instance (**[ESTIMATE]** ~£8–10/month)
is the answer, not a larger flag.

### 12.4 Rewards: deploy the candidate, and the 014–016 review

**[CONFIRMED]** The live image is source commit `686ed09` (12 September): migrations to
**013**, **no Events points code**. A flag change alone enables nothing.

| Migration | What it does | Touches existing data? |
| --- | --- | --- |
| **014** `partner_invitation_activation` | **Unrelated to Events.** Creates `accqui.partner_access_activations` + 2 indexes, and `ALTER TABLE accqui.partner_staff ADD COLUMN invitation_id uuid` (nullable) with a unique index on it | **Yes — one existing table.** Additive only: a nullable column, **zero** `INSERT`/`UPDATE`/`DELETE`, no backfill. The unique index tolerates many NULLs |
| **015** `event_points_holds` | Creates `event_points_holds`, `event_points_hold_events`, indexes, an append-only trigger | No — new tables only |
| **016** `event_points_service_fencing` | Adds `source_generation`, `settlement_ref`, a coherence constraint, and replaces the transition function — all on tables **015** created | No — Events-only |

**Compatibility:** 014 is the only one reaching an existing table, and it adds a nullable
column the deployed image never reads. **So the live image keeps running correctly after
014–016 are applied**, which is what makes an image-only rollback safe.

Applied through the existing `accqui-rewards-migrate-staging` job — checksum-recorded and
proved idempotent on rerun.

### 12.5 Rollback — drain first, so nothing is stranded

**Turning flags off with work in flight strands it.** An Events order holding points leaves a
Rewards hold in `held` that nothing will settle or release; a PAID order with tickets
unissued stops progressing. So the sequence is a **drain**, not a switch:

1. **Stop new work:** `maxScale: 0` on `accqui-web-events-stg`. Leave the Events API and
   worker running.
2. **Let outstanding work finish** — the worker settles, issues, delivers and releases
   expired reservations by itself.
3. **Verify drained** — all three must be zero:

```sql
SELECT count(*) FROM ticketing.orders WHERE status IN ('RESERVED','PENDING_PAYMENT');
SELECT count(*) FROM ticketing.outbox WHERE status <> 'DONE';
SELECT count(*) FROM accqui.event_points_holds WHERE status = 'held';
```

   Anything non-zero is settled or released deliberately — never by deleting rows.

4. **Then** unset `EVENTS_POINTS_SERVICE_ENABLED` and the two service-account variables.
5. **Then** redeploy `accqui-rewards-api-staging-00003-c2k` and `-worker-staging-00003-7g4`.
   Migrations stay applied and are harmless to that image (§12.4).
6. **Cleanup:** delete the three Events services, drop `events_stg`, delete the bucket and
   contents, destroy the six secrets, delete the three service accounts, delete the **two**
   synthetic identities (**the five existing are untouched**), delete the Stripe test webhook.

A Stripe test-mode payment stranded mid-flight costs nothing real, but it would leave a hold
against a synthetic member — the state the drain exists to avoid.

### 12.6 Cost

**Owner-supplied evidence, 1–19 September:** usage **£9.56**, savings **−£9.56**, net
**£0.00**. Month-to-date, **not a full-month forecast**, and the net is zero only because of
the savings line, which can change.

**[ESTIMATE]** incremental for §12.1: **£4–15/month** — all three services scale to zero and
storage stays under 1 GB. **The total remains an estimate; no complete month has been read.**

**The £50 budget is unchanged and no change is requested. It is a notification threshold: it
does not cover, cap or limit spending, and spending continues past it.** The one unbounded
item is `storageAutoResizeLimit: 0` — disk grows without limit and never shrinks.

### 12.7 The single remaining blocker

**The live `accqui` privilege inspection (§11d).** Option B cannot be written without it, and
Option A cannot be called safe without it either. It needs someone with a database credential
to run four read-only queries in Cloud SQL Studio and paste the output — no secret is
involved and no grant is requested.

Everything else in this plan is settled.
## 13. LIVE PRIVILEGE INSPECTION — done, and it changes the isolation decision

Performed 20 September through the **established migration access path**: the Cloud SQL Auth
Proxy authorised with a CLI OAuth token (no ADC written), connecting as `postgres` with the
password from `accqui-rewards-migration-db-staging` — the same secret and user the
`accqui-rewards-migrate-staging` job uses. **The credential was never printed, written to
disk, committed or reset**, and the proxy was stopped afterwards.

### Gate 4 — capacity, now measured rather than assumed

| | |
| --- | --- |
| `max_connections` | **25** — the documented default, now confirmed |
| `superuser_reserved_connections` | **3** → **22 usable** by ordinary roles |
| Connections in use at inspection | **10 total**, of which **only 1 was to `accqui`** (my own session). The rest are Cloud SQL's internal agents |

So roughly **9 baseline + 13 free**. My previous worst case of 9 would have taken it to the
ceiling. **Revised, more conservative limits:**

| Setting | Value | Worst case |
| --- | --- | --- |
| Events API | `maxScale 1`, pool **2** | 2 |
| Events worker | `maxScale 1`, pool **1** (it is a singleton drainer) | 1 |
| Deployment overlap | ×2 | 6 |
| Migration job | pool 1 | **7 total** |

**7 against 13 free.** Rewards' own API is `maxScale 20` × pool 5, so its theoretical
worst case already exceeds this instance — a pre-existing property, and the reason Events
takes as little as it can.

### The ACLs, and why Option B is now a RISK rather than a safeguard

```
accqui datacl = {=Tc/cloudsqlsuperuser, cloudsqlsuperuser=CTc/cloudsqlsuperuser}
                 ^^^ PUBLIC holds T (TEMP) and c (CONNECT)
```

**Every login role reaches `accqui` through PUBLIC.** `has_database_privilege` returns true
for all ten, and **only `cloudsqlsuperuser` has an explicit grant**. In particular:

| Role | How it gets CONNECT |
| --- | --- |
| `accqui_api`, `accqui_worker` | **PUBLIC only** — no explicit grant, no role membership |
| `cloudsqlobservability`, `cloudsqlreplica` | **PUBLIC only** — members of `pg_monitor`, not of `cloudsqlsuperuser` |
| `cloudsqlconnpooladmin` | **PUBLIC only** |
| `cloudsqladmin`, `cloudsqlagent`, `cloudsqlimportexport`, `postgres` | superuser or `cloudsqlsuperuser` membership |

So `REVOKE CONNECT ON DATABASE accqui FROM PUBLIC` — granting back only to `accqui_api` and
`accqui_worker`, as Option B was written — would **break three Google-managed agents** on a
shared instance. That is a concrete risk to an existing service, and it is why this is being
surfaced rather than executed.

### And the reason for Option B has been disproved

Option B existed because I could not rule out PUBLIC holding data access on `accqui`. Now
measured:

| Check | Result |
| --- | --- |
| Table privileges granted to `PUBLIC`, anywhere in `accqui` | **0** |
| Schema `accqui` ACL | `{postgres=UC/postgres, accqui_worker=U/postgres, accqui_api=U/postgres}` — **PUBLIC has no USAGE** |
| Schema `public` ACL | `{pg_database_owner=UC/…, =U/…, cloudsqlsuperuser=UC/…}` — PUBLIC has USAGE on the empty default schema only |
| What `accqui_api`/`accqui_worker` hold | SELECT on 36/13 tables, INSERT on 27/7, UPDATE on 19/5, DELETE on 7/0 — all explicit |

**A new `events_api` login connecting to `accqui` would have no USAGE on the schema the
ledger lives in and no privilege on any table.** It could enumerate catalog metadata and
nothing else. That is now verified, not assumed — which is what I was previously unable to
say.

### The two ways forward

**B-safe** — revoke PUBLIC and grant CONNECT explicitly to all six current dependents:

```sql
BEGIN;
REVOKE CONNECT ON DATABASE accqui FROM PUBLIC;
GRANT  CONNECT ON DATABASE accqui TO accqui_api, accqui_worker,
       cloudsqlobservability, cloudsqlreplica, cloudsqlconnpooladmin;
COMMIT;   -- rollback if anything breaks: GRANT CONNECT ON DATABASE accqui TO PUBLIC;
```

Closes the boundary. **Liability:** any agent Google adds to this managed instance later
will expect PUBLIC and will fail, and nothing will warn us.

**A-verified** — leave `accqui` untouched; isolate only the new database:

```sql
REVOKE CONNECT ON DATABASE events_stg FROM PUBLIC;
GRANT  CONNECT ON DATABASE events_stg TO events_api, events_worker;
```

Events can connect to `accqui` and read nothing — **now demonstrated**. No managed agent is
disturbed.

**Recommendation: A-verified for this staging window.** The benefit of B fell away when the
PUBLIC grants turned out to be empty, while its cost became a real risk to a managed service.
B-safe is written out above and remains available on request.

## 14. Decisions and the workflow investigation — 20 September

### 14.1 Isolation: A-verified, approved

`accqui`'s permissions and every Google-managed role are **left exactly as they are**. No
`REVOKE`, no `GRANT`, no membership change on that database.

Isolation for the new database only:

```sql
REVOKE CONNECT ON DATABASE events_stg FROM PUBLIC;
GRANT  CONNECT ON DATABASE events_stg TO events_api, events_worker;
```

**This is NOT connection-level isolation from `accqui`, and must not be described as such.**
The Events logins will be able to open a connection to `accqui` through PUBLIC, exactly as
every other role does. What is established — and will be re-verified with the real
credentials during execution — is that once connected they hold **no USAGE on the `accqui`
schema** and **no privilege on any table**, so no ledger row is readable or writable.

**Catalog metadata remains visible.** Any connected role can read `pg_catalog` and
`information_schema`: database names, schema names, table and column names, role names.
That is metadata, not data, and it is a deliberate acceptance rather than an oversight.

### 14.2 The queued workflows — root cause found, not assumed

Not runner capacity. Read from the API:

| Run | State |
| --- | --- |
| CI `…988` | `run_attempt: 3`, **2 jobs**, success |
| Container smoke `…983` | **`run_attempt: 1`, `jobs: 0`** |
| Staging gate `…996` | **`run_attempt: 1`, `jobs: 0`** |

Both stuck runs were created **during the billing block** and **never materialised a single
job**. `POST /runs/{id}/rerun` returns `{}` for them but cannot advance a run that has no
jobs to re-run — which is why they sat at attempt 1 while CI reached attempt 3. There is no
pending deployment, environment approval or concurrency group involved
(`pending_deployments: 0` on both).

**A fresh run was needed, without moving the pinned candidate `c85562e`:**

- **Staging gate** declares `workflow_dispatch`, so it was dispatched directly against
  `claude/rewards-identity-tenant-check`. → **success**.
- **Container smoke** has no dispatch trigger — only `push` with a `paths` filter. A first
  push to a brand-new branch produced **no diff base**, so the `backend/**` filter never
  evaluated and it did not fire. Pushing the parent `7cb5b83` to the temporary branch first
  and then `c85562e` gave the push a real diff, which matched the filter and started the
  workflow **on the identical commit**.

No check was bypassed, skipped or marked green by hand, and the candidate SHA is unchanged.
`claude/rewards-tenant-ci-rerun` is a scratch branch holding the same commit and is deleted
once the run reports.

### 14.3 Execution verification, with the real Events credentials

To be run after the database and logins exist, as `events_api` and `events_worker`:

```sql
-- 1. Intended operations in its own database
SELECT count(*) FROM ticketing.events;            -- expect: works
INSERT INTO ticketing.audit_events (...) ...;     -- expect: works for the API role

-- 2. Ledger data in accqui: unreadable and unwritable
\c accqui
SELECT count(*) FROM accqui.event_points_holds;   -- expect: permission denied for schema accqui
UPDATE accqui.members SET ...;                    -- expect: permission denied

-- 3. No bypass by membership or by a PUBLIC-executable privileged function
SELECT r.rolname FROM pg_auth_members m
  JOIN pg_roles r ON r.oid = m.roleid
 WHERE m.member = 'events_api'::regrole;          -- expect: zero rows
SELECT n.nspname, p.proname, p.prosecdef
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE p.prosecdef                                 -- SECURITY DEFINER
   AND has_function_privilege('public', p.oid, 'EXECUTE')
   AND n.nspname = 'accqui';                       -- expect: zero rows, or each one reviewed
```

Point 3 matters because a `SECURITY DEFINER` function owned by a privileged role and
executable by PUBLIC would hand exactly the access the schema grants withhold.
