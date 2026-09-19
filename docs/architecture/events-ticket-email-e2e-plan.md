# End-to-end ticket delivery test — PLAN, not yet run

The 19 September send proved rendering and transport. It proved nothing about
delivery, because it entered the path at the provider call. This is the test
that would prove the rest.

**It is not approved.** One external email to `ola@accqui.com` is the only
outward-facing act in it, and it needs its own decision. Everything before that
point runs with sending off and is worth running regardless.

## The stack — entirely new, nothing existing touched

Seven previews are running (3000, 3100, 3200, 3210, 3220, 3230 and the booking
and scanner stacks). **None of them is restarted, reconfigured or read.** This
brings up its own, on free ports, and stops afterwards.

| Process | Port | Database |
| --- | --- | --- |
| Identity stub | 8330 | — (fresh key, fresh subject) |
| Rewards service | 8304 | `rewards_maildeliver_verify` |
| Events booking service | 8180 | `events_maildeliver_verify` |
| Events delivery worker | — | the same, service credential only |
| Website (`next dev`) | 3240 | — |

Both databases are disposable and dropped at the end.

## Sender and recipient, exactly

| | |
| --- | --- |
| **From** | `Accqui <hello@mail.accqui.com>` — the verified subdomain, set through `RESEND_FROM_EMAIL`. `events-tickets` pins no `fromEmail`, so this MUST be set or the code default sends from the unverified apex. |
| **Reply-To** | `ola@accqui.com` — the new per-template override, exercised here through the real path for the first time. |
| **To** | `ola@accqui.com`, and **only** because that is the test account's verified address in the local identity stub. |
| **Subject** | `[TEST] Your tickets for <event title>` — `EVENTS_MAIL_ENVIRONMENT_LABEL` stays unset, so the prefix is retained. |

The recipient is the point. In the real path an address is not a constant: it is
read from the signed-in account's verified claims at checkout, asserted by the
website with `EVENTS_CONTACT_ASSERTION_TOKEN`, and stored in
`order_delivery_contacts` in the same transaction as the order. The only way to
make a real order deliver to `ola@accqui.com` is for the test account to *be*
`ola@accqui.com`. Nothing addresses the message by hand.

## Configuration

Local processes only. No hosted configuration is touched.

| Variable | Where | Value |
| --- | --- | --- |
| `EVENTS_WEBSITE_BASE_URL` | Events + worker | `http://127.0.0.1:3240` — this is what puts the local preview behind the My tickets button |
| `EVENTS_MAIL_TRANSPORT` | Events + worker | unset for leg A; `website` for leg B |
| `EVENTS_MAIL_ENDPOINT` | Events + worker | `http://127.0.0.1:3240/api/internal/events-ticket-delivery` |
| `EVENTS_MAIL_INTERNAL_TOKEN` | Events + worker + website | freshly generated, ≥ 24 chars, local only |
| `EVENTS_MAIL_ENABLED` | website | `true` on THIS website process only |
| `EVENTS_CONTACT_ASSERTION_TOKEN` | website + Events | freshly generated, local only |
| `EVENTS_MAIL_ENVIRONMENT_LABEL` | website | unset, so `[TEST] ` is kept |
| `EVENTS_MAIL_IDEMPOTENCY_WINDOW_SECONDS` | Events + worker | Resend's documented window. Default 0 escalates immediately |
| `RESEND_API_KEY` | website | supplied in the owner's shell for leg B only, never written down |
| `RESEND_FROM_EMAIL` | website | `Accqui <hello@mail.accqui.com>` |

## Steps

### Two orders, and nothing reset by hand

An earlier draft of this plan ran one order to `CAPTURED` and then set its
delivery row back to `PENDING`. That is exactly the move the state machine
exists to prevent: `CAPTURED` is a settled state, `deliver()` returns early on
it, and reaching past that in SQL would mean leg B never tested the guard it
claims to. It would also make the evidence a fiction — a row edited into the
shape the test wanted.

So there are **two orders**, bought by the same account in the same session:

- **Order A** is the capture check. It ends `CAPTURED` and stays that way.
- **Order B** is the proposed real email. It is created in leg A, verified to be
  sitting at `PENDING` with its contact recorded — and **left there**. Nothing
  delivers it until sending is approved.

Order B being genuinely pending is itself part of the evidence: the delivery is
owed, the worker knows it, and the only thing between it and a send is the
decision.

### Leg A — the whole chain, sending nothing

1. Fresh databases, migrations 001–015 applied in one pass, restricted roles.
2. Seed one published event; the test account signs in at `http://127.0.0.1:3240`.
3. Book and pay **twice** — order A and order B (development payment provider,
   "Simulate succeeded").
4. **Assert before anything is sent** — see the records table below, for both.
5. Run the worker for **order A only**, with mail transport UNSET so it uses the
   development capture: a file is written, `ticket_deliveries.status = CAPTURED`,
   and nothing leaves the machine. This proves the worker, `deliver()`, the
   contact read, the render and the state machine.
6. Re-run the worker for order A: it must report `already_delivered` and write
   no second file. The no-resend guard, proved on the order that is safe to
   prove it on.
7. Assert order B is still `PENDING`, `first_attempt_at` NULL, contact present.
   **Stop here.**

### Leg B — one external email, ONLY on approval, and only for order B

8. Restart Events and the worker with `EVENTS_MAIL_TRANSPORT=website`, and the
   website with `EVENTS_MAIL_ENABLED=true` and the Resend key in its environment.
9. Let the worker deliver **order B**, once.
10. Assert the after-records below.
11. Open the message in `ola@accqui.com` on this Mac and click **Open My tickets**.
    It must reach `http://127.0.0.1:3240/app/events/tickets`, signed in as that
    account, showing **order B's** tickets and their QR codes. This is the claim
    the 19 September send could not make.
12. Confirm no `ACQT1` credential appears anywhere in the message, and `[TEST]`
    is in the subject.
13. Run the worker again. It must report `already_delivered` and send nothing —
    `ACCEPTED` is a settled state. **No second email.**
14. **Leave the stack running** until the owner has read the message and followed
    its My tickets link. Only then stop the five processes and drop the
    databases.

## Expected records

Before the send:

| Where | Expected |
| --- | --- |
| `ticketing.orders` | one row, `status = PAID` |
| `ticketing.tickets` | issued, count matching the order |
| `ticketing.order_delivery_contacts` | one row, `email = ola@accqui.com`, `source = website-account-verified`, written in the order's own transaction |
| `ticketing.ticket_deliveries` | one row, `status = PENDING`, `first_attempt_at` NULL |
| outbox | one `DELIVER_TICKETS` item, `dedupe_key = deliver:<orderId>` |

After leg A: `status = CAPTURED`, a file on disk, `first_attempt_at` set.

After leg B:

| Where | Expected |
| --- | --- |
| `ticket_deliveries.status` | `ACCEPTED` — never `DELIVERED`, there is no webhook |
| `ticket_deliveries.provider_message_id` | Resend's id, matching the dashboard |
| `ticket_deliveries.first_attempt_at` | set, and stamped BEFORE the provider call |
| `ticket_deliveries.last_error` | NULL |
| the second worker run | `already_delivered`, no provider call |

## Suppression: "we could not look" is now its own answer

The earlier draft noted that `isSuppressed` fails open and moved on. That was
the wrong call and is fixed.

Failing open is right for the campaign paths: they also exclude suppressed
addresses in their eligibility query, so the read is a second line of defence.
**This route has no such query — the lookup IS the check.** A failed read
answering "not suppressed" would send to a bounced or complaining address on the
first attempt, which is how a sending domain's reputation is lost for every
Accqui email.

`suppressionStatus()` now returns `suppressed | not-suppressed | unavailable`.
The ticket route defers on `unavailable` with a 503; the Events mailer reads any
non-OK answer as **definitely not sent**, so the delivery retries with backoff
and, if it never clears, abandons into the attention queue for a person. Nothing
is recorded sent, nothing is recorded failed, and no message goes out on a guess.

`isSuppressed()` keeps its exact old contract and is now one line over the same
query, so the other 21 templates are untouched — asserted in both directions.

## Local backing data, and the gap it had to fill

**There was no local Supabase convention to reuse.** Checked before building
anything: no `supabase/config.toml`, no Supabase CLI installed, the Docker daemon
not running, and `vitest.integration.config.ts` documenting its prerequisite as a
**live** project with a service-role key. `AGENTS.md` has migrations applied by
hand. So "run the email log and suppression list locally" genuinely had no
existing answer, and the two available ones were both bad: point the application
at the production project (an unauthorised hosted write) or skip these
dependencies and call the test end-to-end anyway.

Instead, the precedent this work already set for Supabase Auth — a stub
answering the endpoints the real client actually calls — is applied to the data
API. `scripts/local-supabase-data-stub.mjs` serves `/rest/v1/*` for
`email_suppressions`, `email_sends` and `email_template_overrides`, backed by the
local PostgreSQL database `accqui_email_local` holding the **real** definitions
from migrations 0021, 0017 and 0006/0007.

**Real:** `supabaseAdmin()`, `@supabase/supabase-js`, a real HTTP round trip, the
real SQL schema and constraints, the real rows, and the route itself. **Not
real:** it is not PostgREST, and it enforces no RLS. Both tables are
service-role-only — `email_sends` has RLS on with zero policies — and the
service-role client bypasses RLS by design, so no policy that would otherwise
apply is being skipped. The stub rejects any query it does not recognise with a
400 and a log line, so it cannot quietly diverge from what the code asks for;
the suite currently runs with **zero** unsupported calls.

Run with `npx vitest run --config vitest.mail-local.config.ts`. It is never part
of `npm run test:unit` and needs no hosted credential.

### What that suite proves — 7/7

| Checked | Result |
| --- | --- |
| A suppression written and read back through the real client, case-normalised | passes |
| Lookup unavailable → **nothing sent, nothing logged**, 503 | passes |
| …and the delivery recovers once the store is readable again | passes |
| Suppressed recipient → nothing sent, nothing logged | passes |
| Eligible recipient → provider adapter reached, `email_sends` row `status='sent'` with the provider id, `entity_type='events_order'`, matching `entity_id` | passes |
| Provider refusal → `status='failed'`, no provider id, the error recorded — never "sent" | passes |
| The Reply-To override and the verified from-address survive the real send path | passes |

Events side, as the restricted roles: `ticket-delivery` **32/32**, whole service
suite **470/470** — including provider acceptance recorded as `ACCEPTED` with its
message id, and a repeat run answering `already_delivered` without calling the
provider.

## One honest limit that remains

**Payments stay simulated.** The development provider emits the signed webhook a
real one would, so verification, ordering, the amount check and the outbox all
run — but no money moves. Stripe test mode was proved separately and is not
re-proved here.

**Payments stay simulated.** The development provider emits the signed webhook a
real one would, so verification, ordering, the amount check and the outbox all
run — but no money moves. Stripe test mode was proved separately and is not
re-proved here.
