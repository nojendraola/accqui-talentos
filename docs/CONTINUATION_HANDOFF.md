# Events continuation handoff — 17 September 2026, ~14:50 BST

Refreshed from checked state, not from memory. It replaces the 12:05 version (git history keeps it).
Secrets appear nowhere here. The phone's IP address is deliberately not recorded.

## 1. Current state and next steps

**Physical iPhone test of the development offline scanner (PR #50): COMPLETE.** Device: iPhone 14 Pro Max,
iOS 26.6.2, Safari Home Screen app. Android Chrome NOT tested (no device). Full results:
`docs/architecture/events-scanner-phone-testing.md` on #50; summary in the PR #50 description.

- **Steps 1–8 at `b528f01`:** passed, but found two defects: "Offline ready" without an offline page copy
  on a first install (offline relaunch failed), and a stale green ADMIT after handover. Both fixed in
  `3718ce6` with `tests/e2e/events-scanner-offline-first-install.spec.ts` (fails on `b528f01`).
- **Fix re-test at `2e0fc3a`** on a verified-clean install (Safari Web Inspector read-only checks): passed.
- **Original blocker (database deleted with an unsent admission), at `2e0fc3a`:** passed on the phone.
- **Both release blockers CLOSED** by their exact scenarios (CI plus iPhone).
- **Open defect (not fixed):** a phone whose storage was lost shows "Not yet sent: 0" in its status card.
- **Confirmed limitation:** a phone whose database is gone cannot report the loss (credentials gone); the
  server keeps the device ACTIVE with no report; the phone says to tell the manager in person.
- **Clean-up done:** gateway stopped (~14:38); on the iPhone (tester report) test scanner app, the single
  `192.168.68.100` Website Data entry, the CA profile and Web Inspector removed; on the Mac the CA key,
  gateway certificate/key, public CA copies and QR ticket pages moved to the Trash (folder
  `accqui-scanner-phone-test-20260917-144233`) — **the owner should empty the Trash**. The Mac keychain never
  held the CA. The owner may also turn off Safari → Settings → Advanced → "Show features for web developers".

**Next, awaiting the user:** whether to fix the "Not yet sent: 0" counter; production timing policy
approval; the manual admission procedure for manually refunded tickets; production event-staff identity.

## 2. Repositories, worktrees, branches, PRs

- **Main clone, untouched:** `~/Documents/Codex/2026-09-12/github-plugin-github-openai-curated-remote/accqui-talentos`
  (`fix/rewards-web-dependency-vulnerabilities`, `ca7d6e2`, clean). Never modify it.
- **Work area:** `~/Documents/Codex/2026-09-16/accqui-events/`

| Worktree | Branch | HEAD | Notes |
| --- | --- | --- | --- |
| `talentos` | `dev/local/events-stripe-setup` | `547c5a6` | setup fixes |
| `talentos-tickets` | `claude/events-stripe-scenarios` (#48) | this commit | **main booking stack runs here**; this handoff |
| `talentos-scanner` | `claude/events-scanner-app` (#50) | `cd1a493` | **scanner test stack runs here**; untracked local `playwright.scanner-local.config.ts` |
| `talentos-scanner-blocker` | `claude/events-scanner-offline-reload-blocker` (local only, not pushed) | `3718ce6` | investigation; untracked `playwright.blocker-local.config.ts`; has a production `.next` build |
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

Later normal commits on #50: `3718ce6` (Offline ready requires a complete saved page copy; no stale result),
`2e0fc3a`, `60d7571`, `cd1a493` (docs: phone results and clean-up). PR #50 description updated.

## 3. Running services (checked 17 Sep ~14:45)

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
- **Phone gateway (:3443):** STOPPED. Log kept: `run/scanner-demo/gateway.log` (mode 600).
- **Isolated test stack** (service :8130, web :3130, DB `events_scanner_blocker`, from `talentos-scanner-blocker`;
  scripts in the session scratchpad): STOPPED; its database is left in place and is disposable.

**Databases:** `events_ticketing_dev` (main; holds the £30 booking), `events_scanner_dev` (phone test),
`events_scanner_blocker` (investigation; disposable), `events_scanner_test`, `events_ticketing_test`,
`accqui_rewards_dev`, `accqui_rewards_test`.

Configuration files and secrets are as in the 16 Sep handoff (`talentos-tickets/local/env/*.env`,
`.env.local`, `run/stripe.log`, `run/scanner-demo/staff-token`). **Never print them.**

## 4. CI and tests

- **#48:** both jobs pass at `87e166d`; later commits there are docs only.
- **#50 `b528f01`:** run 35212989118 passed; scanner step 6/6.
- **#50 `2e0fc3a`:** run 35220321114 passed, both jobs; scanner step **7/7** (3 original, 3 reload-blocker,
  1 first-install). One unrelated flaky test in the general job (`responsive-public.spec.ts`, /privacy
  overflow at 360 px) passed on retry. Later #50 commits are docs only.
- **Local, fixed code:** all 7 scanner e2e tests pass (Chrome headless; first-install also headed);
  scanner unit tests 53/53 incl. `tests/unit/events-scanner-offline-shell.test.ts`; tsc and eslint clean.
- **Production build:** cannot run the scanner (`isPreviewEnabled()` refuses in production). Not weakened.
- **Service:** 304/304 locally.

## 5. Scanner test data (`events_scanner_dev`)

| Event | Id | State |
| --- | --- | --- |
| iPhone scanner test | `c647717e-f561-4506-9a37-9663eec5932a` | Device `8bf6ddda` SURRENDERED; 3/3 tickets admitted, 0 conflicts |
| iPhone scanner re-test | `c7053e9d-4891-4d56-b21f-c70fe8372f42` | Device `da928156` SURRENDERED; 2 of 3 tickets admitted, 0 conflicts |
| iPhone storage-loss test | `8cd66904-e87c-492b-80ae-7a1f64485971` | Device `d92c7594` ACTIVE, storage lost on the phone, no loss report, 0 admissions (by design of the test) |

Seed outputs: `run/scanner-demo/iphone-seed.json`, `iphone-retest-seed.json`, `iphone-storage-loss-seed.json`.
The customer My tickets page does not work on the scanner stack (needs Supabase sign-in); QR pages were
generated locally from the service and are now in the Trash.

**Main database:** the £30 booking `f14707d1-f2ce-48ba-a1da-0043eb4f0bad` is PAID / REDEEMED / ISSUED with 3
tickets (checked ~14:45). Preserve it, and do not reset the main database.

## 6. Phone access (development only) — removed

The development CA, gateway certificate and keys are in the Trash; the iPhone profile was removed. To test a
phone again, create a new CA and certificate (see `events-scanner-phone-testing.md`), check the new
fingerprint with the owner, and start `run/scanner-demo/phone-proxy.mjs` (path filter fixed 17 Sep) for
the phone's IP only. No public tunnel; never bypass a certificate warning.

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
