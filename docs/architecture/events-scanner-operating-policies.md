# Events offline scanner: operating policies O1, O2, O3 (PROPOSED, NOT APPROVED)

Status: **recommendation only, 16 September 2026.** Nothing here is implemented, and nothing that
depends on it (packs, admission records, revocation, handover) may be built until each policy is
approved. It refines the earlier drafts in `events-ticketing-v1.md` ("Offline admission") and
`EVENTS_TICKETING_DESIGN_REVIEW.md`, and it follows two recorded decisions (`DECISIONS.md`):
- one active offline scanner per event, with no silent failover;
- automated refunds are deferred, so manual handling coordinates cash, points and ticket invalidation.

## Why these decisions exist

The door phone may have no signal. The verification core (#49) can prove offline that a QR code
is a genuine Accqui ticket for this event. It **cannot** prove the ticket is still valid
(not refunded) or not already used. Those facts come from a **pack**: a snapshot of the event's
tickets, downloaded while online. A snapshot goes stale, so three questions follow:
- **O1:** when is the snapshot taken?
- **O2:** what happens to changes after it?
- **O3:** how does the snapshot move to another phone?

## O1: sales freeze and pack preparation

**Recommendation.**
1. **Sales close** at a per-event cutoff. The default is **2 hours before `starts_at`**. Staff may
   set an earlier cutoff, but not one later than 60 minutes before the start.
   - The cutoff blocks new reservations and new payment attempts.
   - The event page shows the cutoff time.
2. **In-flight payments:** checkouts already paying get **30 minutes** to finish. After that, open
   payment attempts are cancelled through the existing provider flow (#46).
3. **Preparation is refused** while any order for the event is unresolved:
   - `RESERVED` or `PENDING_PAYMENT` with an open attempt;
   - settled but tickets not yet issued;
   - Stripe `processing`.

   A staff member resolves each one. The only escape is an **explicit, recorded exclusion** of that
   order, which is then handled manually (the customer cannot enter with it).
4. **Pack contents:** event, version, authority epoch, ticket ids and status, and public verification
   keys, in a signed manifest with a count and hash. There is **no customer name or email**.
5. **Validity:** from preparation until **event `ends_at` + 2 hours**, and never more than
   **24 hours** old. An expired pack admits nobody. (`ends_at` already exists on events.)

**For staff at an event.**
- Nobody can buy tickets online after the cutoff, and there are no door sales in v1.
- Before leaving for the venue, someone prepares the pack on the door phone while online. The phone
  must show "Ready" with the ticket count and preparation time.
- If preparation is blocked, the screen names the stuck orders. A staff member resolves or excludes
  each one; they are not bypassed silently.
- Someone who bought after the pack was made cannot happen, because sales were already closed.

## O2: changes after the pack exists

**Recommendation.**
1. **Queued, not instant.** After preparation, a refund, cancellation or fraud block marks the ticket
   **"revocation pending"** on the server. It takes effect at the door only when the active phone next
   connects, uploads its scans, and installs **and acknowledges** a fresh pack. The phone tries to
   sync automatically whenever it has signal, every few minutes.
2. **Honest status.** Staff screens say "pending on door phone" until acknowledgement. They never say
   "rejected at the door" before that.
3. **Money waits** (refunds are manual today). Cash and points are returned only after one of these:
   - the door phone acknowledged the revocation; or
   - after the event, the synced scan log shows the ticket was never admitted.

   If the ticket was admitted before acknowledgement, the case goes to review. There is no automatic
   refund.
4. **Urgent cases** (safety, confirmed fraud) that cannot wait for a sync use a **door stop**:
   - the supervisor gives door staff the ticket reference;
   - the instruction, the person giving it and the time are recorded against the order.

**For staff at an event.**
- A refund requested on the day does not instantly stop the ticket. Staff tell the customer the
  refund completes after the event check.
- If the door phone has signal, the change reaches it within minutes. The staff screen shows
  "acknowledged" when it has.
- In an emergency, the supervisor tells the door person which reference to refuse. That is a human
  instruction, and it is recorded.

## O3: one active phone, and handing over

**Recommendation.**
1. **One entrance, one active phone per event in v1.** Two offline phones cannot know about each
   other's scans, so the same ticket could enter twice. Multiple entrances need online scanning or
   split ticket sets, which is later work.
2. **Planned handover** (battery, shift change) requires the old phone to be **online**:
   - it uploads every scan;
   - it surrenders its authority, which deletes its pack so it can no longer admit;
   - it is physically removed from the door.

   Only then is the new phone enabled. Its fresh pack shows those tickets as used.
3. **Lost, broken or unreachable phone.** Nothing takes over automatically, and admission pauses.
   A named **supervisor** may perform an **emergency takeover**, recording:
   - who performed it and why;
   - the old phone's last sync time.

   Then:
   - the old phone's authority is revoked on the server (its later uploads are kept as evidence
     and conflicts are flagged, but it can never admit again);
   - the new phone gets a new epoch and shows a warning: *"Scans on the previous phone after HH:MM
     are unknown. A ticket shown as unused may already have entered."* Staff then rely on
     wristbands or stamps for anyone who claims to have entered already.
4. **Custody is a person, not software.** A browser cannot prove there is only one physical phone
   (storage can be copied). One named staff member holds the door phone.

**For staff at an event.**
- Bring one charged phone and a power bank for the single entrance.
- To swap phones, do it where there is signal: sync, surrender, then enable the replacement.
- If the phone is lost or dies unsynced, doors pause until the supervisor does the recorded
  takeover. Expect to check wristbands for re-entry claims during the gap.

## Values to approve

| Parameter | Recommended |
| --- | --- |
| Sales cutoff | 2 h before start (earliest any time; latest 60 min before start) |
| In-flight payment grace | 30 min after cutoff, then cancel through Stripe |
| Pack validity | until `ends_at` + 2 h, maximum age 24 h |
| Background sync attempt | every 5 min while the phone has signal |
| Emergency takeover | named supervisor, recorded; depends on the staff identity work (ID-01) |
| Entrances in v1 | one |
