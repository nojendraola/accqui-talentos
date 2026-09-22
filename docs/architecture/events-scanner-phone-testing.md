# Testing the development scanner on a real phone

Status, 17 September 2026:
- **iPhone Safari (Home Screen app), iPhone 14 Pro Max, iOS 26.6.2:** guided steps 1–8 at `b528f01` found
  two defects; both fixes re-tested at `2e0fc3a` on a verified-clean install; the storage-deletion case
  passed. Both release blockers closed. The lost phone's "Not yet sent: 0" counter was fixed afterwards (`87eb179`), not yet re-checked on a phone. See
  [Results](#results-iphone-17-september-2026).
- **Android Chrome:** not tested; no device available.
- **Scope:** development only, dedicated test data (database `events_scanner_dev`).
- **Never:** a public tunnel; bypassing a certificate warning.

## Why a phone cannot simply open `http://<mac>:3100/scanner`

A phone opening the Mac by its network address over plain HTTP is not a *secure context*, so the
browser withholds exactly what the scanner needs:

| Needed | Why |
| --- | --- |
| Camera | `getUserMedia` |
| Ticket and pack signature checks | Web Crypto `crypto.subtle` |
| Offline reload | Service worker |
| Persistent storage | `navigator.storage.persist()` |

The scanner therefore has to be served over **HTTPS with a certificate the phone genuinely
trusts**, or reached as `localhost` on the phone.

## Security boundaries (unchanged by phone testing)

- **Loopback only:** the Events service (:8110) and website (:3100) of the scanner stack stay bound
  to `127.0.0.1`.
- **Development staff screens and APIs** are never reachable from the phone or the Wi-Fi. Phones
  are paired from the staff screen on the Mac with a **one-time pairing code** shown as a QR code,
  so a phone never calls anything that acts as staff.
- **The phone gateway (`run/scanner-demo/phone-proxy.mjs`, outside the repository):**

  | Restriction | Detail |
  | --- | --- |
  | Listening address | **One LAN address**, never all interfaces |
  | Clients | **Only the phone's IP address**; other clients are disconnected before TLS |
  | Paths | Only `/scanner`, its static assets, service worker and manifest, and the six device-authenticated `/api/events-scanner/*` paths. Everything else answers 404 without reaching the website |

  Self-tested 17 September 2026:
  - scanner pages answer 200, and the device API answers 401 without credentials;
  - `/staff/events`, member pages and staff APIs answer 404;
  - a client that is not on the allow-list is dropped.

  **Fixed before any phone connected (17 September 2026):** the allow-list judged the raw path, but the
  website resolves `..` itself, so `/_next/static/../../staff/events` returned the staff page (200).
  The gateway now refuses dot segments, encoded dots, slashes, backslashes and percent signs, `//`, and
  any path that normalises differently. `/_next/image` was removed (the scanner uses no optimised
  images, and that endpoint fetches other site paths). Re-tested: every scanner asset 200, the device
  API 401, and 16 bypass probes 404.
- **Test data only:** a dedicated database `events_scanner_dev` with test tickets. The main
  development database and the £30 booking are not touched.

**Found and fixed while preparing:** the scanner demo stack listened on all network interfaces. It
now binds to `127.0.0.1`. The original development stack (Events service :8100, website :3000) was
restarted bound to loopback with the user's approval.

## Options

### Android Chrome over USB (recommended for Android; no certificates, no network exposure)
Chrome's USB port forwarding makes `http://localhost:3100/scanner` on the phone reach the Mac's
`127.0.0.1:3100`. `localhost` is a secure context, so camera, crypto, service worker and storage
all work.

**Needs:**
- a USB cable;
- on the phone, *Developer options* and *USB debugging* enabled (Settings → About phone → tap
  *Build number* seven times; then Developer options → USB debugging);
- on the Mac, Chrome at `chrome://inspect/#devices` → *Port forwarding* `3100 → localhost:3100`.

No software installation on the Mac.

**For the offline steps:** unplug the cable as well as switching off Wi-Fi and mobile data. USB
forwarding is itself a connection.

### iPhone Safari (and Android, without USB): HTTPS on the Wi-Fi with a local development CA
**Needs (each requires the user's approval):**
1. **Install `mkcert` with Homebrew** on the Mac. It creates a local certificate authority (CA)
   whose private key stays in `~/Library/Application Support/mkcert`.
2. **Issue a certificate** for the Mac's LAN address (currently `192.168.68.100`).
3. **Install the CA's public certificate on the phone and trust it:**
   - **iPhone:** open the `.pem` sent by AirDrop → Settings → *Profile Downloaded* → Install; then
     Settings → General → About → *Certificate Trust Settings* → enable full trust for it.
   - **Android:** Settings → Security → *Encryption & credentials* → *Install a certificate* →
     *CA certificate*.

   Check the trust switch is **green** (knob on the right). On the test iPhone the profile was
   installed but full trust was still off, and Safari showed "This Connection Is Not Private". The
   visit that continued past that warning was closed at once; its website data was deleted and Safari
   force-quit before continuing, and nothing was paired from it.

   This is trusting a certificate deliberately, not clicking through a warning. Anyone holding that
   CA key could impersonate websites to this phone, so **remove the profile from the phone after
   testing and delete the CA key**. In the test setup the CA was created in its own folder
   (`run/scanner-demo/phone-ca`, `CAROOT`) and was never installed on the Mac, so `mkcert -uninstall` is
   not needed.
4. **macOS firewall:** the first time the gateway listens on the Wi-Fi address, macOS asks whether
   `node` may accept incoming connections. Allowing it applies to the `node` program, which would
   also let any `node` server listening on all interfaces be reached. This is why the original :8100
   and :3000 stack should be rebound to loopback first.
5. **Same private Wi-Fi:** the phone and Mac on the same network (not a guest or public network,
   which often isolates devices). The phone's IP address goes into `PHONE_IPS`.
6. **Website origin:** start the scanner website with `ACCQUI_DEV_EXTRA_ORIGINS=192.168.68.100` so
   the development server serves its scripts to that origin.

**iPhone note:** add the scanner to the Home Screen *first* and pair from the Home Screen app.
Safari tabs and Home Screen apps keep separate storage, and a Home Screen app is what gets
persistent storage.

### Not proposed without explicit approval
- Public tunnels (ngrok, Cloudflare Tunnel).
- A private mesh VPN (Tailscale), which needs installation on both devices.

## Guided test (after setup)

| Step | What to do | What must be true |
| --- | --- | --- |
| 1 | Open the scanner on the phone and install it (Home Screen / Install app) | "Pair this phone" shows |
| 2 | On the Mac staff screen: close sales, **Pair a new phone** and scan the QR; activate; after the development checkout window, prepare the pack; download it on the phone | Staff page shows the pack **recorded** and then **acknowledged**; phone shows **Offline ready** |
| 3 | Scan a dedicated test ticket QR with the real camera. The customer's My tickets page does not work on the scanner stack (it needs Supabase sign-in, which that stack deliberately lacks), so the QR codes are rendered on the Mac from the scanner service's own ticket list into a local file | **ADMIT, saved on this phone as #1** |
| 4 | Turn off Wi-Fi and mobile data (and unplug USB) | Phone shows **Offline** |
| 5 | Scan the second test ticket, then scan it again | ADMIT; then **DO NOT ADMIT — Already admitted on this phone** |
| 6 | Close the app completely and reopen it offline | Still **Offline ready**; "Not yet sent: 1"; scanning that ticket still refused |
| 7 | Reconnect | "Not yet sent: 0"; staff page admissions = 2; the database has exactly one row per ticket |
| 8 | Manual reference; then Start handover | The reference of an admitted ticket is refused and an unused one admitted; handover completes; the staff page shows SURRENDERED |

Storage-loss checks on the phone, if the user agrees (they clear only the scanner test site's
data):
- clearing the site's data while an admission is unsent must NOT show Offline ready or ADMIT;
- the pairing screen may appear only because the phone cannot know; the staff screen must then
  refuse to activate it while the old device holds authority.

## Device coverage

| Browser / device | Status |
| --- | --- |
| Desktop Chrome (Playwright, headed channel) | Tested: 3 end-to-end tests, including storage loss |
| Headless Chromium (CI) | Tested in the Events job |
| iPhone 14 Pro Max, iOS 26.6.2, Safari Home Screen app (one device) | **Tested by hand**, 17 September 2026: steps 1–8, fix re-test, storage-deletion case |
| Android Chrome | **Not tested**: no device available |
| iOS Simulator (Xcode) | Not a substitute: no real camera and no physical-device storage behaviour |

## Results: iPhone, 17 September 2026

Device: iPhone 14 Pro Max, iOS 26.6.2 (model and version reported by the tester before the re-test).

Setup: iPhone on the same private Wi-Fi, development CA profile installed with full trust (fingerprint
checked), gateway limited to that phone's address. Scanner stack at `b528f01`. Event "iPhone scanner
test", three test tickets. Every server-side claim below was checked in `events_scanner_dev` and in the
gateway log; screenshots were provided by the tester unless noted.

| Step | Result | Evidence |
| --- | --- | --- |
| 1 Open, Home Screen app | Pass (after trust was switched on; see above) | Home Screen app full screen, "Pair this phone" |
| 2 Pair, activate, pack | Pass | Device REGISTERED then ACTIVE (authority 1); pack v1, 3 tickets, DEVELOPMENT, acknowledged 12:25:19; persistent storage granted (scanning enabled) |
| 3 Real camera scan online | Pass | ADMIT #1; server row sequence 1, received 60 ms after the phone saved it; live camera picture seen by the tester |
| 4 Offline | **Defect 1** | The phone had shown Offline ready, but iOS reloaded the app offline and it could not open ("offline and not cached"). Gateway log: only one `/scanner` load since install, so no page copy existed. After reconnecting, a normal load saved the copy and the step was repeated successfully |
| 5 Offline ADMIT and repeat | Pass | ADMIT (tester report, no screenshot) then DO NOT ADMIT "Already admitted on this phone, first admitted 12:48:33"; server still had only ticket 1; no phone traffic 12:42–12:58 |
| 6 Close completely, reopen offline | Pass | Opened straight away (no reload loop): Offline, Offline ready, saved 2, not yet sent 1; repeat scan refused |
| 7 Reconnect | Pass | Synchronised automatically when Wi-Fi returned; server sequence 2 received 12:58:46; exactly one row per ticket, 0 conflicts, 2 admission uploads in the gateway log |
| 8a Manual reference | Pass | Admitted reference refused (tester report, no screenshot); unused reference ADMIT #3, received 51 ms later; 3 rows, 0 conflicts |
| 8b Handover | Pass, **defect 2** | Device SURRENDERED 13:08:41, last synced sequence 3; phone returned to pairing. But the previous green "ADMIT · saved as #3" stayed on screen below the pairing form |

Defects, both fixed in the same commit with a regression test (see `events-scanner-offline-app.md` §3):
1. **Offline ready without an offline page copy on a first install.** Release blocker until re-tested on
   the iPhone.
2. **Stale green ADMIT after handover.**

Other observations:
- **Cookie notice:** inline at the end of the page in the Home Screen app, below the controls;
  it no longer covers them.
- **Status bar overlap (cosmetic):** in the Home Screen app, page content scrolls underneath the
  status bar.
- **Missing assets (cosmetic):** `/__nextjs_font/geist-latin.woff2` is outside the gateway allow-list and
  `/icon-32.png` does not exist (both 404); the page falls back to other fonts and icons.

### Re-test of the fixes (commit `2e0fc3a`, CI run 35220321114 passed)

Before the re-test the old device `8bf6ddda` was confirmed SURRENDERED with all 3 admissions synchronised
and 0 conflicts. Only the test scanner was removed: its Home Screen app and the single `192.168.68.100`
Safari Website Data entry; Safari was force-quit. Deleting an icon was **not** taken as proof: the fresh
install was inspected over USB with Safari Web Inspector using read-only console checks. New dedicated
event "iPhone scanner re-test" (`c7053e9d…`), three new test tickets.

| Step | Result | Evidence |
| --- | --- | --- |
| Fresh install is clean | Pass | Before pairing: no marker, no device, no pack, 0 journal records, no storage-loss record; the database existed but empty (created on open); the only cache `accqui-scanner-shell-v2` held a page copy saved 12:43:35 GMT, after the gateway session began; the offline helper script was downloaded in full (200); persistent storage granted |
| 1 Install and pair | Pass | Device `da928156` ACTIVE (authority 1); pack v1, 3 tickets, acknowledged 13:49:39 BST |
| 2 Offline ready, verified | Pass | Storage check: device, pack, marker, persisted, page copy saved; asset check: 28 referenced assets, **0 missing**. Since install the app had loaded `/scanner` once (plus the explicit page save) |
| 3 Offline | Pass | Offline, still Offline ready; no phone traffic from 13:49:39 |
| 4 Close completely, reopen offline (**blocker scenario**) | Pass | Opened normally with the paired scanner, Offline ready, no error, no reload; no phone traffic |
| 5 Fresh ticket offline, repeat | Pass | ADMIT (tester report; confirmed by storage check: 1 journal record, sequence 1) then DO NOT ADMIT "first admitted 14:07:39"; server 0 admissions |
| 6 Reconnect | Pass | Synchronised automatically; server: F32BE-5CB0E sequence 1, saved 14:07:39.022, received 14:13:47.290; exactly one row, 0 conflicts, one admission upload |
| 7 Handover with a green ADMIT showing (**stale ADMIT fix**) | Pass | ADMIT #2 (ED0EB-45AF8) on screen, then handover: only the handover message and the pairing form, no green result; device SURRENDERED 14:16:47, last synced 2, 2 rows, 0 conflicts |

### Storage-deletion case (the original release blocker), separate dedicated event

Not a fresh install: a working scanner loses its database while holding an unsent admission. Event "iPhone
storage-loss test" (`8cd66904…`), two test tickets.

| Step | Result | Evidence |
| --- | --- | --- |
| S1 Pair after the handover | Pass (indirect clean-start evidence) | The check run here was the asset check, not the storage check; pairing succeeded, which the store refuses when a scanner marker exists, and the phone showed 0 saved scans. Device `d92c7594` ACTIVE, pack v1 acknowledged 14:25:23 |
| S2 Unsent admission offline | Pass | ADMIT #1 (8FCEB-DA611) screenshot; storage check: 1 journal record, marker present; server 0 admissions; no phone traffic |
| S3 Delete the scanner database (marker kept), reload the same page offline | Pass | Deletion reported "deleted" (tester report). Phone: "Stop scanning with this phone", reason DEVICE_RECORD_MISSING, Not offline ready, no scanning, no pairing form, no reload loop; "report cannot be sent from this phone (its credentials are gone); tell the manager in person" |
| S4 Close completely, reopen offline | Pass | Same panel. Storage check: marker present, storage loss recorded, no device, no pack, 0 journal records; page copy intact |
| S5 Reconnect | Pass | Online, still stopped, no pairing form. Server: 0 admissions (nothing invented), device still ACTIVE with no loss report (the phone has no credentials to send one); staff page refuses to activate a replacement while it holds authority |

**Defect from S3–S5:** the status card showed "Saved scans: 0 · Not yet sent: 0" on the phone that had just
lost an unsent admission. Fixed afterwards in `87eb179` (counts read "unknown"), verified by e2e tests in
desktop Chrome; **not yet re-checked on a phone**.

### Clean-up after testing

- **Gateway:** stopped 17 September 2026, ~14:38 BST.
- **iPhone (tester report, no screenshots):** test scanner Home Screen app deleted; only the
  `192.168.68.100` Website Data entry deleted; development CA profile removed, and Certificate Trust
  Settings no longer lists it; Web Inspector turned off; cable unplugged.
- **Mac:** the CA key and certificate, the gateway certificate and key, both public CA copies and the local
  QR ticket pages were moved to the Trash (14:42 BST) for the owner to empty. The Mac keychain never held
  the development CA. `mkcert` itself is still installed via Homebrew.
- **Kept:** test data in `events_scanner_dev` (three dedicated events), the gateway script and log.
