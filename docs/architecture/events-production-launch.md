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
| 1.8 | First event administrator: `scripts/grant-administration.mjs` with direct database access (once). | TASK, and NEED: which Accqui account administers events |

## 2. Existing customer identity and Rewards continuity

| # | Item | Tag |
|---|---|---|
| 2.1 | How a buyer is identified: website Supabase session → Events → Rewards `POST /v1/service/events/members/resolve` → `accqui:<member>`. Staff and door sign-in use the same path. There is no second way to identify a customer. | VERIFIED |
| 2.2 | **Production Rewards does not have the Events routes.** Every Events buyer and staff member depends on them, even for a card-only sale. Deploy the Rewards Events line (accqui-mobile #19) to production. | TASK (release step P2) |
| 2.3 | Rewards `deploy.sh` aborted with Events enabled (an undefined variable under `set -u`), and it rendered an API allow-list that would have refused the Events service. Cloud Build also never passed the Events settings. | DEFECT-FIXED (accqui-mobile `e37c4f9`) |
| 2.4 | Production Rewards settings: `EVENTS_POINTS_SERVICE_ENABLED=true`; `EVENTS_POINTS_API_SERVICE_ACCOUNT` / `_WORKER_` set to the two Events service accounts (added to the allow-list automatically). The migration job must run with #19's image, which re-applies the grants for the points tables. Migrations 015 and 016 are already in Rewards `main`. | TASK |
| 2.5 | The `events` write capability is needed only to **spend points** (reserve). A card-only launch does not need it. | VERIFIED; NEED: points at launch, or card-only (§8) |
| 2.6 | Rewards creates a member record the first time a signed-in customer uses a Rewards page. Events only looks one up and never creates it (`account_setup_required`). A customer who has never opened `/app` must not be refused at checkout. | TASK: canary check C2 |
| 2.7 | App (Firebase) and web (Supabase) accounts are separate members (ID-01), so an app customer's points do not appear on the web. | DEFECT-OPEN (existing, product-level). Not a card-only blocker; with points, NEED: accept for launch |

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
| 4.6 | Declines and 3-D Secure were never exercised, even in test mode. | TASK: canary check C3 (one real low-value purchase), plus one declined card |

## 5. Ticket email

| # | Item | Tag |
|---|---|---|
| 5.1 | Path: worker → website `/api/internal/events-ticket-delivery` → Resend, template `events-tickets`, with the suppression list enforced. Production web already has `RESEND_API_KEY` and `RESEND_FROM_EMAIL`. | VERIFIED (code and secret names) |
| 5.2 | Web settings: `EVENTS_MAIL_ENABLED=true`, `EVENTS_MAIL_INTERNAL_TOKEN` and `EVENTS_CONTACT_ASSERTION_TOKEN` (the same values as the service), and **`EVENTS_MAIL_ENVIRONMENT_LABEL` set to an empty string**. Otherwise every subject starts with `[TEST] `. | TASK |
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
| 7.2 | **Nothing notifies anyone** (`events-payments.md`). Reuse the production uptime-check pattern: add uptime checks on `events-api-prd /health/ready` and web `/api/health`, and an alert on worker job failures. | TASK |
| 7.3 | A named person checks the staff "attention" list at least daily during sales and on the day. | NEED: who |
| 7.4 | Refunded ticket at the door: see procedure D1 below. **This is not a feature**: a refund changes nothing in the ticket or the pack. | TASK (adopt D1); NEED: approve D1 |
| 7.5 | Lost or dead scanner: the existing rule (operating policies §2.2) stands. See D2. | VERIFIED rule; NEED: the paper fallback in D2 |

### D1. Refund issued after tickets exist (manual)
1. A refund is made **only in the Stripe dashboard**, by the owner. It appears in the staff "attention" list as an escalated refund.
2. The owner looks up the order in staff administration → Orders, notes each ticket **reference** (`ABCDE-12345`), and adds it to the event's **do-not-admit list** (one shared note, kept with the door kit).
3. **After the final pack is prepared, no refunds until after doors**, unless the reference is phoned through to the door.
4. At the door, each green ADMIT shows the ticket reference. If the reference is on the do-not-admit list, the door person refuses entry and records it. The phone's admission stays recorded; that is expected.

### D2. Scanner lost, broken or unsynchronised at the door
1. Stop digital admission (existing rule: no remote takeover).
2. Fallback: the paper list of ticket references and names, printed from staff administration → Orders when the final pack is prepared. Check each ticket by reference, tick it off by hand, and refuse duplicates on paper.
3. After the event, reconcile the paper list with the synchronised admissions, once the device is recovered and synchronised.

## 8. Decisions needed from you (bundle A)

1. **Scanner timing:** checkout window, earliest pack preparation, and pack grace after the event ends. Recommended: 30 min, 24 h and 2 h (operating policies §3.5).
2. **Sales cutoff** for your event: 60 min before doors if the pack is prepared at the venue with signal, otherwise 2 h.
3. **Points at launch:** card-only (smallest risk; no `events` capability) or card + points (needs the `events` capability; app-only customers cannot use their app points, per ID-01).
4. **Minimum card amount**, and whether zero-card (points-only) orders are allowed.
5. The public Events API model (1.4, same as staging).
6. The event details (6.2), refund terms (6.3) and email retention (5.5).
7. The people: events administrator, door staff, and who watches the attention list. Also approve procedures D1 and D2.

## 9. Canary checks after deployment (before announcing)

- **C1:** smoke checks pass: Rewards `/health/deployment-contract?require=…,events` (or without `events` for card-only), Events `/health/ready`, and the keys endpoint returns `trustDomain: PRODUCTION`.
- **C2:** a fresh customer account that has never opened `/app` reaches checkout (member record present).
- **C3:** one **real** low-value purchase by you with a live card, then one declined card. Expect: order PAID, tickets issued with `ACQT1.PRD`, the email arrives without `[TEST] `, and My tickets shows them without test wording. Then the refund procedure D1, rehearsed on that order.
- **C4:** the production scanner on the real phone: pair, pack, admit your canary ticket, refuse the duplicate, offline reopen, sync, handover.

## 10. Shortest safe launch sequence, and the approvals it needs

The merge gate is deferred: CI on the current heads (GitHub Actions billing) and Netlify publishing
(`accqui.netlify.app` uses production Supabase). Both must be cleared before step M.

| Step | What happens | Approval |
|---|---|---|
| **A** | You answer §8 | **Bundle A**: decisions and information only; nothing changes |
| **M** | CI green on accqui-mobile #22 and #19 and accqui-talentos #87; Netlify publishing decided; merge #22 → #19 → #87 | **Bundle M**: merge approval |
| **S** | Staging rehearsal of the production configuration: restore staging Rewards from #19 (`STAGING_DEPLOY.md`); set staging to production-like timing values; run C3/C4 on staging with Stripe **test** mode | **Bundle S**: staging deploys only |
| **P1** | Production **dark** infrastructure, no traffic effect:<br>• service accounts `accqui-events-api-prd` / `-worker-prd` (Cloud SQL client, secret accessor)<br>• database `events_prod` + logins<br>• secrets (DB passwords, `events-ticket-signing-key-prd`, mail and contact tokens)<br>• migration job 001–016<br>• Events API (`EVENTS_ALLOW_LIVE_STRIPE_KEY` **unset**, so a live key cannot be used yet)<br>• worker job + Scheduler<br>• uptime checks | **Bundle P1**: production infrastructure (chargeable: Cloud Run, Cloud SQL storage) |
| **P2** | Production Rewards: #19 image through the pipeline, migration job with grants, deploy with `_EVENTS_POINTS_SERVICE_ENABLED=true` and the two Events accounts (+ `events` capability only if points at launch); contract smoke | **Bundle P2**: production Rewards deploy |
| **P3** | Production web: `infra/gcp/cloudbuild-web.yaml` with `_STRIPE_PUBLISHABLE_KEY=pk_live_…`; deploy `accqui-web-production` with **`EVENTS_SURFACE_ENABLED` unset** (dark) plus the Events web settings (§5.2) | **Bundle P3**: production web deploy |
| **L** | Live payments:<br>• live Stripe webhook<br>• `STRIPE_SECRET_KEY` (live) and `STRIPE_WEBHOOK_SECRET` secrets<br>• `EVENTS_ALLOW_LIVE_STRIPE_KEY=true`<br>• `EVENTS_SCANNER_TIMING=production` + values<br>• event created and **left as a draft** | **Bundle L**: activate live payments |
| **C** | `EVENTS_SURFACE_ENABLED=true`, publish **your** event, run canary checks C1–C4 with one real purchase by you, rehearse D1 on it | **Bundle C**: open sales to the canary (you) |
| **O** | Announce and open sales | **Bundle O**: open sales publicly |

Rollback at any step: unset `EVENTS_SURFACE_ENABLED` on the web (the Events pages 404 again). Then either unset
`EVENTS_ALLOW_LIVE_STRIPE_KEY` on the Events API, or unpublish the event. Existing orders, tickets and admissions
are preserved; nothing is deleted.
