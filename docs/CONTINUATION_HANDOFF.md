# Events continuation handoff — 17 September 2026, ~12:05 BST

Refreshed from checked state, not from memory. It replaces the 16 September 21:40 version (git
history keeps it). Secrets appear nowhere here. The phone's IP address is deliberately not recorded.

## 1. Current task and exact next steps

**In progress: physical iPhone (Safari) test of the development offline scanner, PR #50.** Android
Chrome is NOT available (no device) and must be reported as untested.

1. **Done (user, ~12:00):** CA profile installed on the iPhone, fingerprint matched (§6), full trust on.
2. **Done (~12:03):** phone gateway running for the iPhone's IP only (§6). The user may need to allow
   `node` in the macOS firewall prompt.
3. **Guided test, one step at a time** (event and tickets in §5):
   1. Open `https://192.168.68.100:3443/scanner`, Add to Home Screen, and open the Home Screen app.
   2. Staff screen on the Mac: close sales, pair the phone by QR, activate, then prepare the pack after
      the 60 s development checkout window. Verify on the phone and in the database.
   3. Real camera scan of one test ticket: ADMIT.
   4. Turn off Wi-Fi and mobile data.
   5. Scan another ticket (ADMIT), then scan it again (refused).
   6. Close and reopen the app offline: the admission persists. **This step also verifies the
      release-blocker fix on a real phone.**
   7. Reconnect: synchronised exactly once (check the database).
   8. Manual reference lookup, then controlled handover (SURRENDERED on the staff screen).
   9. If the user agrees: a storage-loss check on the phone (clear the site's data while an admission
      is unsent). It must fail closed and escalate.
4. **Afterwards:** record results in `docs/architecture/events-scanner-phone-testing.md` and
   `events-scanner-offline-app.md` on #50, commit, push and update the PR #50 description. Stop the
   gateway, have the user remove the profile, and delete `run/scanner-demo/phone-ca`, `certs` and
   `phone-transfer`.

**Release blocker, still OPEN: offline reload after the scanner database is deleted.** Cause found and
fixed on #50, but not closed until CI's bundled Chromium and the iPhone both pass (§4).

## 2. Repositories, worktrees, branches, PRs

- **Main clone, untouched:** `~/Documents/Codex/2026-09-12/github-plugin-github-openai-curated-remote/accqui-talentos`
  (`fix/rewards-web-dependency-vulnerabilities`, `ca7d6e2`, clean). Never modify it.
- **Work area:** `~/Documents/Codex/2026-09-16/accqui-events/`

| Worktree | Branch | HEAD | Notes |
| --- | --- | --- | --- |
| `talentos` | `dev/local/events-stripe-setup` | `547c5a6` | setup fixes |
| `talentos-tickets` | `claude/events-stripe-scenarios` (#48) | this commit | **main booking stack runs here**; this handoff |
| `talentos-scanner` | `claude/events-scanner-app` (#50) | `b528f01` | **scanner test stack runs here**; untracked local `playwright.scanner-local.config.ts` |
| `talentos-scanner-blocker` | `claude/events-scanner-offline-reload-blocker` (local only, not pushed) | `b528f01` | investigation; untracked `playwright.blocker-local.config.ts`; has a production `.next` build |
| `talentos-ci` | `claude/events-ci` (#47) | `208ef5f` | |
| `accqui-mobile` and `mobile` | `dev/local/events-points-setup` (accqui-mobile#7) | unchanged | Rewards dev harness only |

**Draft PR stack** in `nojendraola/accqui-talentos`; nothing merged or deployed. #39 → #41 → #42 → #43 → #44 → #45 → #46 → #47. Then:
- **#48** (`claude/events-stripe-scenarios`, base #47): Stripe evidence, the manual refund contact line and handoffs.
- **#49** (`claude/events-scanner-verification`, base #47): scanner core and operating rules.
- **#50** (`claude/events-scanner-app`, base #49): development offline scanner.

Only GitHub Actions runs on these stacked PRs. Netlify previews appear only for PRs into `main`.

**#50 was fast-forwarded on 17 Sep (user-authorised exception to "no merges", for this branch update only)**
from `65d6314` to `b528f01`, adding only:
- `48472da`: release-blocker regression tests;
- `b528f01`: `experimental.reactDebugChannel: false` in `next.config.ts` and a doc update.

## 3. Running services (checked 17 Sep ~10:50)

Every Node service is bound to **127.0.0.1**. PostgreSQL 16 is on 127.0.0.1:55433.

**Main booking stack:** `run/start.sh` / `run/stop.sh` (recorded pids). Not restarted on 17 Sep.

| Service | Port | Pid |
| --- | --- | --- |
| Events booking service | 8100 | 7532 |
| Website (`next dev`, `talentos-tickets`) | 3000 | 7914 (listener 7922) |
| Worker | — | 42512 |
| `stripe listen` supervisor | — | 40695 |
| Rewards dev harness | 8200 | 78909 |

The Rewards harness member token was due to expire ~01:50 on 17 Sep. It was not renewed, so Rewards
calls from the main stack may fail. **Restarting the harness is dangerous**: it creates a new member and
seed entry unless `EVENTS_DEV_MEMBER_SUBJECT` and `EVENTS_DEV_SEED_POINTS=0` are set.

**Scanner test stack:** `run/scanner-demo/start.sh` / `stop.sh`, database `events_scanner_dev`. Restarted
~10:45 on 17 Sep with `DEMO_EXTRA_ORIGINS=192.168.68.100`, serving `b528f01`.

| Service | Port | Pid |
| --- | --- | --- |
| Events service | 8110 | 39786 |
| Worker | — | 39789 |
| Website | 3100 | 39791 (listener 39799) |

- **Timing:** development only. Checkout window 60 s, earliest preparation 30 days, grace after end 2 h.
- **Fix loaded:** the web log lists `⨯ reactDebugChannel`. A headless Chrome check (no server data)
  found offline reopen in a new tab served from the offline cache, React running, "Pair this phone"
  shown, and 2 navigation events in 12 s. Before the fix the investigation measured hundreds of
  self-reloads.
- **Phone gateway (:3443):** running on 192.168.68.100 for the iPhone only, started ~12:03 (§6).
  Log: `run/scanner-demo/gateway.log` (mode 600). A connection from the Mac itself was refused before TLS.

**Databases:** `events_ticketing_dev` (main; holds the £30 booking), `events_scanner_dev` (phone test),
`events_scanner_blocker` (investigation; disposable), `events_scanner_test`, `events_ticketing_test`,
`accqui_rewards_dev`, `accqui_rewards_test`.

Configuration files and secrets are as in the 16 Sep handoff (`talentos-tickets/local/env/*.env`,
`.env.local`, `run/stripe.log`, `run/scanner-demo/staff-token`). **Never print them.**

## 4. CI and tests

- **#48 `87e166d`:** both jobs pass.
- **#50 `65d6314`:** both jobs pass (run 35175822912), but only because that step reloaded ONLINE.
- **#50 `b528f01`:** run 35212989118 PASSED, both jobs. The scanner step ran 6 tests (3 existing and 3
  release-blocker), all passed, none skipped or flaky, in CI's bundled headless Chromium. The blocker
  stays open until step 6 passes on the iPhone.
- **Release-blocker tests** (`tests/e2e/events-scanner-offline-reload-blocker.spec.ts`), all three
  requiring the storage-lost panel within 30 s and 0 server admissions:
  - same-tab offline reload;
  - offline reopen in a new tab;
  - same-tab reload receiving a fresh document (the CI condition, forced and asserted).
- **Local results in Chrome, headless and headed:** without the fix, the new-tab and fresh-document tests
  FAIL and the same-tab test passes; with the fix, all 3 pass. The unchanged `events-scanner-offline.spec.ts`
  passes 3/3 with the fix (headless). Its online-reload step stays as separate coverage.
- **Cause (measured):** Next 16 `next dev` enables the React debug channel. Hydration waits for data from
  the dev WebSocket, or for a sessionStorage copy (missing → `location.reload()`). Offline there is
  neither.
- **Production build:** cannot run the scanner at all. `isPreviewEnabled()` refuses in production, so
  `/scanner`, `/staff/events` and the device API all return 404. The guard was NOT weakened, so the fix
  applies to the development server, which is the only place the scanner runs.
- **Service:** 304/304 locally.

## 5. Scanner test data (`events_scanner_dev`)

- **Event:** "iPhone scanner test", `c647717e-f561-4506-9a37-9663eec5932a`. Starts 18 Sep 02:00 BST; 0 devices, 0 packs, 0 admissions.
- **Tickets:** 3 ACTIVE: `8177B-BAA06`, `2229C-AC35F`, `7CEA2-50C20` (`run/scanner-demo/iphone-seed.json`).
- **Mac pages:**
  - QR codes: `http://127.0.0.1:3100/app/events/tickets`;
  - staff page: `http://127.0.0.1:3100/staff/events/c647717e-f561-4506-9a37-9663eec5932a`.
- **Main database:** the £30 booking `f14707d1-f2ce-48ba-a1da-0043eb4f0bad` is PAID / REDEEMED / ISSUED with 3
  tickets (checked 17 Sep). Preserve it, and do not reset the main database.

## 6. Phone access (development only)

- **CA public certificate:** `run/scanner-demo/Accqui-dev-scanner-CA.pem`, also copied alone into
  `run/scanner-demo/phone-transfer/` for AirDrop.
  - Subject: "mkcert samyojandevkota@Samyojans-MacBook-Pro-2.local (Samyojan Devkota)".
  - Serial `7BDACC1D97C54BC2BADE071A12F0852E`; valid to 2036.
  - SHA-256 `13:D3:A7:CD:69:E9:34:16:D4:C6:A4:9D:68:5E:B8:51:8F:7A:67:EA:99:8A:53:45:A0:51:B3:3A:30:D0:EF:42`.
- **CA private key:** `run/scanner-demo/phone-ca/rootCA-key.pem` (folder mode 700, file 400). Never
  transferred, and not trusted on the Mac.
- **Server certificate:** `run/scanner-demo/certs/phone.pem`. IP SAN 192.168.68.100, 822-day validity
  (within iOS's 825-day limit), serverAuth.
- **Gateway:** `run/scanner-demo/phone-proxy.mjs`. Start it only once the phone IP is known:
  `PHONE_PROXY_HOST=192.168.68.100 PHONE_IPS=<phone ip> PHONE_PROXY_CERT=certs/phone.pem PHONE_PROXY_KEY=certs/phone-key.pem node phone-proxy.mjs`
  - Binds one LAN address, accepts only the listed IPs (dropped before TLS), and forwards only
    `/scanner`, its service worker, manifest, `/_next/static/`, icons and the six device-authenticated
    `/api/events-scanner/*` paths.
  - **Fixed 17 Sep:** `/_next/static/../../staff/events` had reached the staff page. The gateway now
    refuses dot segments, encoded dots/slashes/backslashes/percent, `//`, and any path that normalises
    differently; `/_next/image` was removed.
  - Re-tested against the restarted site: 28 scanner paths answer 200, the device API answers 401
    without credentials, and 9 bypass probes answer 404.
- **Not allowed:** no public tunnel, and no certificate warning is to be bypassed.

## 7. Decisions and constraints to preserve

- Events is website-only; mobile client code stays untouched. GCP is the target, and the Rewards ledger owns points.
- No per-person cap. 200 points = £1, and price floors are unchanged.
- **Refunds and cancellations:** no feature. Requests go by email to ola@accqui.com, with no promised
  eligibility or timelines. Do not request refund policy approval. A manual cash refund alone does not
  change ticket validity.
- **Scanner rules:**
  - one active offline device per event, with no one-entrance restriction;
  - no remote takeover;
  - handover = sync, resolve conflicts, disable locally, surrender;
  - server-recorded and scanner-acknowledged stay distinct;
  - a checkout deadline triggers reconciliation, never release, and unresolved orders are never
    silently excluded;
  - no ADMIT before a durable save;
  - never Offline ready or ADMIT without a verified pack and durable storage;
  - lost storage fails closed and escalates.
- **Worker database permissions** stay unchanged. Successful payments found during deadline
  reconciliation block pack preparation until staff run the reconciliation action; the staff screen
  explains this.
- **Production scanner timing** (sales cutoff, checkout window, earliest preparation, expiry) is
  unapproved. Only explicit development configuration is used.
- **Not without explicit authorisation:** merges, deployments, paid provisioning, production
  migrations, live payments, production financial writes. The only exception so far is the #50
  fast-forward in §2.
- **Stripe CLI authorisation works:** do not re-authorise or revoke it.
- **Open from 16 Sep, unchanged:**
  - `attachPaymentAttempt`, `clearPaymentAttempt` and `release` still call Rewards inside their
    transactions;
  - orders `989f1a6a` and `81a20ec2` are HELD locally but redeemed in Rewards;
  - `6ecf4bbe` and five simulator orders are left open (not authorised to cancel).
