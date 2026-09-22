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
| 1.4 | Public Events API, **approved** (22 Sep). Route audit (`src/api.js`): without a sign-in, only `/health/live`, `/health/ready`, the published catalogue (`GET /v1/events`, `GET /v1/events/:id`, published events only) and `GET /v1/ticket-verification-keys` answer. The Stripe webhook is also reachable, but it is authenticated by Stripe's signature, as it must be. Every other route runs a member, staff, event-staff or scanner-device check first. | DONE (approved; audited) |
| 1.5 | Deploy the Cloud Run job `accqui-events-worker-prd` plus a 5-minute Scheduler, copying staging. | TASK |
| 1.6 | Runtime settings: `DATABASE_URL`, `EVENTS_REWARDS_API_BASE_URL` and `EVENTS_REWARDS_SERVICE_AUDIENCE` (the production Rewards origin), `EVENTS_TICKET_ISSUANCE=true`, `EVENTS_TICKET_SIGNING_KEY` (secret), `EVENTS_TICKET_TRUST_DOMAIN=PRODUCTION`, `EVENTS_WEBSITE_BASE_URL=https://accqui.com`, `EVENTS_MAIL_TRANSPORT=website`, `EVENTS_MAIL_ENDPOINT=https://accqui.com/api/internal/events-ticket-delivery`, `EVENTS_MAIL_INTERNAL_TOKEN` and `EVENTS_CONTACT_ASSERTION_TOKEN` (secrets), and the Stripe settings (§4). | TASK |
| 1.7 | Production previously refused to start in several ways. Now fixed: it refuses to run without `EVENTS_WEBSITE_BASE_URL` (the ticket email would have linked to localhost), without the Rewards audience, or with static Rewards tokens. | DEFECT-FIXED |
| 1.7a | Production preflight: `node src/preflight.js` runs inside the real container and reports, by setting name only, whether the configuration is runnable and whether it is sale-ready. The committed release files (`deploy/production/events/`) are checked by the same preflight in tests. | DEFECT-FIXED (new check, tested) |
| 1.8 | First event administrator: `scripts/grant-administration.mjs`, once, for the owner's account. | TASK, pending the account confirmation (§11) |

## 2. Existing customer identity and Rewards continuity

| # | Item | Tag |
|---|---|---|
| 2.1 | How a buyer is identified: website Supabase session → Events → Rewards `POST /v1/service/events/members/resolve` → `accqui:<member>`. Staff and door sign-in use the same path. There is no second way to identify a customer. | VERIFIED |
| 2.2 | **Production Rewards does not have the Events routes.** Every Events buyer and staff member depends on them, even for a card-only sale. Deploy the Rewards Events line (accqui-mobile #19) to production. | TASK (release step P2) |
| 2.3 | Rewards `deploy.sh` aborted with Events enabled (an undefined variable under `set -u`), and it rendered an API allow-list that would have refused the Events service. Cloud Build also never passed the Events settings. | DEFECT-FIXED (accqui-mobile `e37c4f9`) |
| 2.4 | Production Rewards settings: `EVENTS_POINTS_SERVICE_ENABLED=true`; `EVENTS_POINTS_API_SERVICE_ACCOUNT` / `_WORKER_` set to the two Events service accounts (added to the allow-list automatically). The migration job must run with #19's image, which re-applies the grants for the points tables. Migrations 015 and 016 are already in Rewards `main`. | TASK |
| 2.5 | The `events` write capability is needed to **spend points** (reserve). Points stay in the agreed product, so the release includes it (bundle P2). | VERIFIED |
| 2.6 | Rewards creates a member record the first time a signed-in customer uses a Rewards page (`/v1/points/balance`). Events only looks one up. A customer whose first page was an event could reach Events first and get a misleading 503. **Fixed:** the website makes that same Rewards call before its first Events call in each request; if the record is still missing, Events answers an honest 409 `account_setup_required`. There is no second balance and no email linking. | DEFECT-FIXED (tested); canary C2 confirms it against production |
| 2.6a | `SUPABASE_AUTH_PROJECT_URL` and its key are empty on **all three revisions of the current production Rewards service** (00001–00003, all created 16 Sep; read-only). So today that service cannot identify a website buyer, and bundle P2 must set them. Setting them also turns on Rewards identity for the existing `/app` pages. Anything before this service, and how existing balances were created, is **unknown**. | VERIFIED (current config only); TASK (P2) |
| 2.7 | **Existing points: the link is proved for website-subject members, and NOT proved for members stored under any other subject.** The approved check (§12, run 22 Sep) found **zero members** in production Rewards: no existing balances anywhere, so none out of reach. Future app-earned points still need the link before they are promised on the website. | VERIFIED for existing balances; link is future work (§12) |

## 3. Production QR signing and scanner

| # | Item | Tag |
|---|---|---|
| 3.1 | The service could only sign DEVELOPMENT tickets, the database only stored DEVELOPMENT, and a production-built scanner correctly refuses DEVELOPMENT. **No ticket sold in production could have got anyone in.** | DEFECT-FIXED (`196ee5c`, migration 016). Tested end to end in code: the deployed production signer, then a pack, then a production-built scanner installs it, admits once, and refuses the duplicate. |
| 3.2 | Generate a new P-256 signing key for production and store it as a Secret Manager secret, e.g. `events-ticket-signing-key-prd`. It is never the staging key. | TASK |
| 3.3 | Production scanner build: leave `NEXT_PUBLIC_EVENTS_SCANNER_TRUST_DOMAIN` unset, so the scanner expects PRODUCTION. | VERIFIED |
| 3.4 | Scanner timing: production accepts `EVENTS_SCANNER_TIMING=production` and refuses to start unless all three values are set. **Decided:** checkout window 30 min, earliest pack preparation 6 h before start, pack grace 2 h after end. Recorded in `live.env.yaml`, pinned by a test. | DONE |
| 3.5 | Staff door identity: website `EVENTS_EVENT_STAFF_AUTH=session`, plus a per-event SCANNER_OPERATOR / EVENT_MANAGER grant for each door person. **Nobody is granted access now**; the owner names door staff before the event. | TASK (later) |
| 3.6 | Tested on staging with the real iPhone: install, offline admission, duplicate refusal, sync and handover. It has **not** been tested on the production build and domain. | TASK: canary check C4 |

## 4. Live Stripe

| # | Item | Tag |
|---|---|---|
| 4.1 | The integration exists (in-page Stripe Elements, card only, GBP, automatic capture, idempotent), and was verified in test mode only. | VERIFIED (test mode) |
| 4.2 | A live key is refused unless `EVENTS_ALLOW_LIVE_STRIPE_KEY=true`. `rk_live_` keys are now treated as live too. | DEFECT-FIXED |
| 4.3 | Docker builds never received `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`, so the payment form could not appear on accqui.com. | DEFECT-FIXED (`b2bcdaf`); TASK: pass `_STRIPE_PUBLISHABLE_KEY=pk_live_…` to the production web build |
| 4.4 | In the **live** Stripe account, create a webhook for `https://<events-api-prd>/v1/payments/webhook` with events `payment_intent.succeeded`, `.processing`, `.payment_failed`, `.canceled`, `charge.refunded`, `refund.*`, `charge.dispute.*`. Store its signing secret. | TASK (in your Stripe dashboard); NEED: live account access |
| 4.5 | **Two different things.** (1) The **per-ticket floor** is each event's own regular and minimum price; points reduce a ticket only to its minimum, and points-only orders stay refused. The actual prices are in the event form (§11), confirmed before publication. (2) `EVENTS_PAYMENT_MINIMUM_PENCE=30` is the **provider's** minimum. **Verified from Stripe's official documentation** (docs.stripe.com/currencies, "Minimum and maximum charge amounts": 0.30 GBP). That minimum applies by the payout account's **settlement currency**; a charge converted into another settlement currency must meet that currency's minimum. **Still to confirm on the live account:** that it settles in GBP. | Prices: PENDING the form. 30p: documented; live-account settlement currency to confirm |
| 4.6 | Real Stripe **test-mode** evidence from 16 Sep (`docs/LOCAL_STRIPE_HANDOFF.md` §15): decline then retry on the same intent; 3-D Secure abandoned (refused release, then cancelled, 0 charges) and completed in a browser (settled once); browser closed before confirmation; duplicate and late webhooks; worker crash; Rewards outage after payment; both cancellation races. The payment flow has not changed since, only the live-key guard. **Live mode is untested** by definition. | VERIFIED (test mode); canary C3 is the first live evidence |

## 5. Ticket email

| # | Item | Tag |
|---|---|---|
| 5.1 | Path: worker → website `/api/internal/events-ticket-delivery` → Resend, template `events-tickets`, with the suppression list enforced. Production web already has `RESEND_API_KEY` and `RESEND_FROM_EMAIL`. | VERIFIED (code and secret names) |
| 5.2 | Web settings: `EVENTS_MAIL_ENABLED=true`, plus `EVENTS_MAIL_INTERNAL_TOKEN` and `EVENTS_CONTACT_ASSERTION_TOKEN` (the same values as the service). The subject is now unmarked only on the live site **and** when every ticket is PRODUCTION, with no empty-string setting needed. The email time is now on the venue's clock (it was UTC, so a summer 19:00 read 18:00 GMT). | TASK; label and time DEFECT-FIXED |
| 5.3 | Set `EVENTS_MAIL_IDEMPOTENCY_WINDOW_SECONDS` to Resend's documented window. At 0, any unknown send outcome is escalated immediately. | TASK |
| 5.4 | Never sent from a hosted environment: staging has `EVENTS_MAIL_ENABLED=false`, and delivery has only been captured locally. | TASK: canary check C3 (one real email to you) |
| 5.5 | Delivery-email retention: proposal in §11 (90 days after the event, kept separate from financial records). | PROPOSED, for review |

## 6. Your real event

| # | Item | Tag |
|---|---|---|
| 6.1 | Created through the staff administration screens: draft → publish. Artwork is optional; without a bucket the page uses a gradient. | TASK |
| 6.2 | The event details form is in §11. The event is created as a draft only. | PENDING the form |
| 6.3 | Buyer-facing refund and cancellation wording: draft in §11. Refunds stay manual through ola@accqui.com. | PROPOSED, for review |
| 6.4 | Artwork bucket (optional): `EVENTS_ARTWORK_STORE=gcs` plus a bucket and IAM for the web runtime. | TASK (optional) |

## 7. Recovery, monitoring and manual door procedures

| # | Item | Tag |
|---|---|---|
| 7.1 | Recovery routes already exist: overdue orders, "attention" (payment/fulfilment/refund escalations), outbox drain and retry, settle, cancel attempt, release. | VERIFIED |
| 7.2 | Nothing notified anyone. **Now:** every 5-minute worker pass logs one ERROR line, `events attention required` (counts only), while the attention list is non-empty. `deploy/production/events/monitoring-attention-alert.json` alerts on it at most hourly, and `monitoring-readiness-alert.json` alerts when the API's readiness uptime check fails. Proven locally: a worker pass over a database with abandoned items logged the line. Nothing is created in Cloud Monitoring until P1. | DEFECT-FIXED (signal); TASK (create policies at P1); alert email pending confirmation (§11) |
| 7.3 | The owner checks the staff attention list and receives the alerts (decision 8). | DONE (pending account confirmation, §11) |
| 7.4 | Refunded ticket at the door: procedure D1 below (a **paper** list of ticket references kept by the owner and the door). Not a feature: a refund changes nothing in the order, the ticket or the scanner pack (verified in code, below). | DRAFT, for your review (not yet approved) |
| 7.5 | Lost or dead scanner: the existing rule stands; decided (a). See D2. | DONE |

### D1. Refund issued after tickets exist (manual; no refund or cancellation feature)

**What the code actually does (verified 22 Sep):**
- A refund made in the Stripe dashboard reaches Events as a webhook and is recorded as **escalated** in the staff
  attention list (`payments.js`: "no ticket is invalidated, no points are reversed, no order changes state").
  The attention alert fires.
- The order stays PAID and its tickets stay valid. Final pack preparation includes every issued ticket, and
  escalated refunds are shown as a note, **not** a blocker (`scanning.js` readiness). A refunded ticket is
  therefore **in the scanner pack whenever the refund happened**, before or after the pack was prepared.
- There is no way to remove a ticket from a prepared pack, and no endpoint that changes an installed pack. An
  offline scanner that already holds its pack will **ADMIT** a refunded ticket.
- The scanner records the admission **before** it shows green ADMIT ("saved on this phone as #n"). It cannot
  be undone.
- The ticket reference (`ABCDE-12345`) is printed under the buyer's QR code and in the ticket email, and the
  scanner shows it on every result.

**Procedure:**
1. A refund is agreed by the owner and made **only in the Stripe dashboard**. Each real refund needs its own
   explicit authorisation.
2. The owner looks up the order in staff administration → Orders and writes each ticket reference on the
   event's **paper do-not-admit list**.
3. The list is handed to the door before doors open. After handover, a refund is agreed only if its references
   are phoned through to the door person and added by hand; otherwise refunds wait until after the event.
4. **At the door, check before scanning.** Read the reference under the buyer's QR code. If it is on the list,
   refuse entry **without scanning** and note the time.
5. If a listed ticket is scanned by mistake, the phone has already saved an admission. Refuse entry anyway, and
   write down the reference and the scanner's record number so the records can be reconciled afterwards.

### D2. Scanner lost, broken or unsynchronised at the door: DECIDED (a)
Keep the rule (operating policies §2.2). The phone is the event's single admission authority. If it is
lost, broken or unsynchronised, digital admission pauses and is escalated until the phone is recovered and
completes its handover. There is no paper fallback and no second authority.

## 8. Owner decisions (recorded 22 September 2026)

1. **Scanner timing:** 30 minutes / 6 hours / 2 hours.
2. **Pricing rule:** points may reduce a ticket only to the event's minimum price; no points-only orders. (£12/£10 was an example: the actual regular and minimum prices are in the event form for confirmation.)
3. **Points:** existing authorised-rent-payment points from the one Rewards ledger are required. The verified website-to-existing-member link is **not proved**, so it is a launch blocker (2.7).
4. **Lost scanner:** (a), pause and escalate (D2).
5. **Public Events API:** approved, with authentication on every protected route (audited, 1.4).
6. **Soft launch:** accepted. The launch event stays **unpublished** until you approve its details and real
   payments are ready.
7. **Event:** prepared as a draft (`deploy/production/events/launch-event.draft.json`). The form, the refund
   wording and the email-retention proposal are in §11.
8. **People:** you handle event administration, alerts and the attention list. No access is granted until you
   confirm the account (§11). Door staff are to be named before the event; nobody is granted access now.

**Still open:** the §11 form values and confirmations, the **ID-01 blocker** (2.7), 30p provider verification (4.5), and the deferred gates (hosted CI, Netlify).

## 9. Canary checks after deployment (before announcing)

- **C1:** smoke checks pass: Rewards `/health/deployment-contract?require=…,events`, Events `/health/ready`, the keys endpoint returns `trustDomain: PRODUCTION`, and the preflight exits 0.
- **C2:** a fresh customer account that has never opened `/app` reaches checkout (member record present).
- **C3 (needs its own explicit authorisation; not included in A3):** one **real** low-value purchase by you with a live card. Decline handling is **not** tested with live cards; it is covered by Stripe test mode (4.6). Any refund of this purchase is a separate authorisation too. Expect: order PAID, tickets issued with `ACQT1.PRD`, the email arrives without `[TEST] `, and My tickets shows them without test wording. If a refund is separately authorised, D1 is rehearsed on that order.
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

## 11. For the owner to fill in or confirm

### Event form (fills `launch-event.draft.json`; the event is created as a draft, never published without approval)
Owner's answers of 22 Sep, as given. Items marked **CONFIRM** or **MISSING** must be settled before the draft is created.

| Field | Value |
|---|---|
| Title | garba |
| Short description | "danciong event" as given. **CONFIRM** the spelling ("dancing event"?) |
| Venue name | stadium. **CONFIRM** the full venue name |
| Venue address and city | **MISSING** |
| Date | 25 September 2026 (Friday) |
| Start and end time (UK time) | "8-12pm". **CONFIRM**: 8 pm to midnight (20:00–24:00 BST, i.e. 19:00–23:00 UTC)? |
| Ticket allocation | **MISSING** |
| Regular price per ticket | £15.00 (1500 pence) |
| Minimum price per ticket | £10.00 (1000 pence): points can reduce a ticket to £10, never below |
| Entry conditions | Cultural dress |
| Sales closing time | 15 minutes before the start. **CONFLICT, see below** |

**Sales close versus the door (a consequence of recorded decisions, not a reopening).** The final scanner pack
can only be prepared after sales close **and** the 30-minute checkout window has passed (decision 1;
`scanning.js` readiness). If sales close at 19:45 for an 8 pm start, the pack cannot be prepared before 20:15,
so **digital admission cannot begin until roughly 20:15–20:20**. To scan from 8 pm, sales must close by about
19:15 (45 minutes before the start). Choose one: close sales 45 minutes before the start, or keep 15 minutes and
open doors at about 20:20.

**Date.** 25 September is three days away. Selling needs the deferred gates, A1, A2 and A3 first, so this date
is only reachable if the GitHub and Netlify gates are resolved almost immediately.

### Buyer-facing refund and cancellation wording (for your review)
> **Refunds and cancellations.** If you can't make it, or something goes wrong with your booking, email
> **ola@accqui.com** with your order reference. Requests are handled individually by a person; nothing is
> refunded or cancelled automatically. If a refund is agreed, it goes back to the card you paid with, and the
> tickets on that order can no longer be used for entry. Requests made on the day of the event may not be
> possible. If the event is cancelled, we will contact you at the email on your booking.

"Can no longer be used for entry" is delivered **manually** by D1 (paper list, checked before scanning). The
system does not cancel the ticket, and nothing in the wording says it does.

### Email-retention proposal (the buyer's delivery email address)
- **Proposal:** keep the delivery email address until **90 days after the event ends**, then remove it from
  the booking.
- **Reason:** it is needed to deliver tickets and to answer door or booking queries and refund requests
  around the event. 90 days covers typical card-dispute and refund correspondence after the event, without
  keeping contact details longer than the booking needs.
- **Kept separately:** order, payment and ticket records are financial records, retained for their own legal
  period (in the UK usually 6 years for accounting records). They are not governed by this email period.
- **Honest note:** there is no automatic deletion job today. Until one exists, the 90-day removal is a
  manual step, and the privacy notice should say so accurately.

### Account for administration, alerts and the attention list: CONFIRMED 22 Sep
- The owner confirmed the proposal. The message spelled it `ola@acccqui.com` (three c's); recorded as
  **ola@accqui.com**, the address the ticket emails already use. Correct this if that is wrong.
- Admin is granted (in A2) to the Accqui member that the owner's accqui.com website sign-in as ola@accqui.com
  resolves to. Alerts go to a Cloud Monitoring email channel for ola@accqui.com.

### Stripe settlement currency: GBP, confirmed by the owner 22 Sep
Owner-stated; not read from the live account. With GBP settlement, Stripe's documented minimum charge is £0.30,
which is what `EVENTS_PAYMENT_MINIMUM_PENCE "30"` enforces. The minimum ticket price (£10) is far above it.

## 12. ID-01: website sign-in to the member holding rent-earned points (investigated 22 Sep, local code and handoffs only)

**Traced identifiers.**
- A website session is verified by Rewards against the configured Supabase project, and keyed
  `supabase:<Supabase user UUID>` (`backend/src/runtime/auth.ts` `memberSubjectRef`).
- The member registry resolves that subject through `external_auth_subject` and keyed fingerprints
  (`repositories.ts` `resolveMember`, under a per-subject advisory lock).
- Events never names or creates a member. It asks Rewards `POST /v1/service/events/members/resolve`, which
  looks up that same registry (`findMember`) and returns `accqui:<member id>`. Every hold, redemption and
  balance read then uses that member id.
- A mobile-app (Firebase/Identity Platform) session is keyed by its raw provider subject. It is a different
  `external_auth_subject`, so a different member row, unless something maps it.

**Proved (already agreed interface, already integrated; no new code needed):** for a member created through a
**website** sign-in, the Events path reaches **the same member and the same balance**, whatever event type
earned the points (the ledger is one table per member).
- Rewards `event-points-service-routes.integration`:
  - 440: returns the existing member that "the points already hang off", seeded with a confirmed balance;
  - 449: resolves it every time and never creates a second;
  - 461: a different person gets a different member;
  - 266: members read their own holds only;
  - 501: an unknown sign-in creates nothing.
- Rewards `member-status.integration`: concurrent first use gives one member.
- Events `member-identity.test.js`: one member cannot reach another's orders or tickets; 409, 403 and 503 are
  kept distinct.
- Hosted staging (21 Sep): the website showed 2,000 points for the test account, and Events resolved the
  same member (`accqui:3235527a…`), held and then redeemed 1,000 of them on paid order `b7b5b027`.

**Not proved:** a link from a website sign-in to a member created through the **mobile app** (or any other
provider subject).
- `members.external_auth_subject` is unique. `member_auth_subject_fingerprints` holds key-rotation and erasure
  fingerprints of **one** subject, not links (`docs/cto/EVENTS_POINTS_SERVICE_BOUNDARY.md`).
- The agreed rule exists only as a plan (`docs/architecture/gcp-supabase-exit.md`, Identity Platform import
  rules). A link is proved by "a verified provider subject or a user-completed authenticated linking
  ceremony", and never by matching email. **No code implements it.**

**What decides whether this blocks launch: provenance is unknown.**
- The current production service has no website identity configured and no rent-earning route switched on.
  That describes the service **today**. It does not show what earlier deployments accepted, or how any
  existing balance was created, and nothing in the deployment or audit history read so far proves either.
- The prepared check below answers the question from the data itself, without identifiers.

**Read-only check: COMPLETE (22 Sep 2026, 11:59 UTC). Result: production Rewards has ZERO members.**
Not expanded further: there is no evidence of customer points held anywhere else. Reopen only on such evidence.
- How: one execution (`accqui-rewards-migrate-production-n98rd`) of the existing migration job with only its
  arguments overridden, connecting as `accqui_worker` to the `accqui` database the production API uses.
  The session reported `read_only = on`; the transaction was rolled back. The job definition is unchanged
  (generation 1, migration arguments). An earlier execution (`…-7dr64`) failed before connecting (module
  path) and read nothing.
- Output: the query returned **no groups at all**, so there are no members, and therefore no rent credits
  (confirmed, pending or reversed) and no available points, in any group. The self-check is trivially clean.
  The Rewards schema has no row-level security, so nothing was hidden from the role.
- Meaning: **no existing balance in production Rewards is out of a website sign-in's reach, because none
  exists.** ID-01 does not block launch for existing balances.
- **Points support stays in the release, unchanged.** A buyer's Rewards balance is offered at checkout and can
  reduce a ticket to the event's minimum. At launch no production member holds points, so in practice every
  buyer pays the full price until points exist; nothing is removed or hidden.

**Future app-to-website linking: UNFINISHED. Not built, not claimed to work.** A mobile-app sign-in is a
different member from a website sign-in, so points earned in the app are not spendable on the website until
the linking ceremony below is approved, built and verified.

`accqui-mobile/scripts/db/id01-aggregate-check.sql` (on #19).
- It uses only existing fields:
  - `accqui.members.external_auth_subject` and `status`;
  - the balance view `accqui.member_point_balances` (`available_points`, exactly what the balance API returns);
  - `accqui.ledger_entries_current` (`event_type` of `rent_earn` or `rent_evidence_earn`, `state`, `delta_points`).
- It runs as `accqui_worker` (SELECT on these objects, no write on `members`), with
  `default_transaction_read_only=on` and inside `BEGIN TRANSACTION READ ONLY … ROLLBACK`. A write under that
  wrapper is refused (demonstrated locally).
- It outputs **counts and sums only**. No member id, subject, fingerprint, email or per-person amount is ever
  selected.
- **Two different measures, never conflated:**
  - **rent credits (history):** every rent ledger entry ever written, by its current state: confirmed,
    pending, reversed;
  - **available (now):** spendable points of every earn type, minus outstanding pending debits. Points are
    fungible, so available points cannot be attributed to rent; `members_with_rent_and_available` only says
    both are present.
- **Grouping is by the stored subject format, not by provider.** In this code `external_auth_subject` holds
  the **raw** subject (`repositories.ts` inserts it unchanged), and the keyed fingerprint lives separately in
  `auth_subject_fingerprint`. The website path stores `supabase:<uuid>`. The groups are:
  - `website_supabase_prefix`
  - `other_subject_format`
  - `unknown_subject_erased_or_null` (after personal-data erasure)
  - a self-check group, `fingerprint_shaped_SELF_CHECK_FAIL`
- Proved on a throwaway local database with synthetic members of every kind (confirmed, pending and reversed
  rent credits, a redemption, a pending debit, a suspended and an erased member); every column matched the
  expected value.

**What it can decide:** whether rent credits, and spendable points, sit on members **not** stored under a
website subject; if so, how many members and how many points.

**What it cannot decide:**
- **which provider** an "other format" subject came from (there is no stored provenance column);
- **who** those members are, or whether a given website customer also owns one (no identifiers, by design);
- how or when the points were created, or anything about erased members;
- **the future.** A zero result describes existing balances only. It does not prove that points a customer
  earns later in the mobile app will be usable on the website: an app sign-in is a different subject, so a
  different member, until a verified link exists.
- If the self-check group is non-zero, subjects are not stored raw in that deployment, and **no**
  format-based reading of the output is valid.

**Reading the result (decided in advance, so the numbers choose the path):**

| Result | Meaning | Shortest path that honours "use existing rent-earned points" |
|---|---|---|
| Self-check group non-zero | Format reading invalid | Stop. Investigate how subjects are stored before any decision. |
| No rent credits and no available points on `other_subject_format` members | Every existing balance is on a website member (or there are none) | ID-01 does not block launch for existing balances. Build the link (below) before mobile-app rent earning is offered to customers who will also buy on the website. |
| Available points on `other_subject_format` members | Existing spendable points sit on members a website sign-in cannot reach | Launch blocker. The only proved-safe path is the linking ceremony below; scope it and approve it before any code. No email matching, no balance move. |
| Rent credits on `other_subject_format` but zero available there | History exists, nothing spendable today | Not a blocker for existing balances; same future note as row 2. |

**Also recorded (future, not launch-blocking today):** when the website moves from Supabase to Identity
Platform, UIDs are preserved, but Rewards would key the new token by the raw UID rather than
`supabase:<uuid>`. That is a different member. The migration therefore needs the same verified-link
mechanism before cutover. Production web is asserted `supabase` mode (`infra/gcp/cloudbuild-web.yaml`).

**Missing contract (smallest implementation, proposal only; not built).**
1. **Rewards:** an append-only link record `(member_id, subject_fingerprint, provider, method, linked_at,
   actor)` that `resolveMember`/`findMember` consults after `external_auth_subject`. It adds a second way to
   reach an **existing** member. No balance move, no ledger write.
2. **One creation path:** `POST /v1/member/identity-links` requires **two live, verified sessions in the same
   request**: the existing member's own session (the account holding the points) and the new sign-in
   (website). It refuses when:
   - the new subject already has a member with any ledger history (that goes to a review list; no automatic
     winner);
   - either account is suspended or closed;
   - the subject is already linked elsewhere.

   It never reads or compares email. It is idempotent, audited and revocable.
3. **Events:** **no change.** Resolve already goes through the Rewards registry, so a linked website sign-in
   returns the existing `accqui:<member id>` and its balance.
4. **Tests:**
   - the link preserves the member id and balance (Events resolve before and after);
   - a wrong session pair is refused;
   - a new subject with its own history is refused into review;
   - a revoked link stops resolving;
   - an email match alone does nothing.

This is the plan's "user-completed authenticated linking ceremony". Where the ceremony runs (mobile app and
website together) is a product decision for its own review.

## 13. Everything still needed from the owner (one list; decisions in §8 are not reopened)

**ID-01**
- [x] Production check complete (22 Sep): zero members, so no existing balances out of reach.
- [ ] Future app-to-website linking: unfinished. Approve its scope (§12) before customers earn in the app and
      expect to spend on the website.

**Event details (§11 form; the event stays a draft until you approve it)**
- [x] Title, date, prices (£15 / £10 minimum), entry conditions, sales close: given 22 Sep
- [ ] MISSING: venue address and city, ticket allocation
- [ ] CONFIRM: description spelling, full venue name, times (8 pm–midnight?)
- [ ] DECIDE: sales close 45 min before the start, or doors at about 20:20 (§11)

**Review and confirm**
- [ ] Buyer refund and cancellation wording, revised 22 Sep (§11)
- [ ] Email retention: 90 days after the event, manual removal until automated (§11)
- [ ] Door procedure D1, revised 22 Sep: paper list, checked before scanning (§7)
- [x] Admin and alert account: ola@accqui.com (confirmed; spelling check in §11)

**Provider**
- [x] GBP settlement: confirmed by the owner
- [ ] Live Stripe account access for bundle L

**Deferred account gates**
- [ ] GitHub Actions billing, so CI runs on the merge heads
- [ ] Netlify production-branch publishing decided

**Release approvals, consolidated (§14; commands in RELEASE.md)**
- [ ] A1 Merge: bundle M, after both deferred gates
- [ ] A2 Production, dark: bundles P1 + P2 + P3 (sells nothing; small running cost)
- [ ] A3 Live soft launch: bundles L + C (live payments, event created, published only on your go)
- [ ] Separately, if wanted: your one real canary purchase (C3), and any refund of it
- [ ] Announce (bundle O): yours, whenever you choose

**Later, before the event:** name door staff (no grants until then).

## 14. Launch proposal: consolidated approvals and estimated costs (22 Sep; nothing executed)

Costs are **estimates from Google Cloud and Stripe list prices**, not read from the billing account. The
existing production services (Rewards API and worker, web, the Cloud SQL instance) are reused: **no additional
service is created for them, but their usage (requests, CPU, database load, storage, logs) may still increase.**

| Approval | Bundles | Production changes | New running cost (estimate) | Sells? |
|---|---|---|---|---|
| **A1 Merge** | M | Merge accqui-mobile #22 → #19, then accqui-talentos #87. Only after the deferred gates (GitHub CI, Netlify). | none | no |
| **A2 Production, dark** | P1, P2, P3 | **New:** 2 service accounts (least privilege, per-secret access); 5 secrets; database `events_prod` and 3 users on the **existing** instance; Events image; migrations 001–016; Events API (scales to zero, max 2); worker job with a 5-minute Scheduler trigger; preflight job; 1 uptime check; 2 alert policies to the owner's email; the owner's admin grant. **Changed:** production Rewards gets the Events line, the website identity settings and the `events` capability (existing capabilities kept); production web gets the Events build and settings with the surface **off**. | roughly **£3–8 a month**: worker runs about 8,600 times a month, secrets about £0.35, Scheduler £0–0.10, monitoring and image storage pennies. The API scales to zero and fits the free tier at soft-launch traffic. | no |
| **A3 Live soft launch** | L, C | Live Stripe webhook and 2 live secrets; the live flag and your values on the API and worker; preflight must pass; your event created from the form as a draft; then, **only on your separate go-ahead for the details**, surface on and event published. Canary C1, C2 and C4 without money. The real purchase (C3) and any refund are **not** in A3: each needs its own explicit authorisation. | per sale, Stripe's published UK price (standard UK cards about 1.5% + 20p; others higher). Refunds do not return the fee; disputes carry a fee. **Confirm on your account.** | **yes** |
| Announce | O | Nothing to deploy. | none | yes |

**Also changes in A2:** setting the website identity on production Rewards also switches on Rewards identity for
the existing `/app` pages on accqui.com. That is the intended path, but it is a visible change even while
Events stays hidden.

**Deferred gates (unchanged, owner's accounts):** GitHub Actions billing so CI runs on the merge heads, and the
Netlify production-branch publishing decision. A1 waits for both.

