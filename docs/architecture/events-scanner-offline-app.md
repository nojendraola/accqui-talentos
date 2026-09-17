# Events offline scanner: development increment

Status, 17 September 2026:
- **Branch:** `claude/events-scanner-app`, stacked on `claude/events-scanner-verification` (#49).
- **Scope:** development preview only; every surface fails closed outside it.
- **Timing:** development configuration only. Production timing is not approved.
- **Not merged, not deployed.**

Operating rules: `events-scanner-operating-policies.md`. Cryptographic core, pack format and
admission decision: `events-scanner-verification-core.md`.

## 1. What exists

| Area | Where | What it does |
| --- | --- | --- |
| Schema | `services/events-ticketing/db/010_offline_scanning.sql` | See the first table below |
| Service | `services/events-ticketing/src/scanning.js`, routes in `api.js` | See the second table below |
| Event-staff identity | `authorization.js` | Production refuses. Development takes `x-accqui-dev-staff-ref` behind `EVENTS_DEV_EVENT_STAFF_AUTH`, labelled `development-unverified` |
| Staff screens | `/staff/events`, `/staff/events/[eventId]` | See the third table below |
| Phone | `/scanner` (`ScannerApp`, `CameraScanner`, `store.ts`, `public/scanner-sw.js`) | See the fourth table below |
| Worker | `worker.js` | At the checkout deadline, asks the payment provider about each open payment and records what it found. It may **not** write payment records |

**Migration 010:**

| Addition | Rule |
| --- | --- |
| `events.sales_closed_at` | Stamped by the database at the `SALES_CLOSED` transition |
| `event_staff_grants` | `EVENT_MANAGER` and `SCANNER_OPERATOR`; revoked by timestamp, never deleted |
| `scanner_devices` | Stores only the secret's hash. **One `ACTIVE` per event** (partial unique index). The trigger allows only `REGISTERED→ACTIVE|RETIRED` and `ACTIVE→SURRENDERED`, so there is no remote replacement |
| `scanner_packs` | Immutable; `DEVELOPMENT` trust domain only |
| `ticket_admissions` | **At most one per ticket**, and one per device sequence |
| `admission_conflicts` | A second admission is kept for review. Evidence cannot be edited or deleted |
| `event_checkout_reconciliations` | Records each check with the provider after the deadline |

**Service (`scanning.js` and its routes):**

| Function | Behaviour |
| --- | --- |
| Grants | Created by Accqui staff |
| Per-event role checks | Run on every request |
| Close sales | Stops new reservations |
| Checkout deadline | After it, no new payment attempt; an attempt already open is reconciled, not refused |
| Readiness | Lists every blocker **per order**. There is no exclusion option |
| Registration | Returns the device secret once |
| Activation | Refused while another device is `ACTIVE` |
| Pack preparation | Binds the pack to device, version and epoch; expiry is event end + grace |
| Device credentials | `Authorization: Scanner <id>.<secret>` |
| Pack download and acknowledgement | The acknowledgement comes from the device |
| Idempotent admission sync | See below |
| Surrender | Requires every sequence received, no open conflicts, and a local disable reported first |

Idempotent admission sync answers per record:
- `accepted` or `duplicate`;
- `conflict` (a second admission of the same ticket, kept for review);
- `rejected`: `invalid_record`, `unknown_ticket`, `unknown_pack`, `sequence_reused` or `record_id_reused`.

**Staff screens:**

| Screen | Contents |
| --- | --- |
| `/staff/events` | Events the staff member holds a role for |
| `/staff/events/[eventId]` | Sales and checkout deadline; readiness blockers; devices; packs; admissions received; conflict resolution; limitations |

On the event screen:
- **Packs** show server-recorded and scanner-acknowledged in separate columns.
- **No button** retires or replaces an active device, and none excludes an order.

**Phone (`/scanner`):**

| Feature | Behaviour |
| --- | --- |
| Pairing | The event manager selects **Pair a new phone** on the staff screen, which shows a one-time pairing code (QR and text) carrying the device secret. The phone scans or pastes it and checks it with the server before storing it. The phone never calls a staff action; the same-origin route forwards only device-authenticated paths |
| Readiness gate | **No ADMIT and no "Offline ready"** unless storage passes its integrity check, the browser has **granted persistent storage**, and a verified pack is valid now. "Offline ready" also needs the pack acknowledged and a **complete saved copy of the page and every asset it references** (`offline-shell.ts`), not merely a service worker in control |
| Lost storage | Device record, journal or counter missing, or behind the server: the phone stops, records the loss locally (it survives a reload), reports it when online, uploads whatever admissions survive, and never offers to pair a clean scanner in its place |
| Pack install | Verify → store → **read back and re-verify** → acknowledge |
| Scanning | Camera (`getUserMedia`, video only; `BarcodeDetector` or jsQR), scanner input (hardware or pasted) and manual reference |
| Recording | **Atomic** (below) |
| Sync | Automatic when online, or on demand |
| Handover | Sync → no conflicts → disable locally → surrender → forget |
| Offline reload | The service worker (scope `/scanner`) caches the page and static assets, never `/api/` |

Atomic recording:
- One IndexedDB transaction reads the device, the ticket's journal entry and the sequence, then
  writes the record and the new counter.
- A unique `ticketId` index lets only one tab win.
- **"ADMIT" is shown only after that transaction completes**, with `durability: "strict"`.
- The same transaction refuses if the device record is gone, a loss is recorded, or the journal
  count no longer matches the counter.

**Storage loss on the server (migration 011):**
- A device's report is permanent.
- It then cannot download or acknowledge a pack or surrender, and blocks preparation while active
  (`DEVICE_STORAGE_LOST`).
- It can still upload surviving admissions.
- Clearing the report, or surrendering after it, is refused even by hand.
- The staff screen shows **"Pause digital admission for this event and escalate"**.

**Clearing all site data** cannot be detected on the phone itself: it looks like a new phone. The
server then refuses to activate it while the old device holds authority. Both the phone and the
staff screen say that if this happened, admissions may be lost and the event must be escalated.

**Staff screen additions:**
- **Unrecorded payments:** a plain explanation, with the reconcile button beside it, when the
  deadline check found payments the provider reports as paid but not yet recorded.
- **Waiting phone:** a warning when a phone is waiting while another holds authority.

**Other fixes:**
- **Cookie notice:** it no longer floats over controls on `/scanner` and `/staff/*`; there it sits
  in the page flow.
- **Loopback binding:** the scanner demo stack now binds to `127.0.0.1` (`HOST` for the service,
  `--hostname` for the website).

## 2. Development timing configuration

Set on the service and the worker. Without all three, no pack can be prepared and no deadline is
enforced. Production ignores them.

| Variable | Meaning | Demo value |
| --- | --- | --- |
| `EVENTS_DEV_SCANNER=true` | Enables development timing | |
| `EVENTS_DEV_SCANNER_CHECKOUT_WINDOW_SECONDS` | After sales close, how long a checkout in progress may still **start** paying | 10 (CI 5) |
| `EVENTS_DEV_SCANNER_EARLIEST_PREPARATION_SECONDS_BEFORE_START` | The **earliest** a pack may be prepared, counted back from the start. It is not a limit on pack age while scanning | 2,592,000 (30 days) |
| `EVENTS_DEV_SCANNER_PACK_GRACE_AFTER_END_SECONDS` | Packs are valid until the **event's own end time** plus this | 7,200 (2 h) |

Website: `EVENTS_DEV_EVENT_STAFF_REF` (the development staff identity) and
`NEXT_PUBLIC_EVENTS_SCANNER_ACCEPT_DEV_KEYS=true` (a development build accepts the `DEVELOPMENT`
trust domain; a production build never does).

## 3. Limitations recorded

- **A manual cash refund does not change ticket validity.** There is no refund or cancellation
  state, and packs keep listing the ticket as admissible. The manual admission procedure for
  refunded tickets must be decided before live use.
- **A lost, broken or unreachable active device cannot be replaced remotely.** Digital admission for
  that event stays paused until the device is recovered and surrenders; escalation decides venue
  operations outside the app.
- **Identity:**
  - Event staff identity and device registration are development-only.
  - The shared Supabase↔Rewards bridge is merged, but this service does not use it.
  - Production event-staff authorisation does not exist.
- **The worker cannot record payments** (confirmed by the product owner, 17 September 2026: worker
  database permissions stay unchanged). A success the provider reports at the deadline blocks
  preparation until an authorised event manager presses "Reconcile open payments now". The staff
  screen explains why.
- **Storage:**
  - Browser storage durability is conditional.
  - Scanning requires `navigator.storage.persisted()` to be true. On one iPhone (17 September 2026)
    the scanner opened from the Home Screen was granted it and could scan; other iOS versions and
    Safari tabs are not verified.
  - Clearing all site data is detectable only on the server side, as above.
- **Browsers:**
  - The Claude app's built-in browser cannot register service workers ("unknown error when
    fetching the script"), so its offline reload was not demonstrated there.
  - Automated tests use Chrome through Playwright. One iPhone (Safari, Home Screen app) was tested by
    hand; results in `events-scanner-phone-testing.md`.
- **Not tested:**
  - Android Chrome (no device available);
  - other iPhones and iOS versions;
  - real storage eviction, and the storage-loss cases on a physical phone;
  - sustained offline operation;
  - production keys.
- **Release blocker, CLOSED 17 September 2026: "Offline ready" on a first install without an offline
  page copy.** Fixed in `3718ce6`; CI run 35220321114 (`2e0fc3a`) passed; verified by its exact scenario on
  an iPhone 14 Pro Max, iOS 26.6.2 (see `events-scanner-phone-testing.md`, re-test).
  - **What happened (real iPhone, 17 September 2026):** the Home Screen app was opened once, paired,
    downloaded its pack and scanned, all in that one page. It showed **Offline ready**. Offline, iOS
    reloaded the app and it could not open ("FetchEvent.respondWith received an error: Error: offline
    and not cached"). Admissions were not lost, and no false ADMIT was shown, but the door phone was
    stuck until it had a connection again.
  - **Cause:** the page that registers the service worker never passes through it, so no page copy
    was saved until a later navigation. Readiness only checked that a worker was in control. Every
    automated test reloaded the phone online before going offline, which always saved a copy.
  - **Fix:** the app asks the worker to save a complete page copy (`cache-scanner-page`) and shows
    Offline ready only once `offline-shell.ts` finds the page and every asset it references in the
    cache.
  - **Coverage:** `events-scanner-offline-first-install.spec.ts`: exactly one `/scanner` load online,
    then an offline reopen in a new tab must start the paired scanner. It fails on `b528f01` with
    `net::ERR_FAILED` after Offline ready was shown, and passes with the fix (local Chrome, headless and
    headed). `tests/unit/events-scanner-offline-shell.test.ts` checks the worker and the check agree
    on cache name, page key and asset rule.
- **Fixed with it: a stale green ADMIT after handover.** On the same iPhone, "ADMIT · saved as #3"
  stayed under the pairing form after the phone surrendered. When the phone cannot scan, only
  refusals stay on screen; handover clears the result. Covered by the same spec.
- **Release blocker, CLOSED 17 September 2026: offline reload after the database is deleted.**
  - **What happened:** in GitHub Actions' headless Chromium, an OFFLINE reload right after the
    scanner's IndexedDB database was deleted left the page on "Checking scanner storage… (starting)":
    no ADMIT and no Offline ready, but also no escalation message. React never hydrated.
  - **Cause (measured):** Next 16's development server turns on the React debug channel
    (`experimental.reactDebugChannel`). Hydration then waits for debug data sent over the dev
    server's WebSocket, or, for a document served from a cache, for a sessionStorage copy keyed by
    that document's request id (missing: the page calls `location.reload()`). Offline there is no
    WebSocket. The CI trace shows the service worker's network fetch for that one reload was NOT
    taken offline, so a fresh document arrived and waited forever. Earlier offline reloads received
    the cached copy that tab had already hydrated, so they started.
  - **Also affected:** reopening `/scanner` offline in a NEW tab (a phone relaunching the app): the
    cached page reloads itself hundreds of times and never reaches the storage checks.
  - **Fix:** `experimental.reactDebugChannel: false` in `next.config.ts` (development server only;
    no guard changed). The scanner's own fail-closed logic was not at fault.
  - **Coverage:** `events-scanner-offline-reload-blocker.spec.ts` (release-blocker tests): same-tab
    offline reload, new-tab offline reopen, and same-tab reload with a fresh document (the CI
    condition, forced and asserted). Locally, desktop Chrome headless and headed: the last two fail
    without the fix and all three pass with it. The online-reload step in
    `events-scanner-offline.spec.ts` stays as separate coverage.
  - **Verified since:** CI run 35212989118 on `b528f01` (bundled headless Chromium): all three
    release-blocker tests passed. On the iPhone, closing the Home Screen app completely and reopening
    it offline started the scanner straight away with its saved admissions (no reload loop).
  - **Verified on a physical phone:** the exact case on the iPhone 14 Pro Max, iOS 26.6.2, commit
    `2e0fc3a`: paired, durable storage, verified pack, one unsent offline admission; the scanner database
    deleted (marker kept); a same-page offline reload and then a full close and reopen offline. Both
    times the phone stopped with "Stop scanning with this phone" (DEVICE_RECORD_MISSING), no Offline ready,
    no scanning, no pairing form, no reload loop; online again it stayed stopped. The server kept 0
    admissions (nothing invented or "recovered").
  - **Development-only:** a production build cannot run the scanner at all (the preview guard refuses in
    production).
- **Fixed after the phone test (`87eb179`; not yet re-checked on a phone): the lost phone's counter read
  "Not yet sent: 0".** After the database was lost, the status card counted an empty journal and showed 0,
  which read as "nothing pending" on a phone that had just lost an unsent admission. It now reads "Saved
  scans: unknown · Not yet sent: unknown · some may have been lost", listing any still-readable records
  separately. The storage-loss e2e tests assert it; on `3718ce6` they fail with the counter reading "0".
- **Limitation confirmed on the phone: a phone whose database is gone cannot report the loss.** Its device
  credentials were in that database, so the server keeps showing the device ACTIVE with no loss report
  and no admissions. The phone says so ("report cannot be sent from this phone… tell the manager in
  person"). The server still refuses to activate a replacement while that device holds authority.
- **Original stack exposure (resolved 17 September 2026):** with the product owner's approval the
  original development stack (:8100, :3000) was restarted bound to 127.0.0.1.

## 4. Evidence (what ran where)

| Check | Where | Result |
| --- | --- | --- |
| Service suite incl. `scanning.test.js` (12, with storage loss) on real PostgreSQL, as the restricted API and worker roles, and HTTP authorisation | Local, this worktree | 304/304 |
| Unit tests (Vitest) | Local | 1,080/1,080 |
| `tsc`, eslint on changed files | Local | Clean |
| `events-scanner-offline.spec.ts`, three tests (offline flow; camera, reference, race, handover; storage loss and persistence), Chrome via Playwright | Local, **desktop Chrome, not a phone** | 6/6 over 2 repeats |
| Phone gateway restrictions (`phone-proxy.mjs`) | Local self-test | Allowed paths 200/401; staff and member paths 404; a client not on the allow-list is dropped. A `..` path bypass found and fixed 17 Sep; 16 bypass probes then 404 |
| Release-blocker specs (`…-reload-blocker`, `…-first-install`) and the original spec, 7 tests | Local, desktop Chrome headless (first-install also headed) | 7/7 with the fixes; the first-install test fails on `b528f01` |
| Scanner unit tests (Vitest) | Local | 53/53 |
| Same specs, headless Chromium | CI Events job | `b528f01`: 6/6 (run 35212989118); `2e0fc3a`: 7/7 including the first-install test (run 35220321114) |
| Production build | CI general job | See the PR |
| Physical iPhone 14 Pro Max, iOS 26.6.2 (Safari, Home Screen app) | Hand test, 17 Sep 2026 | See `events-scanner-phone-testing.md`: steps 1–8 at `b528f01` (two defects found); fixes re-tested at `2e0fc3a` on a verified-clean install; database-deletion case passed; counter defect found there, fixed in `87eb179` (not re-checked on a phone) |
| Android Chrome | **None** | No device available |

The demonstration covers:
- close sales;
- register a phone, activate it, prepare the pack after the deadline;
- install and acknowledge the pack;
- go offline and scan a test ticket: **ADMIT, saved as #1**;
- scan it again: refused;
- **reload while offline**: served by the service worker, still refused;
- reconnect and synchronise: server count 1; a resent record answers `duplicate` and the count
  stays 1.

The second test covers:
- a **camera** scan with Chromium's fake camera fed a QR video;
- a manual reference;
- **two tabs racing** on one ticket: exactly one ADMIT;
- a replacement refused while the first device is active;
- **handover** (sync, disable, surrender);
- the replacement's new pack refusing both admitted tickets while offline.

The third test covers storage:
- without persistent storage: the pack installs, but there is no Offline ready and no scanning;
- the journal lost offline: the phone stops, with no scanning and no pairing;
- the database then lost too: the loss is still remembered, and nothing claims the unsent
  admission was recovered;
- everything cleared: the phone re-pairs as a new device, and the server and staff screen refuse to
  activate it;
- storage behind the server: reported, staff alert shown, preparation blocked.

## 5. Running the demonstration

Scripts live outside the repository in `~/Documents/Codex/2026-09-16/accqui-events/run/scanner-demo/`.
The stack runs its own database `events_scanner_dev`, the service on :8110, a worker, and the
website on :3100. It does not touch :8100/:3000 or `events_ticketing_dev`.

```
run/scanner-demo/start.sh      # DEMO_CHECKOUT_WINDOW_SECONDS=10 to shorten the window
run/scanner-demo/seed.mjs      # optional: an event with two test tickets
open http://localhost:3100/staff/events   and   http://localhost:3100/scanner   in Chrome
run/scanner-demo/stop.sh
```
