# Events offline scanner: operating rules and pending values

Status, 16 September 2026:
- **Operating rules:** confirmed by the product owner (§2).
- **Timing values:** still pending approval (§3).
- **Implementation:** none of the dependent behaviour exists. The foundation that does not depend
  on the pending values is described in `events-scanner-verification-core.md`.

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
- **Today's code** marks an expired reservation as overdue for staff and reconciles only on
  request (`POST /v1/orders/:id/payment/reconcile`). It never releases on a timer. Starting
  reconciliation automatically at the deadline is not built.

### 2.5 Refunds and cancellations
No refund or cancellation feature exists or will be built. Requests are handled manually.

**Open question for the scanner:** how a manually handled refund becomes a *server-recorded* ticket
change. Without a way to record it, the next pack still lists that ticket as admissible. The answer
must not become a refund or cancellation feature.

## 3. Values still pending approval (with recommendations)

| Decision | Recommendation | Why |
| --- | --- | --- |
| **Sales cutoff** before the event starts | **2 hours** by default; an earlier time allowed per event | Leaves time for deadline reconciliation to finish, the pack to be prepared, and the device to be acknowledged before doors |
| **Checkout window** for a payment already in progress at the cutoff | **30 minutes**, after which reconciliation starts (never release while the payment may complete) | Card payments, including 3-D Secure, normally resolve within minutes |
| **Pack freshness:** the latest a pack may be prepared before use | **No more than 24 hours** before the event starts | Limits how stale the ticket list can be |
| **Pack expiry** | **Event end + 2 hours**; an expired pack admits nobody | Covers late finishes without leaving a usable list on a phone for days |

Approving these values would allow the server-side cutoff, reconciliation trigger and pack
preparation to be designed. The handover and acknowledgement flows also need the staff
authorization in §4.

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

**Absent: scanner-specific staff authorization:**
- **Wiring:** the Events service is not connected to the bridge. Its production member and staff
  authorizers refuse every request.
- **Roles:** there is no Events staff role and no per-event scanner-operator grant.
  (Partner-staff access is not event staff access.)
- **Devices:** there is no scanner device enrollment, no authority epoch per device, and no
  surrender or handover record.
- **Scoping:** staff endpoints use one all-or-nothing development staff check, with no per-event or
  per-action scoping.
