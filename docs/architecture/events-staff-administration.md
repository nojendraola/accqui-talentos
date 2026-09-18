# Staff event administration (website)

The smallest usable staff workflow for the Accqui events programme: list the
events, create and edit one, set what it costs and how many Accqui has, publish
it, close sales, and look up the orders and tickets behind it. Plan item 3's
"Staff UI to create, edit, publish and set allocation for events", which until
now existed only as a service API driven by `curl`.

Nothing here is enabled by default, nothing is deployed, and no production staff
identity is created.

## Where it lives, and why not under `/staff/events`

Two different authorities exist in this system, and they are not the same
permission:

| | Authority | Service route | Website |
| --- | --- | --- | --- |
| **Event staff** | a per-event grant to work a door: prepare a scanner pack, activate a phone, resolve an admission conflict | `/v1/event-staff/...` | `/staff/events` (PR #50, the offline scanner) |
| **Event administration** | an `accqui`-scope permission to create an event, set the price floor Accqui sells against, and change the allocation Accqui paid for | `/v1/staff/...` | **`/staff/event-administration`** (this change) |

`services/events-ticketing/src/authorization.js` is explicit that the second is
never implied by a partner claim or a per-event grant. Putting both surfaces on
one route would say the opposite in the first place a reader looks. It also
means this change and PR #50 touch no file in common.

## What was added to the service

Three READS, because the screens needed to look at things nothing could look at.
No new mutation: create, update, allocation, transitions and audit already
existed and are used unchanged.

| Route | Why it did not exist before |
| --- | --- |
| `GET /v1/staff/events/:id/orders` | An allocation change refused as "below the 12 already committed" was unactionable: nothing could name those twelve. |
| `GET /v1/staff/orders/:id` | The staff recovery operations all require a `memberRef` in their body, and no endpoint told anyone what it was. `GET /v1/staff/orders/{uuid}` previously fell through to 404. |
| `GET /v1/staff/tickets?reference=` | "A customer is on the phone with reference ABCDE-12345" had no answer. |

Each is authorized like every other staff route, and a refused read is recorded
in `ticketing.audit_events` exactly as a refused change is.

**Two projections, not one with a flag.** `staffTicketView` is written out in
full beside the owner's `ticketView` rather than derived from it by deleting a
key, because the field it must never regain is `credential` — the QR payload,
which is a bearer capability. A projection built by subtraction silently
re-acquires whatever a future column adds. `OrdersRepository.getForStaff` is
likewise a separate method from `get(orderId, memberRef)`, not a boolean that
switches ownership checking off.

**The reference is a prefix of the id.** `ticketReference` derives ten hex
characters from the ticket UUID, so the lookup is a prefix match rather than a
second stored identifier that could drift. A COMPLETE reference is required: a
three-character search would be an enumeration oracle over every ticket sold.

## Authorization

> **Superseded by PR #69.** This section described the shared-token state. Staff
> are now individuals: each is verified at the existing authentication boundary
> and must hold a row in `ticketing.administration_grants`, checked on every
> request. See `docs/architecture/events-staff-identity.md`. What remains true
> below: the subtree fails closed, the credential never reaches a browser, and
> no TalentOS admin, partner or customer is automatically authorized.

The website fails closed. `administrationMode()` returns "off" — and the whole
`/staff/event-administration` subtree returns 404 — unless the Events preview
guard passes (`NODE_ENV !== "production"` **and**
`EVENTS_PREVIEW_ENABLED === "true"`) **and** `EVENTS_STAFF_ADMIN` names a mode
exactly. Measured against a production build: with it absent every page and the
artwork route answer 404, while the customer preview is unaffected.

**The credential never reaches a browser.** It is read from the process
environment inside `server-only` modules and sent as an `Authorization` header
server-to-server. It is never rendered, returned, logged or put in a URL.

**A server action is a public endpoint.** The layout's `notFound()` hides the
screens, not the actions, which are reachable by their generated ids whether or
not a page rendered — so every action re-checks availability itself, and the
service checks the credential again on the other side.

**This is not a staff identity.** A shared bearer token proves that whoever
holds it configured this preview; it does not say who they are, and the service
labels the actor `development` for that reason. No Supabase session, no
`profiles.role` and no partner claim is consulted anywhere: a TalentOS admin
does **not** get Events permissions from this change.

## The rules the screens hold to

- **An allocation is never reduced below commitments.** Refused by the service
  with the real numbers ("below the 3 tickets already committed (3 held, 0
  sold)"), and refused again by a database trigger. Refused means unchanged.
- **No per-person purchase cap.** `maxPerAccount` is still refused by name with
  an explanation, and no field here reintroduces it.
- **`expectedVersion` on every mutation**, so two administrators cannot silently
  overwrite each other and a quote frozen against version 4 is not honoured
  against a version 5 nobody accepted.
- **Publishing and closing sales are the only lifecycle changes offered.**
  `CANCELLED` is a valid transition in the service and is deliberately absent
  from this UI: event cancellation is excluded from this increment. Releasing,
  settling, refunding and cancelling an order are likewise absent — each needs
  someone to establish first that a payment cannot still succeed.
- **The support wording is unchanged**: "For a refund or cancellation request,
  email ola@accqui.com."
- **A door time is a time at the venue.** Wall-clock input is converted through
  the event's own IANA zone, in two passes, so an evening within an hour of a
  clock change does not resolve an hour out. Opening an event and saving it
  untouched does not move it.
- **Customer navigation is untouched.** My tickets stays inside the
  Partners/Events journey; administration has its own header and is not linked
  from any customer surface.

## Artwork: a DEVELOPMENT stand-in for Cloud Storage

**Real:** the data model. `ticketing.events.artwork_object` holds an object
NAME, never bytes and never a signed URL, exactly as it will when the object
lives in Cloud Storage. The name is chosen by the SERVER —
`events/<eventId>/<sha256-of-the-bytes>.<ext>` — so a caller cannot point one
event's artwork row at another event's object and cannot traverse out of its
prefix. Uploads are checked against a short allow-list on the declared type AND
the file's own leading bytes, and capped at 5 MB.

**Simulated:** the storage. Bytes go to a directory named by
`EVENTS_DEV_ARTWORK_DIR` and are served by a development-only route on the same
origin. There is **no bucket, no IAM, no signed URL, no lifecycle policy, no CDN
and no Cloud Storage credential anywhere in this codebase.** Nothing here is
evidence that hosted artwork storage works. The real one is plan item 3's
"Artwork storage (Cloud Storage)" and it is not built.

The customer listing and detail page now show official artwork when an event has
one, layered over the existing generated gradient so a missing or unreachable
image leaves a coloured card rather than a broken-image icon.

## Evidence

Local, against real PostgreSQL 16 on an isolated database.

- `staff-administration.integration` **13/13** — the production authority still
  refusing; 401 unauthenticated and 403 wrong-token on all three new reads; a
  refused read recorded in the audit trail; a customer session refused; orders
  scoped to their event; 404 for an unknown event rather than an empty list; one
  order readable without knowing the member while the customer's own route stays
  member-scoped; a complete reference required; and no `credential` in either
  staff projection.
- Whole Events service suite **317/317** as the restricted `ticketing_api_local`
  / `ticketing_worker_local` roles (304 before, +13).
- Website unit **1,117/1,117** (1,093 before, +24): the zone conversion in
  winter, summer, either side of both clock changes, round-tripping through the
  edit form; artwork names refusing traversal, absolute paths and foreign
  prefixes; and availability failing closed in every direction.
- Browser, against the running service and database, **7/7**
  (`events-staff.spec.ts`): create → edit → publish → **find it in customer
  discovery** → close sales; the draft genuinely absent from discovery before
  publication; an allocation below commitments refused and unchanged, a raise
  allowed; field-level validation with what was typed still in the form; orders
  and tickets read, a partial reference refused, a complete unused one finding
  nothing, and no `ACQT1` credential anywhere in the page; artwork stored,
  served, and visible on the customer card; a non-image refused despite claiming
  `image/png`; an unknown event 404.
- No regression: Events journey **43/43** (sample mode), payments/tickets
  **13 passed, 1 skipped** (connected, against CI-equivalent seed data), lint
  **0 errors** (20 warnings, identical to the base branch), both type-checks,
  production build with the CI environment values.

**Found by testing, not by reading:** React resets an uncontrolled form once its
action resolves, so a refused submission handed back an EMPTY form — which would
have wasted the service's careful "every problem at once" validation, since
acting on it meant retyping everything. The action now echoes what was
submitted and the form restores it. Separately, the create page was being
prerendered at build time, which would have baked in a permanent 404; the
subtree is now explicitly dynamic.

## Configuration

Website (all development-only; none has a default that switches anything on):

| Variable | Meaning |
| --- | --- |
| `EVENTS_STAFF_ADMIN` | exactly `"session"` (individuals) or `"development"` (shared token); anything else is off — see PR #69 |
| `EVENTS_DEV_STAFF_API_TOKEN` | the service's `EVENTS_DEV_STAFF_TOKEN`, ≥ 24 characters |
| `EVENTS_DEV_STAFF_ACTOR` | who the banner says the changes are attributed to |
| `EVENTS_DEV_ARTWORK_DIR` | the development artwork directory; unset switches upload off, administration still works |

Service: unchanged (`EVENTS_DEV_STAFF_AUTH`, `EVENTS_DEV_STAFF_TOKEN`,
`EVENTS_DEV_STAFF_ACTOR`).

## Still missing before anything hosted

1. ~~**Real staff identity**~~ — built in PR #69: individual sign-in through the
   existing boundary, plus an explicit Events grant checked on every request.
2. **Cloud Storage artwork**, replacing the stand-in above.
3. Event cancellation, refunds and order recovery from this UI — all excluded by
   decision; requests remain manual via ola@accqui.com.
4. Pagination. Every staff list is capped (200 events, 200 orders, 20 ticket
   matches) with no cursor, which is the existing convention and is fine at the
   current size.
