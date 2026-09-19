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

### Leg A — the whole chain, sending nothing

1. Fresh databases, migrations 001–015 applied in one pass, restricted roles.
2. Seed one published event; the test account signs in at `http://127.0.0.1:3240`.
3. Book and pay in the browser (development payment provider, "Simulate succeeded").
4. **Assert before anything is sent** — see the records table below.
5. Run the worker with mail transport UNSET, so it uses the development capture:
   a file is written, `ticket_deliveries.status = CAPTURED`, and nothing leaves
   the machine. This proves the worker, `deliver()`, the contact read, the
   render and the state machine.
6. Reset that delivery row to `PENDING` for leg B.

### Leg B — one external email, ONLY on approval

7. Restart Events and the worker with `EVENTS_MAIL_TRANSPORT=website`, and the
   website with `EVENTS_MAIL_ENABLED=true` and the Resend key in its environment.
8. Let the worker deliver **once**.
9. Assert the after-records below.
10. Open the message in `ola@accqui.com` on this Mac and click **Open My tickets**.
    It must reach `http://127.0.0.1:3240/app/events/tickets`, signed in as that
    account, showing **that order's** tickets and their QR codes. This is the
    claim the 19 September send could not make.
11. Confirm no `ACQT1` credential appears anywhere in the message, and `[TEST]`
    is in the subject.
12. Run the worker again. It must report `already_delivered` and send nothing —
    `ACCEPTED` is a settled state. **No second email.**
13. Stop all five processes, drop both databases.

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

## Two honest limits

**`email_sends` will probably not be written.** This worktree has no Supabase
credentials, so `supabaseAdmin()` fails inside `logEmailSend`, which is
best-effort and swallows it by design — and `isSuppressed` fails open, so the
send still proceeds. The Events-side records above are unaffected and are the
ones that matter here. Proving the `email_sends` row and the suppression check
needs a Supabase to point at; **it must not be the production project**, because
that would be a hosted write, and this test is not authorised to make one. Say
so rather than quietly logging a row into the real database.

**Payments stay simulated.** The development provider emits the signed webhook a
real one would, so verification, ordering, the amount check and the outbox all
run — but no money moves. Stripe test mode was proved separately and is not
re-proved here.
