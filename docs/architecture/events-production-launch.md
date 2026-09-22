# Events: production launch checklist (selling real tickets on accqui.com)

Status as of 22 September 2026. Built from the code at `claude/events-staging-deploy` (`b2bcdaf` and later)
and a read-only inventory of `accqui-rewards-production` and `accqui-rewards-staging`. Nothing here has been
deployed to production, no live payment has been taken, and nothing has been merged to `main`.

Each item has one tag:
- **VERIFIED**: checked in code or in live infrastructure (read-only).
- **TASK**: configuration or deployment work, with nothing left to decide.
- **DEFECT-FIXED**: a code defect, fixed on the branch and tested (not yet merged or deployed).
- **DEFECT-OPEN**: a code defect, still open.
- **NEED**: information or a decision from the owner.

## 0. What production has today (read-only inventory)

| | Production (`accqui-rewards-production`) | Staging (`accqui-rewards-staging`), the template |
|---|---|---|
| Events API (Cloud Run) | **none** | `accqui-events-api-stg`: public ingress, invoker IAM disabled, the app authenticates every call |
| Events worker | **none** | Cloud Run job `accqui-events-worker-stg` (`node src/worker.js`, `EVENTS_WORKER_ONCE=true`), run every 5 min by Scheduler `accqui-events-worker-drain-stg` |
| Events database | **none** | database `events_stg` on the Rewards Cloud SQL instance; login users `events_api` / `events_worker` |
| Cloud SQL instance to host it | `accqui-rewards-production`: Postgres 16, REGIONAL, backups and point-in-time recovery on | — |
| Stripe, signing key, mail tokens | **none** | secrets `events-stripe-*`, `events-ticket-signing-key-stg`, `events-mail-internal-token`, `events-contact-assertion-token` |
| Rewards API | `accqui-rewards-api-production`, 16 Sep build, **no Events routes** (`/v1/service/events/*` returns an Express 404), no `EVENTS_POINTS_*` settings | shared staging service; currently regressed (see handoff) |
| Web | `accqui-web-production`, 16 Sep build (Cloud Build `3f26588f`); Resend key and sender already configured | `accqui-web-events-stg` |
| Monitoring | uptime checks exist for the production Rewards API and production web | none for Events |

## 1. Production Events service and database

| # | Item | Tag |
|---|---|---|
| 1.1 | Service image: `services/events-ticketing/Dockerfile` bakes `NODE_ENV=production`. With `NODE_ENV=production`, every `EVENTS_DEV_*` seam either throws or is ignored. | VERIFIED |
| 1.2 | Create database `events_prod` on `accqui-rewards-production`, with owner, `events_api` and `events_worker` logins, the same way as staging. Passwords go in Secret Manager. | TASK |
| 1.3 | Run migrations 001–016 from a one-shot job as the owner. 016 is the production trust domain; it is forward-only once PRODUCTION tickets exist. | TASK |
| 1.4 | Deploy the Cloud Run service `accqui-events-api-prd` with the staging model (public ingress, invoker IAM disabled). The Stripe webhook needs a public endpoint anyway, and every route authenticates itself (customer session, scanner credential, staff session, Stripe signature). | TASK, and NEED: confirm you accept this model (it is staging's) |
| 1.5 | Deploy the Cloud Run job `accqui-events-worker-prd` plus a 5-minute Scheduler, copying staging. | TASK |
| 1.6 | Runtime settings: `DATABASE_URL`, `EVENTS_REWARDS_API_BASE_URL` and `EVENTS_REWARDS_SERVICE_AUDIENCE` (the production Rewards origin), `EVENTS_TICKET_ISSUANCE=true`, `EVENTS_TICKET_SIGNING_KEY` (secret), `EVENTS_TICKET_TRUST_DOMAIN=PRODUCTION`, `EVENTS_WEBSITE_BASE_URL=https://accqui.com`, `EVENTS_MAIL_TRANSPORT=website`, `EVENTS_MAIL_ENDPOINT=https://accqui.com/api/internal/events-ticket-delivery`, `EVENTS_MAIL_INTERNAL_TOKEN` and `EVENTS_CONTACT_ASSERTION_TOKEN` (secrets), and the Stripe settings (§4). | TASK |
| 1.7 | Production previously refused to start in several ways. Now fixed: it refuses to run without `EVENTS_WEBSITE_BASE_URL` (the ticket email would have linked to localhost), without the Rewards audience, or with static Rewards tokens. | DEFECT-FIXED |
| 1.7a | Production preflight: `node src/preflight.js` runs inside the real container and reports, by setting name only, whether the configuration is runnable and whether it is sale-ready. The committed release files (`deploy/production/events/`) are checked by the same preflight in tests. | DEFECT-FIXED (new check, tested) |
| 1.8 | First event administrator: `scripts/grant-administration.mjs` with direct database access (once). | TASK, and NEED: which Accqui account administers events |

## 2. Existing customer identity and Rewards continuity

| # | Item | Tag |
|---|---|---|
| 2.1 | How a buyer is identified: website Supabase session → Events → Rewards `POST /v1/service/events/members/resolve` → `accqui:<member>`. Staff and door sign-in use the same path. There is no second way to identify a customer. | VERIFIED |
| 2.2 | **Production Rewards does not have the Events routes.** Every Events buyer and staff member depends on them, even for a card-only sale. Deploy the Rewards Events line (accqui-mobile #19) to production. | TASK (release step P2) |
| 2.3 | Rewards `deploy.sh` aborted with Events enabled (an undefined variable under `set -u`), and it rendered an API allow-list that would have refused the Events service. Cloud Build also never passed the Events settings. | DEFECT-FIXED (accqui-mobile `e37c4f9`) |
| 2.4 | Production Rewards settings: `EVENTS_POINTS_SERVICE_ENABLED=true`; `EVENTS_POINTS_API_SERVICE_ACCOUNT` / `_WORKER_` set to the two Events service accounts (added to the allow-list automatically). The migration job must run with #19's image, which re-applies the grants for the points tables. Migrations 015 and 016 are already in Rewards `main`. | TASK |
| 2.5 | The `events` write capability is needed to **spend points** (reserve). Points stay in the agreed product, so the release includes it (bundle P2). | VERIFIED |
| 2.6 | Rewards creates a member record the first time a signed-in customer uses a Rewards page (`/v1/points/balance`). Events only looks one up. A customer whose first page was an event could reach Events first and get a misleading 503. **Fixed:** the website makes that same Rewards call before its first Events call in each request; if the record is still missing, Events answers an honest 409 `account_setup_required`. There is no second balance and no email linking. | DEFECT-FIXED (tested); canary C2 confirms it against production |
| 2.6a | **Production Rewards has never accepted an accqui.com sign-in.** `SUPABASE_AUTH_PROJECT_URL` and its key are empty on all three production revisions (read-only, 22 Sep). Until bundle P2 sets them, no website buyer can be identified. Setting them also turns on Rewards identity for the existing `/app` pages. | VERIFIED (config); TASK (P2) |
| 2.7 | App (Firebase) and web (Supabase) sign-ins are separate Rewards members (ID-01). Because production Rewards has never accepted a web sign-in, **no web customer can hold points in production yet**. Existing balances belong to app members, and a web buyer starts at 0. So points at launch means a points option nobody can use until either (a) web members earn points, or (b) verified identity linking (ID-01) exists. Linking by email would be unverified, and is not done. | DEFECT-OPEN (product-level); inference from config, not from production data. NEED: decision 3 |

## 3. Production QR signing and scanner

| # | Item | Tag |
|---|---|---|
| 3.1 | The service could only sign DEVELOPMENT tickets, the database only stored DEVELOPMENT, and a production-built scanner correctly refuses DEVELOPMENT. **No ticket sold in production could have got anyone in.** | DEFECT-FIXED (`196ee5c`, migration 016). Tested end to end in code: the deployed production signer, then a pack, then a production-built scanner installs it, admits once, and refuses the duplicate. |
| 3.2 | Generate a new P-256 signing key for production and store it as a Secret Manager secret, e.g. `events-ticket-signing-key-prd`. It is never the staging key. | TASK |
| 3.3 | Production scanner build: leave `NEXT_PUBLIC_EVENTS_SCANNER_TRUST_DOMAIN` unset, so the scanner expects PRODUCTION. | VERIFIED |
| 3.4 | Scanner timing: production now accepts `EVENTS_SCANNER_TIMING=production` and **refuses to start** unless all three values are set. | DEFECT-FIXED; **NEED: the three values** (§8) |
| 3.5 | Staff door identity: website `EVENTS_EVENT_STAFF_AUTH=session`, plus a per-event SCANNER_OPERATOR / EVENT_MANAGER grant for each door person. | TASK, and NEED: who works the door |
| 3.6 | Tested on staging with the real iPhone: install, offline admission, duplicate refusal, sync and handover. It has **not** been tested on the production build and domain. | TASK: canary check C4 |

## 4. Live Stripe

| # | Item | Tag |
|---|---|---|
| 4.1 | The integration exists (in-page Stripe Elements, card only, GBP, automatic capture, idempotent), and was verified in test mode only. | VERIFIED (test mode) |
| 4.2 | A live key is refused unless `EVENTS_ALLOW_LIVE_STRIPE_KEY=true`. `rk_live_` keys are now treated as live too. | DEFECT-FIXED |
| 4.3 | Docker builds never received `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`, so the payment form could not appear on accqui.com. | DEFECT-FIXED (`b2bcdaf`); TASK: pass `_STRIPE_PUBLISHABLE_KEY=pk_live_…` to the production web build |
| 4.4 | In the **live** Stripe account, create a webhook for `https://<events-api-prd>/v1/payments/webhook` with events `payment_intent.succeeded`, `.processing`, `.payment_failed`, `.canceled`, `charge.refunded`, `refund.*`, `charge.dispute.*`. Store its signing secret. | TASK (in your Stripe dashboard); NEED: live account access |
| 4.5 | `EVENTS_PAYMENT_MINIMUM_PENCE` defaults to the development placeholder of 30. | NEED: the minimum card amount, and whether a points-only (zero-card) order is allowed |
| 4.6 | Real Stripe **test-mode** evidence from 16 Sep (`docs/LOCAL_STRIPE_HANDOFF.md` §15): decline then retry on the same intent; 3-D Secure abandoned (refused release, then cancelled, 0 charges) and completed in a browser (settled once); browser closed before confirmation; duplicate and late webhooks; worker crash; Rewards outage after payment; both cancellation races. The payment flow has not changed since, only the live-key guard. **Live mode is untested** by definition. | VERIFIED (test mode); canary C3 is the first live evidence |

## 5. Ticket email

| # | Item | Tag |
|---|---|---|
| 5.1 | Path: worker → website `/api/internal/events-ticket-delivery` → Resend, template `events-tickets`, with the suppression list enforced. Production web already has `RESEND_API_KEY` and `RESEND_FROM_EMAIL`. | VERIFIED (code and secret names) |
| 5.2 | Web settings: `EVENTS_MAIL_ENABLED=true`, plus `EVENTS_MAIL_INTERNAL_TOKEN` and `EVENTS_CONTACT_ASSERTION_TOKEN` (the same values as the service). The subject is now unmarked only on the live site **and** when every ticket is PRODUCTION, with no empty-string setting needed. The email time is now on the venue's clock (it was UTC, so a summer 19:00 read 18:00 GMT). | TASK; label and time DEFECT-FIXED |
| 5.3 | Set `EVENTS_MAIL_IDEMPOTENCY_WINDOW_SECONDS` to Resend's documented window. At 0, any unknown send outcome is escalated immediately. | TASK |
| 5.4 | Never sent from a hosted environment: staging has `EVENTS_MAIL_ENABLED=false`, and delivery has only been captured locally. | TASK: canary check C3 (one real email to you) |
| 5.5 | The delivery-email retention period is not in the `/privacy` notice (`DECISIONS.md`). | NEED: retention period and privacy wording |

## 6. Your real event

| # | Item | Tag |
|---|---|---|
| 6.1 | Created through the staff administration screens: draft → publish. Artwork is optional; without a bucket the page uses a gradient. | TASK |
| 6.2 | NEED: title, venue name and address, start and end times (Europe/London), capacity (allocation), card price, and whether points apply (minimum card amount), entry conditions and description, and the date sales close. | NEED |
| 6.3 | NEED: the refund and cancellation terms shown to buyers. The service has no refund feature, by decision. Buyers are told to email ola@accqui.com. | NEED |
| 6.4 | Artwork bucket (optional): `EVENTS_ARTWORK_STORE=gcs` plus a bucket and IAM for the web runtime. | TASK (optional) |

## 7. Recovery, monitoring and manual door procedures

| # | Item | Tag |
|---|---|---|
| 7.1 | Recovery routes already exist: overdue orders, "attention" (payment/fulfilment/refund escalations), outbox drain and retry, settle, cancel attempt, release. | VERIFIED |
| 7.2 | Nothing notified anyone. **Now:** every 5-minute worker pass logs one ERROR line, `events attention required` (counts only), while the attention list is non-empty. `deploy/production/events/monitoring-attention-alert.json` alerts on it at most hourly, and `monitoring-readiness-alert.json` alerts when the API's readiness uptime check fails. Proven locally: a worker pass over a database with abandoned items logged the line. Nothing is created in Cloud Monitoring until P1. | DEFECT-FIXED (signal); TASK (create policies); NEED: the notification email |
| 7.3 | A named person checks the staff "attention" list at least daily during sales and on the day. | NEED: who |
| 7.4 | Refunded ticket at the door: see procedure D1 below. **This is not a feature**: a refund changes nothing in the ticket or the pack. | TASK (adopt D1); NEED: approve D1 |
| 7.5 | Lost or dead scanner: the existing rule (operating policies §2.2) stands. See D2. | VERIFIED rule; NEED: the paper fallback in D2 |

### D1. Refund issued after tickets exist (draft for approval; manual, not a feature)
1. A refund is made **only in the Stripe dashboard**, by the owner. It appears in the staff "attention" list
   as an escalated refund, and now triggers the attention alert.
2. The owner looks up the order in staff administration → Orders, notes each ticket **reference**
   (`ABCDE-12345`), and adds it to the event's **do-not-admit list**.
3. **After the final pack is prepared, no refunds until after doors**, unless the reference is phoned through
   to the door.
4. At the door, each green ADMIT shows the ticket reference. If the reference is on the list, the door
   person refuses entry and records it.

### D2. Scanner lost, broken or unsynchronised at the door: a DECISION, not a procedure yet
The scanner is the event's **single admission authority**, and an offline phone keeps that authority
until its pack expires. The server cannot revoke it remotely. The existing rule (operating policies §2.2)
is: pause digital admission and escalate, with no takeover.

**A printed list is not a safe replacement while the lost phone may still be admitting.** The same ticket
could be admitted twice, once on the phone and once on paper, and neither side would know.

**NEED:** choose one for the lost-phone case, before launch.
- **(a) Keep the rule:** admission pauses until the phone is recovered and completes its handover. There is
  no second authority, but the door may stay closed for as long as that takes.
- **(b) Accept a paper fallback** from a list printed when the final pack was prepared, knowing that
  duplicate entry is possible until the lost pack expires. A documented, owner-accepted risk; the system is
  unchanged.

## 8. Decisions needed from you (bundle A: one list)

1. **Scanner timing values:** checkout window, earliest pack preparation, and pack grace after the event
   ends. The preflight refuses production until all three are set.
2. **Minimum card amount** (`EVENTS_PAYMENT_MINIMUM_PENCE`), and whether a points-only order with no card
   payment is allowed.
3. **Points at launch (ID-01):** web buyers start at 0 points in production, and app balances cannot be spent on the web until verified linking exists. Choose: launch with the points option available but effectively unused, or hold launch for ID-01. Card-only is not assumed either way.
4. **Lost scanner:** (a) or (b) in D2. Also approve D1.
5. **The public Events API model** (staging's: `--no-invoker-iam-check`, every route authenticates itself).
6. **Soft launch:** bundle C publishes to anyone who finds the event (there is no buyer allow-list).
7. **Your event:** title, venue and address, start and end times, capacity, price, points price, entry
   conditions, sales close time, and the refund terms shown to buyers. Also how long buyers' email
   addresses are kept, for the privacy notice.
8. **People:** events administrator (first grant), door staff, who receives alerts (notification email),
   and who works the attention list.
9. **Deferred gates:** hosted CI (GitHub billing) and Netlify publishing. These are account access, not code.

## 9. Canary checks after deployment (before announcing)

- **C1:** smoke checks pass: Rewards `/health/deployment-contract?require=…,events`, Events `/health/ready`, the keys endpoint returns `trustDomain: PRODUCTION`, and the preflight exits 0.
- **C2:** a fresh customer account that has never opened `/app` reaches checkout (member record present).
- **C3:** one **real** low-value purchase by you with a live card, then one declined card. Expect: order PAID, tickets issued with `ACQT1.PRD`, the email arrives without `[TEST] `, and My tickets shows them without test wording. Then the refund procedure D1, rehearsed on that order.
- **C4:** the production scanner on the real phone: pair, pack, admit your canary ticket, refuse the duplicate, offline reopen, sync, handover.

## 10. Release

The exact commands are in `deploy/production/events/RELEASE.md`. The files it uses:
- `api.dark.env.yaml`, `worker.dark.env.yaml`, `live.env.yaml` and `web.events.env.yaml`
- `secrets.txt`
- the two monitoring policies

Each file is checked by `test/production-release-config.test.js`.

| Bundle | What changes | Chargeable | Sells? |
|---|---|---|---|
| Gate | CI green, Netlify decided (deferred; owner's accounts) | — | — |
| M | Merge accqui-mobile #22 → #19, then accqui-talentos #87 | no | no |
| P1 | Events service accounts, secrets, `events_prod` database, migrations 001–016, API, worker job and Scheduler, preflight (expect exit 2), uptime check and two alert policies | **yes** | no |
| P2 | Production Rewards from #19, with the Events line, `events` capability and allow-listed Events accounts. Diff the live service first. | no new resources | no |
| P3 | Production web build with the live publishable key, and the Events settings. The surface stays off. | no new resources | no |
| L | Live Stripe webhook and secrets, the live flag, your decided values, preflight (expect exit 0), event as a draft | Stripe fees only when sales happen | no |
| C | Surface on, event published: an unannounced soft launch, open to anyone who finds it. Canary C1–C4. | — | **yes** |
| O | Announce | — | yes |

**Rollback: stop selling without stranding money** (RELEASE.md, "Rollback").
1. Close sales on the event. This is server-side: new reservations are refused by the service itself.
2. Keep the API, the worker and the live Stripe settings running until webhooks, issuance, delivery and the
   attention list have drained. Removing the live key would stop the service starting, and strand paid orders.
3. Only then hide the pages. Turning the website flag off alone is not a rollback.
