# Events offline scanner: operating rules and pending values

Status, 17 September 2026:
- **Operating rules:** confirmed by the product owner (§2).
- **Timing values:** still pending approval (§3). Development uses explicit development settings.
- **Implementation:** a development increment exists (`events-scanner-offline-app.md`). Nothing is
  enabled in production.

This replaces the earlier O1/O2/O3 drafts in `events-ticketing-v1.md` ("Offline admission") and
`EVENTS_TICKETING_DESIGN_REVIEW.md` wherever they differ.

## 1. Why these rules exist

A door phone may have no signal:
- **The QR code** proves offline that Accqui issued a ticket for this event. It cannot prove the
  ticket is still wanted or not already used.
- **The pack** supplies those facts: the event's ticket list, signed by Accqui and downloaded
  while online. A pack is a snapshot, so it goes stale.
- **A disconnected phone** cannot be reached or switched off by the server.

## 2. Confirmed operating rules

### 2.1 One active offline scanning device per event
- Only one device holds the event's offline scanning authority at a time. Two offline devices
  cannot see each other's scans, so one ticket could be admitted twice.
- There is **no separate one-entrance restriction**. The limit is one active device, not one door.
- A copied browser profile or restored storage cannot be ruled out cryptographically, so custody
  of the device is also an operational duty.

**For staff:** one named person holds the event's scanning phone.

### 2.2 Handover, and what happens without one
A replacement device is prepared **only after** the old device has, in order:
1. synchronised every admission to the server;
2. had any conflicts resolved;
3. been disabled locally, so it can no longer admit;
4. surrendered its authority to the server.

If any step cannot happen (old phone lost, broken, unreachable or unsynchronised):
- **pause digital admission** for the event and **escalate**;
- **no takeover** based only on a supervisor's remote approval, because the server cannot
  immediately disable a disconnected phone and it may still be admitting;
- no silent or time-based failover.

Consequence: digital admission for that event stays paused until the old device is recovered
and completes the handover. What happens at the venue meanwhile is decided by the escalation,
outside the app.

**For staff:** swap phones only where the old phone has signal, and let the handover finish before
using the new phone. If the phone is lost or dies unsynchronised, stop scanning and escalate.

### 2.3 Server-recorded vs scanner-acknowledged ticket changes
A ticket change has two separate states, and screens must show which one applies:
- **Recorded on the server:** the change exists in Accqui's database.
- **Acknowledged by the scanner:** the active device has installed a pack version containing
  the change and reported that version back.

Until acknowledgement, the offline device still works from its older pack. Nothing may claim that
an offline phone learns of a change immediately.

**For staff:** "recorded" does not mean the door knows. Only "acknowledged by the scanner" does.

### 2.4 Checkout deadline and pack preparation
- **A checkout deadline triggers payment reconciliation** with Stripe. It never automatically
  releases inventory or points while the payment may still complete.
  - Release still requires the provider to confirm the payment cannot succeed (as today, #46).
- **A pack is prepared only when every order for the event is resolved:** paid and issued, or
  safely released.
  - Unresolved payments **cannot be bypassed** by excluding orders from the pack.
  - A payment that stays unresolved blocks pack preparation and is escalated.
- **Implemented in development** (`events-scanner-offline-app.md`):
  - After the deadline no new payment attempt starts.
  - The worker asks the provider about every open payment and records what it found.
  - Staff "Reconcile open payments now" records provider-confirmed successes through the booking
    service; the worker is not allowed to write payment records (a deliberate role boundary).
  - Nothing is released on a timer.

### 2.5 Refunds and cancellations
No refund or cancellation feature exists or will be built. Requests are handled manually.

**Recorded limitation:** a manual cash refund alone does NOT change ticket validity. There is no
refund or cancellation state, so every pack keeps listing a refunded ticket as admissible. The manual
admission procedure for that case will be resolved before live use, and must not become a refund or
cancellation feature.

## 3. Timing: how it works, and the values still pending approval

The development build uses explicit development settings for all of these
(`events-scanner-offline-app.md` §2). None of the values below is approved for production.

### 3.1 Why sales would close two hours before the event
Nothing in the system requires two hours; the number was a conservative buffer. Before the final
pack, these must happen in order:
1. Checkouts already in progress get their checkout window to start paying.
2. The worker checks any still-open payment with the provider.
3. A person resolves whatever is left, for example:
   - an abandoned 3-D Secure payment cancelled through Stripe and then released;
   - a success recorded through "Reconcile open payments now";
   - an abandoned fulfilment job.
4. The pack is prepared.
5. The phone downloads and acknowledges it.

Measured in the development demonstration, steps 4 and 5 take seconds and card payments settle in
seconds. **Only step 3 is unbounded**, because it depends on a person and on the provider. Two hours
guards against that plus travel to a venue without signal. If the pack is prepared at the venue
with signal, much less is needed.

### 3.2 Online preparation closer to doors: yes, supported
- **Any time:** a pack can be prepared once sales are closed, the checkout window has passed and
  every blocker is resolved. That includes at the venue minutes before doors, if the phone can
  download and acknowledge it.
- **More than once:** a newer version can be prepared for the same active device, even during
  admission. Synchronise first, so earlier scans appear as already admitted.
- **Keeping its journal:** the phone keeps its journal across pack versions, so it never re-admits
  what it recorded.
- **Until acknowledged:** the phone scans from the pack it has.

### 3.3 What "24 hours" means
The earlier draft was ambiguous. There are now two separate settings, and neither limits a pack's
age while scanning:
- **Earliest preparation:** a pack cannot be prepared more than N before the event starts. This is
  the "24 hours" recommendation. It limits how stale the ticket list can be at doors.
- **Expiry:** a pack admits nobody after the event's own end time plus a grace period.

A pack prepared within the allowed window stays usable until expiry, however long the event runs.

### 3.4 Long events
- **Expiry:** tied to the event's `ends_at`, not a fixed duration. A 12-hour event, or a multi-day
  event with a multi-day `ends_at`, keeps its pack valid until that end time plus the grace period.
- **Changed end time:** if the end time changes, prepare a new pack online. The phone must download
  and acknowledge it before the new expiry applies.
- **Validity start:** a pack is valid from its preparation time.

### 3.5 Values pending approval
| Decision | Recommendation |
| --- | --- |
| **Sales cutoff** | **60 minutes before doors** when the pack will be prepared at the venue with signal; **2 hours** when it must be prepared before travelling. Earlier per event allowed |
| **Checkout window** after the cutoff | **30 minutes**, then no new payment attempts and a provider check (never a release) |
| **Earliest preparation** | **24 hours before the event starts** |
| **Pack expiry** | **Event end + 2 hours** |
| **Worker recording provider-confirmed payments at the deadline** | **Keep it with staff/booking service** (current), unless you want the worker's database role widened |

## 4. Identity: what exists and what the scanner still needs

Checked against code on `main`, 16 September 2026.

**Exists, and shared across products (merged: accqui-mobile #1 and #6, accqui-talentos #36):**
- **The identity bridge.**
  - It verifies a Supabase web session: ES256 via JWKS, issuer `<project>/auth/v1`, audience
    `authenticated`, anonymous users refused.
  - It maps the session to a Rewards member through
    `accqui.members.external_auth_subject = supabase:<uuid>`.
  - The website's Rewards gateway uses it.
  - It is off unless configured (`SUPABASE_AUTH_PROJECT_URL`); its docs record staging only.
- **Roles reachable through it:**
  - member;
  - Supabase super-admin (live `profiles.role` check);
  - partner staff (owner, manager, staff or readonly, for merchant partners).
- **Not reachable through it:** the Accqui operator roles (`accqui_role`), which today come only
  from Firebase claims.

**Built for development only** (this increment): per-event grants (`EVENT_MANAGER`,
`SCANNER_OPERATOR`) checked on every request; scanner device registration with a device secret;
one-active-device activation; surrender. The staff IDENTITY is a development header labelled
unverified; production refuses.

**Still absent in production:**
- **Identity:** the Events service is not connected to the bridge. Its production member,
  staff and event-staff authorizers refuse every request.
- **Staff identity:** there is no production way to prove someone is an Accqui events operator. The
  grants table and device credentials exist, but are reachable only through the development
  identity. (Partner-staff access is not event staff access.)
- **Accqui staff scoping:** Accqui staff endpoints (grants, events) still use one all-or-nothing
  development staff check.
