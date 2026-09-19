# Ticket email

The Events booking service can now have a ticket email sent. **Real sending is
off by default.** Exactly one authorised test message has been sent externally
(19 September 2026, to `ola@accqui.com`); it proves rendering and transport only
— see "What has actually been sent" below.

## Why this needed a decision first

Delivery is a background job with no customer session — deliberately, so it
survives a session expiring. And there was no way for that job to learn an
address:

- `ticketing.orders.member_ref` is opaque, with the schema comment "Never a
  name, never an email, never a points balance";
- `accqui.members` in Rewards has **no email column** at all;
- `external_auth_subject` is a **keyed one-way fingerprint**, so a member id
  cannot be turned back into an account.

Every route was closed. The product owner approved one narrow opening on
18 September 2026 (`DECISIONS.md`): store the verified checkout recipient in the
Events database, in a dedicated record, and leave Rewards alone.

## What was actually stored

`ticketing.order_delivery_contacts` (migration 014): `order_id` (primary key,
`on delete cascade`), `email`, `source`, `captured_at`. That is all of it.

| Condition of the approval | How it is held |
| --- | --- |
| Verified account address, never a browser field | The website reads it from `auth.getClaims()` server-side **and proves it is the website** with `EVENTS_CONTACT_ASSERTION_TOKEN`. A `rewards-verified` actor is **not sufficient on its own**: a customer holds their own valid session, so that proves who is asking and not whose address it is — without the assertion they could have had their tickets emailed anywhere. Proved by a test that attempts exactly that. Without the assertion the address is dropped, not stored. |
| No order/contact partial write | Inserted inside the same transaction as the order, in `OrdersRepository.reserve`. |
| Recipient never changes silently | A trigger refuses every UPDATE, and no role holds the privilege either. An account email changing next month cannot redirect tickets already bought. |
| Only the components that need it | `grant insert` to `ticketing_api` (writes at checkout, **cannot read back**); `grant select` to `ticketing_worker` (reads to address a send, cannot write). `ticketing_readonly` is deliberately not granted: an address is not analytics data. |
| Never in QR payloads, packs, logs or audit | The credential and pack builders never read this table; audit payloads are scalar-filtered and this is never passed to them; the address appears in no log line. |
| Retention | See below — `on delete cascade` prevents orphans, and is **not** a retention policy. |

### Retention is PENDING, and cascade is not a policy

`ON DELETE CASCADE` guarantees only that a contact cannot outlive its order. It
says nothing about how long the address is kept **while the order is
preserved** — and orders are financial history, which must be.

The published notice at `/privacy` names its categories: rejected applicants,
waitlisted applicants, accepted contributors, research data, audit logs, Rewards
preferences, and Rewards ledger/voucher records. **A ticket delivery contact is
none of these.** The nearest precedent — Rewards ledger and voucher records — is
itself written there as awaiting confirmation before the public Rewards launch.

So no period is invented here, and the decision is recorded as **PENDING** in
`DECISIONS.md`. Until one is approved, a contact persists with its order.

What the schema guarantees in the meantime, so a policy can be applied later
without a migration: **nothing holds a foreign key to a contact row.** A
retention job can delete or anonymise the address while the order, its amounts
and its payment record are preserved in full, and an already-settled delivery
stays settled with its provider message id intact. Both are proved by test.

A missing contact is **not** an error at checkout. The booking succeeds, the
tickets are owned and readable in My tickets, and only the email is
undeliverable — visibly, in the attention queue. Refusing the booking would make
an email address a condition of buying a ticket.

## How it is sent

The Events service holds **no provider credential and no provider SDK**, and
keeps its single runtime dependency (`pg`). It posts facts to one narrow website
route, which owns the only email integration in this system.

```
worker ──DELIVER_TICKETS──▶ tickets.deliver()
                              reads order_delivery_contacts   (no session)
                              renders template variables
                              ▼
                     POST /api/internal/events-ticket-delivery
                              EVENTS_MAIL_INTERNAL_TOKEN
                              ▼
                     sendTemplateWithResult("events-tickets", …)
                              → Resend, via the existing choke point
```

**The credential is its own, not `CRON_SECRET`.** That secret also drains the
email outbox and reaps property media; handing it to the Events worker would
widen what a compromised worker could do far past sending one email. The route
takes `EVENTS_MAIL_INTERNAL_TOKEN`, compared in constant time, answers 405 to
anything but POST, and is 503 unless `EVENTS_MAIL_ENABLED="true"`.

**The route is narrow.** The template key is hard-coded. A caller cannot choose
which email to send, cannot supply HTML, and cannot address a list: one
recipient, one template, one order.

## The template

`events-tickets` in the existing registry, so it gets the Accqui lockup, the
house styling, the s.82 legal footer, admin-editable copy at
`/admin/email-templates` and a row in `email_sends` — like every other Accqui
email.

Subject: **"Your tickets for {event title}"**, prefixed `[TEST] ` unless
`EVENTS_MAIL_ENVIRONMENT_LABEL` is set empty. Every ticket this system can issue
today is signed with a development key and is not valid for entry, so the
default is the honest one.

It carries the event, when and where, the ticket count, the short **references**,
an order reference, and a link to My tickets. It deliberately does **not** carry
QR credentials: a credential is a bearer capability, so an email containing them
would *be* the tickets. Support and refund/cancellation requests go to
`ola@accqui.com`, with no eligibility or timeline promised — and **Reply-To is
`ola@accqui.com` too**, so hitting Reply reaches the address the body names.
That is a per-template override (`EmailTemplate.replyTo`); the other templates
keep the `hello@accqui.com` default. The from address is a send-only subdomain,
so a Reply-To must always be a monitored `accqui.com` mailbox — asserted by
test, in both directions.

## States, and what each one claims

`CAPTURED` a file was written; **nothing was sent**. `ACCEPTED` a provider took
the message and returned an id — acceptance, not arrival. `SUPPRESSED` the
address has bounced or complained before. `UNKNOWN` a message may or may not
have been accepted and nobody can say which. `FAILED` delivery was abandoned.

`DELIVERED` exists in the schema and **is never set**, because this service
never hears from the provider again. Setting it on acceptance would be exactly
the overstatement the vocabulary exists to prevent; it would be written by a
delivery webhook, which is not built. `SENT` remains absent, because it would
mean whichever of the three the reader assumed.

## The lost response, and the case nobody can resolve

The failure that actually happens: the provider accepts a message and the
answer never arrives. Three regimes, and the code distinguishes them.

**A failure we READ is certain.** The website route answers only on success, so
an HTTP refusal means the message was not accepted. Connection refused means
nothing was even read. Both are safely retryable and behave exactly as before.

**Inside the provider's idempotency window, an unresolved attempt is retried.**
`first_attempt_at` is stamped BEFORE the provider is called, so a crash between
the two still leaves evidence. While `now - first_attempt_at` is inside the
window, a retry carries the same key `events-ticket:<orderId>` and the provider
recognises the repeat.

**Past that window the delivery STOPS at `UNKNOWN`.** It is not retried, because
a second email would be sent on a guess. It is not recorded `FAILED`, because
that would claim the customer received nothing when they may well have their
tickets. `UNKNOWN` names the true state, records why, and the existing
**attention queue** puts it in front of a person
(`GET /v1/staff/orders/attention` → `unresolvedDeliveries`).

There is deliberately **no button that resends one.** A duplicate is the single
outcome a blind retry guarantees. The case is settled by looking the message up
at the provider by its recorded id or the customer's address — a person
answering a question the system genuinely cannot.

`EVENTS_MAIL_IDEMPOTENCY_WINDOW_SECONDS` is **configuration, not a claim.** It
must be set to the provider's own documented window. Its default is **0**, so an
unset deployment escalates on the first unresolved attempt rather than silently
assuming a window nobody promised.

Local state is what stops a much later resend: once a delivery is `ACCEPTED`,
`CAPTURED`, `DELIVERED`, `SUPPRESSED` or `UNKNOWN`, `deliver()` returns early
and never calls the provider again. It does **not** resolve an unknown outcome —
it only stops the system making it worse.

## Suppression

The route checks the existing suppression list and returns `suppressed`, which
the worker records. **There is no bypass and no flag to add one.** Continuing to
send to a bounced or complaining address is how a sending domain's reputation is
lost for every Accqui email. `isSuppressed` fails open by design, and the
provider applies its own list underneath.

## Failures are visible, and never touch ownership

A failure records the error on the delivery row and re-throws, so the outbox
retries with backoff and abandons into the attention queue after 12 attempts.
Tickets, `fulfilment_status` and My tickets are untouched throughout. A failed
email is never lost entitlement.

## Configuration

| Variable | Process | Effect |
| --- | --- | --- |
| `EVENTS_MAIL_TRANSPORT=website` | Events + worker | selects real sending. Absent ⇒ development capture or nothing. |
| `EVENTS_MAIL_ENDPOINT` | Events + worker | the website route's URL |
| `EVENTS_MAIL_INTERNAL_TOKEN` | Events + worker **and** website | the shared route credential, ≥ 24 characters |
| `EVENTS_MAIL_ENABLED=true` | website | the route is 503 without it |
| `EVENTS_MAIL_ENVIRONMENT_LABEL` | website | subject prefix; `""` for production, `[TEST] ` otherwise |
| `EVENTS_MAIL_IDEMPOTENCY_WINDOW_SECONDS` | Events + worker | the provider's documented window. Default `0` — escalate immediately rather than assume |
| `EVENTS_CONTACT_ASSERTION_TOKEN` | website **and** Events | proves a reserve came from our own server before an address is believed |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | website | **existing**, unchanged, and not read by Events |

## What has actually been sent

**One message, once.** From `Accqui <hello@mail.accqui.com>` to `ola@accqui.com`,
subject `[TEST] Your tickets for Leicester Jazz Nights: Opening Set`, delivered
to the inbox rather than spam, confirmed by screenshot. The sending domain
`mail.accqui.com` is Verified (`DECISIONS.md`, 19 September 2026).

**It was NOT a delivery test.** It came from
`scripts/send-one-ticket-test-email.mjs`, which renders the template and calls
the provider directly, entering the diagram above at the last arrow. The worker,
the order, `order_delivery_contacts`, the `ticket_deliveries` states,
`first_attempt_at`, the recorded message id, the internal route and its token,
suppression, admin overrides, `email_sends` and the idempotency key were all
skipped. Its variables are constants — no such order exists, and its My tickets
link is the production URL, so **following it proves no ticket access**.

A genuine end-to-end test needs a local order, the worker and the delivery
records, and a further external send is not authorised.

**A trap worth keeping:** `RESEND_FROM_EMAIL` defaults in code to
`hello@accqui.com`, the APEX domain, which is not what was verified. Only
`restart-london-invite` pins `fromEmail` to the subdomain; `events-tickets` does
not, so the variable must be set explicitly wherever this runs.

## What is NOT done

- **General sending is off.** Everything but the single authorised message above
  was tested against the development capture and a provider stub.
- **No delivery webhook**, so `DELIVERED` is never reached.
- **No DNS, hosted configuration, provisioning or deployment.**
