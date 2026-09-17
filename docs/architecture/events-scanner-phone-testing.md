# Testing the development scanner on a real phone

Status, 17 September 2026:
- **Physical phone tests:** not yet run. Setup awaits the user's approval.
- **Scope:** development only.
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
- **Test data only:** a dedicated database `events_scanner_dev` with test tickets. The main
  development database and the £30 booking are not touched.

**Found and fixed while preparing:** the scanner demo stack listened on all network interfaces. It
now binds to `127.0.0.1`. The ORIGINAL development stack (Events service :8100, website :3000)
still listens on all interfaces; restarting it bound to loopback needs the user's approval.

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

   This is trusting a certificate deliberately, not clicking through a warning. Anyone holding that
   CA key could impersonate websites to this phone, so **remove the profile/certificate from the
   phone and run `mkcert -uninstall` after testing**.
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
| 3 | Scan a dedicated test ticket QR (Mac: My tickets for the scanner test customer) with the real camera | **ADMIT, saved on this phone as #1** |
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
| iPhone Safari | **Not tested**: awaiting device and setup approval |
| Android Chrome | **Not tested**: awaiting device and setup approval |
| iOS Simulator (Xcode) | Not a substitute: no real camera and no physical-device storage behaviour |
