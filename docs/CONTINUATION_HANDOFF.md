# Events continuation handoff — 18 September 2026, ~03:00 BST

Refreshed from checked state, not from memory. **This copy lives on PR #73's branch**
(`claude/events-ticket-email`), which builds on #72 (`claude/events-door-identity`), which builds on the #71 integration branch. #71 merges the
scanner (#50) into the staff-identity stack; #72 gives door staff individual identity on top of
it. Neither is the linear tip of the administration line — that is still #70 — and #50 remains
its own line.
Secrets appear nowhere here. The phone's IP address is deliberately not recorded.

## 0. STANDING RULE — nothing merges or deploys without the owner's approval

**No merge to `main` in any repository, and no hosted deployment, until the owner says so in that
message.** Every branch below is a DRAFT pull request stacked on another branch. Merging the latest
`main` INTO a feature branch is a different act and is allowed when it is needed for compatibility
(PR #67 does it, deliberately and recorded). Also forbidden without a fresh, explicit instruction:
paid provisioning, production migrations, live payments, production financial writes, and any change
to hosted configuration, authentication modes or Identity Platform tenants.

### PR dependency order (merge, when approved, in this order)

1. accqui-mobile **#7** `claude/events-points-operations` — order-scoped points operations
2. accqui-mobile **#10** `claude/events-points-service-auth` — service-only mutations, generation fence
3. accqui-mobile **#11** `claude/events-member-resolution` — member resolution (LOOKUP only)
4. accqui-talentos **#54** → **#61** → **#65** — points reliability, Rewards service boundary, service-side identity
5. accqui-talentos **#67** — the website half of the customer journey
6. accqui-talentos **#68** — staff event administration (base #67)
7. accqui-talentos **#69** — individual staff authentication and authorization (base #68)
8. accqui-talentos **#70** — same-day event times, read in the venue's zone (base #69)

9. accqui-talentos **#72** — individual identity for event staff and scanner preparation
   (base #71)
10. accqui-talentos **#73** — ticket email (base #72)

**#71 and #72 sit off the linear order, and depend on #50.**

- **#71** merges #50 (offline scanner) into #70 to prove the two authority systems separate
  correctly. Whichever of #50 and the administration line merges to `main` second will do that
  merge for real; #71 is the rehearsal, and `authority-separation.integration.test.js` is what
  should travel with it.
- **#72** builds on #71, because giving door staff individual identity needs both grant tables in
  one tree. It therefore inherits #71's dependency on #50: **#50 must merge before #72**, in
  either order relative to the administration line.

So the full order, when approved, is: accqui-mobile #7 → #10 → #11; accqui-talentos #54 → #61 →
#65 → #67 → #68 → #69 → #70; then #50 (its own line, any time before #71); then #71; then #72.

A later PR cannot work without the earlier ones. Roll back in the reverse order.

## 1. Current state and next steps

### MERGE CANDIDATES AND LAUNCH PROPOSAL — final (22 September 2026, afternoon)

Nothing merged, deployed, published, charged or emailed. No live transaction is authorised.

**Exact merge candidates** (main has not moved since; all draft, all MERGEABLE):
- accqui-mobile #22 `ae67f88`, then #19 `def0c03`
- accqui-talentos #87 `b79b283`, which contains the whole staging release line (`ccdf9cc`): Events code, release
  files (`deploy/production/events/`) and the final launch checklist. The Events service, the release files and
  the launch checklist are byte-identical to the staging line; the rest of the difference is main's own
  partner and rent-evidence work.

**Local checks on #87 `b79b283`:** `tsc` (app and e2e), eslint (0 errors), banned-lexicon, `vitest` 1,530/1,530,
Events service 247/247, `npm run build` with CI's placeholder settings: all pass. Browser (Playwright) tests
not run locally. **CI and Netlify on these exact heads remain OUTSTANDING** (GitHub billing, Netlify decision);
**UPDATE:** GitHub billing RESOLVED (the Actions budget was capped; the owner raised it). Hosted CI PASSED on
all three exact heads. Local Playwright (both CI jobs) also passed on `b79b283`. Netlify remains OUTSTANDING.
Re-verify if any head changes.

**ID-01:** production read-only check COMPLETE: zero members in production Rewards. App-to-website linking is
UNFINISHED. Points support stays in the release.

**Proposal:** launch checklist §14 (A1 merge, A2 production dark, A3 live soft launch). The real canary
purchase and any refund each need separate authorisation. Event form answers and open items: §11.

### FINAL LAUNCH HANDOFF — owner decisions recorded (22 September 2026)

**Heads (not merged, not deployed):**
- accqui-talentos #87: `f08c99c`
- staging line: `8ae49ce`
- accqui-mobile #19: `35bc174`
- accqui-mobile #22: `ae67f88`

**Decisions:** recorded in `docs/architecture/events-production-launch.md` §8.

**Still open:**
- §11 items: the event form, review of the refund wording and the retention proposal, and confirmation of the administration and alert account
- review of door procedure D1
- live Stripe account access
- deferred gates: hosted CI (billing) and Netlify
- the approval bundles in `deploy/production/events/RELEASE.md`

**First-purchase onboarding tests:**
- website: `tests/unit/events-first-purchase-onboarding.test.ts`
- Events: `member-identity.test.js` (409, suspended, outage)
- Rewards: `event-points-service-routes.integration` 440/449/501/522/538/469, and `member-status.integration` (concurrent first use)

**Points: ID-01 investigated (launch checklist §12).** A website sign-in reaching the same member and balance is PROVED for website-created members. A link to members created any other way (the app) is NOT implemented; the agreed rule exists only as a plan. Where production's balances sit is UNKNOWN (current config describes today only, not history). The prepared read-only, counts-only check is `accqui-mobile/scripts/db/id01-aggregate-check.sql`; running it against production needs approval. It groups by stored subject format, not provider. Stripe's 0.30 GBP minimum is verified from its docs; the live account's GBP settlement is still to confirm.

**Previously:** LAUNCH BLOCKER (ID-01). Existing authorised-rent-payment points require a verified link from a
website sign-in to the existing Rewards member. That link is not proved, and a new provider-specific member
with no points does not satisfy it. Event prices are to be confirmed in the form. 30p needs provider and
live-account verification.

### MORNING HANDOFF — launch preparation complete; only decisions and approvals remain (22 September 2026)

**Heads (not merged, not deployed):**
- accqui-talentos #87: `105c99d`
- staging line: `709979a`
- accqui-mobile #19: `e37c4f9`
- accqui-mobile #22: `ae67f88`

**Where things are:**
- Release: `deploy/production/events/RELEASE.md` (exact commands per bundle).
- Launch checklist and decisions: `docs/architecture/events-production-launch.md`.

**Done overnight (local, tested; not hosted, not production):**
- **Production preflight** (`node src/preflight.js`): runnable versus sale-ready, by setting name, never
  printing a value. The committed release files are checked by it in tests.
- **First purchase by a customer Rewards has not seen:** the website creates the Rewards member through the
  existing `/v1/points/balance` path before Events. Events answers 409 `account_setup_required` rather than a
  misleading 503.
- **Ticket email:** the venue-local start time (was UTC); an unmarked subject only on the live site with
  PRODUCTION tickets.
- **Alerts:** the worker logs "events attention required" (counts only) each pass while there is work for a
  person. Alert policy files are prepared, not applied.
- **Plan corrections:**
  - Rollback is close sales server-side, then drain, then hide.
  - The lost scanner is a decision, not a printed-list procedure.
  - The soft launch is open to anyone.
  - Stripe test-mode evidence from 16 Sep is cited.
- **Verification:**
  - service 541/541 on the integration head
  - website unit 102 files
  - browser: payments, tickets and pay button 13; scanner 10; production-build decoder 2
  - production-signer pack installed and admitted by a production-built scanner

**Found (read-only):** `SUPABASE_AUTH_PROJECT_URL` is empty on all three revisions of the current production
Rewards service (16 Sep); earlier history is unknown. Bundle P2 must set it; the exact P2 difference is in
RELEASE.md. Consequence: web buyers start at 0 points (ID-01).

**Deferred gates:** hosted CI (GitHub billing) and Netlify publishing.

**Decisions (the checklist's §8):**
1. scanner timing values
2. minimum card amount and whether points-only orders are allowed
3. points at launch given ID-01
4. lost scanner (a) or (b), and approve D1
5. the public Events API model
6. soft launch
7. your event's details, refund terms and email retention
8. people: administrator, door staff, alert recipient, attention-list owner

**Approvals after that:** M, P1 (chargeable), P2, P3, L, C, O.

### PRODUCTION LAUNCH PREPARATION (22 September 2026)

**The launch checklist is `docs/architecture/events-production-launch.md`** on `claude/events-staging-deploy`. It tags every item VERIFIED / TASK / DEFECT-FIXED / DEFECT-OPEN / NEED, and gives the approval bundles A, M, S, P1, P2, P3, L, C and O.

**Heads:**
- accqui-talentos #87: `1997afe` (staging line `b36c552`)
- accqui-mobile #19: `e37c4f9`
- accqui-mobile #22: `ae67f88`

**Defects fixed on the branches:**
- no production ticket trust domain (migration 016 and signer)
- the Stripe publishable key was missing from Docker builds
- test wording on the live site
- the ticket email linked to localhost
- static Rewards tokens were allowed in production
- `rk_live_` keys skipped the live guard
- production scanner timing had no path
- Rewards `deploy.sh` could not deploy with Events enabled

**Still outstanding:**
- CI on all heads (billing)
- Netlify publishing
- the owner decisions in the checklist's §8

**Production today:** no Events infrastructure at all. Production Rewards has no Events routes. Production web is still the 16 September build.

### RELEASE CHECKLIST — local verification complete; two checks OUTSTANDING (22 September 2026)

**OUTSTANDING, deferred to the final merge gate (the owner currently has no access to either):**
- [ ] **CI on the current heads.** Every GitHub Actions job is refused for an account billing reason. Do not retry until billing is fixed.
- [ ] **Netlify publishing.** `accqui.netlify.app` uses the production Supabase project and serves recent `main`. Whether a `main` merge publishes there is unverified.

**Heads, with local verification complete (no retries):**
- **accqui-mobile #22 `ae67f88`** (deploy rules only): script syntax, static checks 35/35, YAML parses, merges cleanly with `main` `89eb033`.
- **accqui-mobile #19 `acc1e1e`:**
  - all typechecks, eslint and lint pass
  - tests: core 41, features 91, backend 258, jest 477
  - static checks: 35
  - on a throwaway database: migrations 17, then 0; grants 140/140; integration suites 5+5
  - not run locally: container smoke (no Docker)
- **accqui-talentos #87 `9d5afb6`:**
  - typecheck, lint (0 errors), unit tests (101 files), Rewards boundary tests (99), lexicon gate and production build pass
  - main Playwright job: 121
  - Events service suite: 515/515
  - Events browser steps: journey 43, payments and tickets 13, staff 5, scanner 10, production-build decoder 2
  - not run locally: nothing that CI runs

**Release sequence (separate approvals):**
1. **Gate.** CI green on all three heads, and Netlify production-branch publishing checked and decided. Stopping or keeping it is a production configuration decision.
2. **Code merge.** Owner approves each: #22, then #19, then #87 (#87 only after step 1's Netlify decision). Merges deploy nothing on Google Cloud (verified).
3. **Staging restoration.** Other workstream agrees to `infra/gcp/STAGING_DEPLOY.md`, then owner approves:
   - pipeline build with `_APPLY=0`
   - migration job
   - image update, restoring the probe and `events`
   - smoke check, then the watch goes green
   - separate decision: IAM enforcement
4. **Production.** Each needs its own approval:
   - Rewards production: pipeline, migration and grants, image deploy; decide the capability list
   - Web production: `infra/gcp/cloudbuild-web.yaml`, then deploy `accqui-web-production` with Events flags unset
   - Events launch: only after the open launch decisions

**Staging right now:** Rewards `00054-r9m` (`f70db1e`, probe removed, Events routes missing), unchanged since 21:03 UTC. Web `00014-rrg`. Not redeployed.

### DEPLOYMENT TRIGGERS VERIFIED, AND THE RELEASE SEQUENCE (22 September 2026, ~00:30 BST)

**Heads:**
- Rewards #19: `acc1e1e` (main `89eb033` + Events + guard + deploy rules).
- Rules-only PR accqui-mobile #22: `ae67f88`.
- Website #87: `9d5afb6` (main `4a171dc` + staging line `7f73565`).

**GitHub Actions is refused for the account** ("recent account payments have failed or your spending limit needs to be increased"), so these heads have no CI.
- Local evidence, website: typecheck, lint, 101 unit files, 99 Rewards boundary tests, lexicon gate, production build.
- Local evidence, Rewards: backend typecheck, 258 backend tests, 35 static checks, and on a throwaway database the migrations, 140 grant checks and both integration suites.

**Verified triggers:**
- `accqui.com` = Firebase Hosting → Cloud Run `accqui-web-production` (project `accqui-rewards-production`).
  - Last revision 16 September (Cloud Build `3f26588f`, shown by `/api/health`), unchanged through about 20 `main` merges since.
  - No Cloud Build triggers exist in the production or staging projects.
  - Production Rewards API and worker were last deployed on 16 September.
  - **So a merge to `main` does not deploy GCP production.**
- **`accqui.netlify.app` is still live on the PRODUCTION Supabase project** (`kslhjgbv…`, the same as accqui.com). It serves client code from `main`'s #84 (merged 18:53 BST on 21 September), which accqui.com lacks.
  - What republishes it (production-branch auto-publish or a manual deploy) is **NOT verified**: the Netlify dashboard needs the owner's sign-in.
  - Treat a `main` merge as likely to publish there until that is checked.

**Probe-removal mechanism and prevention:**
- The mechanism is in accqui-mobile `infra/gcp/STAGING_DEPLOY.md` ("Preventing a repeat").
- Prevention is three layers:
  - an `AGENTS.md` rule for agents
  - an hourly contract-watch workflow
  - IAM enforcement, which is the owner's decision
- Layers 1 and 2 take effect only once #22 is on `main`.

### MERGE RECOMMENDATION — candidates final (21 September 2026, ~23:45 BST)

**Candidates:**
- **Rewards: accqui-mobile #19 at `6fb5cab`.**
  - Contents: main `f70db1e` (#20) + Events + guard + `infra/gcp/STAGING_DEPLOY.md`.
  - CI, Staging gate and Container smoke green on push and on pull_request.
- **Website: accqui-talentos #87 at `cebf0a8`.**
  - Contents: staging line `2489dfe` + main `c02cec9` (#88).
  - Run 35657522669 all green, 0 flaky, 0 retries.
  - #81 is closed with a pointer comment; its branch is kept.

**Merge order:** #19 first, or together with #87. Neither auto-deploys Rewards.
- The #87 merge triggers the Netlify production build of `main`. That build is assumed from the site setup and not verified from here.
- Events stays dark there because every surface is flag-gated.
- Production-reachable changes to review: the gateway's 503 vs 401, `lib/email`, `CookieBanner`, `lib/storage`, and the new dependencies `jsqr` and `uqr`.

**Pairing flake: fixed in `2489dfe`, root cause measured.**
- Cause: the first `GET /api/events-scanner/device` on a fresh dev server compiles the route first. CI measured 7.4 s (7.1 s compiling). The tests allowed 5 s.
- Reproduced locally with a 6 s delay on that one request.
- Fix: `submitPairingCode()` waits for the response. Added a regression test and `PLAYWRIGHT_SERVER_LOG` for the scanner step. No timeout or retry was raised.

**Staging Rewards is regressed AGAIN (blocker for staging Events testing, not for merge):**
- At 20:46–21:03 UTC, `codex_cli` `gcloud run services update` calls deployed a local buildx image of `f70db1e` (SLSA `vcs:revision`).
- The probe blocked 00048 (Events routes missing) and 00049 (contract endpoint 404).
- 00050 replaced the probe with `/health/ready`.
- Live is `00054-r9m`: `events` capability removed, all 4 Events routes missing.
- No migration ran; the worker is unchanged.
- Not redeployed, per the rule not to overwrite the other deployment.
- `6fb5cab` contains `f70db1e`, so it is the reconciled restore candidate. Deploy it only after the other workstream agrees to `STAGING_DEPLOY.md`.

### MERGE PREPARATION — final state (21 September 2026, ~22:15 BST)

**Scanner cleanup (done).** Phone `a4df2ff3` handed over: SURRENDERED 20:42:15Z, synced to #2, 0 conflicts,
admissions 2 (77C42 at 17:54:39Z and 7EFD7 at 20:00:42Z, both preserved). No ACTIVE device. Temporary
`EVENT_MANAGER` grant `78f30a00` REVOKED via the staff API (audit `event.staff_revoke`, 20:43:10Z); only
`SCANNER_OPERATOR` `05f507e8` remains. Paid order b7b5b027 PAID/ISSUED/REDEEMED.

**Candidates**
- Rewards (accqui-mobile): **draft PR #19**, `claude/staging-combined-rent-events` at **`2c442f4`** (=
  869aa60 + 24 Events-points grant checks). CI, Staging gate and Container smoke green (push and
  pull_request). The verifier is 140/140 with this line's grants; the Events checks FAIL with main's
  grants.sql (measured locally). Staging runs 869aa60 (revision 00047-5m9); 2c442f4 only adds verifier
  checks.
- Website (accqui-talentos): **integration candidate draft PR #87**, `claude/events-staging-main-integration`
  at **`807439f`** = staging line + current main. CI run 35654623550 green. #81 is kept open for history,
  with a comment pointing to #87. **CI-only PR #86 closed** with its evidence recorded in a comment
  (branch `ci-base/events-staging-e9c17f6` kept).
- Staging line `claude/events-staging-deploy` at **`5db5c6e`** (CI run 35654618004 green). **Staging website
  = `a0eea47`** (revision 00014-rrg); the app code is identical to 5db5c6e, which only changes the workflow.

**Deployment guard, stated precisely.** The Rewards startup probe `/health/deployment-contract` protects
deployments that RETAIN the probe setting: `gcloud run services update --image/--update-env-vars` keeps
it, so a revision lacking the Events routes or a required capability never becomes ready. It does NOT stop
an authorised deploy that replaces or removes the probe (for example `services replace` with a manifest
from an old template, or `--startup-probe` changes). Deploying from the repo template keeps it, because
the template now contains it.

**CI flakes, investigated**
1. 6df0bfb attempt 1: all offline scanner tests found the staff scanning page as a **404** (the previous
   "staff administration" step's environment lacks EVENTS_EVENT_STAFF_AUTH). The scanner step did start its
   own dev server; Playwright hides its stdout, so a stale server on :3000 is the most likely mechanism but
   is **unproven**. Mitigated: `scripts/ci/wait-port-free.sh` before each connected Playwright step (logs
   the holder and fails if busy), plus a clear 404 assertion in closeSales. Since then every step has
   logged "port 3000 is free".
2. 37ffccd: the production-build step failed `next build` on a truncated `.next/dev/types/validator.ts` left
   by the dev steps (TS1128). **Fixed** in 5db5c6e (`rm -rf .next` before the build).
3. **Pre-existing, open:** `events-scanner-offline-first-install` pairing check (`Expected "REGISTERED"`)
   flakes on the dev server and passes on retry. It is present in runs 35623757477, 35626862049 and
   35644218600, BEFORE today's harness changes. Recent runs also show a turbopack HMR `ChunkLoadError` on
   the first attempt. Root cause not established.

**Signup fallback verified live (a0eea47):** /auth/signup 200 with the form present; its "Sign in" link is
plain `/auth/signin`; no page chunk contains a `?? "/portal"` fallback; `/app/discover` is compiled in;
browser signup → Sign in → sign-in lands on /app/discover with 2,000 pts. No account was created.

### Rewards regression #2 — diagnosed, restored, and GUARDED (21 September 2026, 21:00–21:35 BST)

**Mechanism (evidence, not identity).** ReplaceService audit, user agent
`gcloud/580.0.0 agent-name/codex_cli command/gcloud.run.services.update`, macOS: an automated coding agent
calling `gcloud run services update` directly, NOT the repo's Cloud Build pipeline, so there is no build
record. Requested image `sha256:87e206ab…` is a BuildKit OCI index (local `docker buildx`), whose amd64
image is `fc267ada…`. Its SLSA provenance attestation records **vcs:source accqui-mobile, vcs:revision
`c2755dd`** (main, PR #18), context `.`. BuildKit does not record a dirty tree, so uncommitted local changes
cannot be ruled out; that is the one evidence gap.
- 00045 (19:56:17): image only, so the **Events routes were removed** (code). Capabilities intact.
- 00046 (19:57:49): only `SUPABASE_ALLOWED_WRITE_CAPABILITIES` changed, to `catalogue-personalization`, so
  **rent, partner-operations and events were removed** (config).
- No migration ran; the DB was unchanged since `qtfrx`. `c2755dd` = 9049440's main + one commit (`b776767`,
  5 files, no migrations).

**Candidate `869aa60`** (accqui-mobile `claude/staging-combined-rent-events`) = `c2755dd` + the Events line
(merged cleanly as `d124878`) + **the guard** (see below). Policy file and migrations identical to main. CI,
Staging gate and Container smoke green. Build `2e7fbc1c` (`_APPLY=0` explicit, Deploy skipped), source
byte-identical to 869aa60 (541 files), image `sha256:b3e0a877…`. Migration run `vzfw4`: 0 applied,
17 present, grants re-applied, 116 checks passed.

**Deployed `accqui-rewards-api-staging-00047-5m9`** via export → edit → `services replace`. Diff vs 00046 is
exactly: image; `SUPABASE_ALLOWED_WRITE_CAPABILITIES=catalogue-personalization,rent,partner-operations,events`;
startup probe → `/health/deployment-contract?require=<same list>`. 00047 became ready only by passing that
contract. Verified: smoke 5/5; member lookup 200 (accqui:3235527a…); balance 2000; Events routes present
(JSON 401); holds read 200 (b7b5b027 redeemed 1000); rent evidence-submissions 200 (overview 503, feature off
as configured); **partner operations 403 `operations_forbidden`** for a non-partner on commands and
workspace (the capability is on, so not 503 partner_mutations_unavailable). **Browser 24/24** (a synthetic
listing `0335a0cd` was created, verified and cancelled; the first run timed out once at the staff sign-in
return, then passed; likely sign-in rate limiting, not confirmed).

**The guard (accqui-mobile `869aa60`).** `/health/deployment-contract` (runtime/deployment-contract.ts):
readiness + every capability in `?require=` + (if `events`) the Events routes actually mounted and the Events
service configured. The service template's startup probe calls it, rendered from the SAME token as the env
var. The probe is part of the service, so it survives `services update --image/--update-env-vars`: a
revision without the routes or with a capability dropped never becomes ready and the old one keeps serving.
`scripts/rewards-deployment-smoke.mjs` reports missing ROUTES separately from missing CAPABILITIES.
Tests 9/9 pin 00045 and 00046. **Consequence to communicate:** a staging deploy from a line WITHOUT the
Events work (e.g. current main) will now fail its startup probe loudly instead of silently removing Events.
The fix is to deploy from a line that includes it.

**Website (accqui-talentos):**
- `6df0bfb` on `claude/events-staging-deploy`: the older offline e2e specs are now truly offline (shared
  goTrulyOffline/assertTrulyOffline; the reload-blocker's CI-leak reproduction opts into an open SW network),
  and SignUpForm's fallback uses DEFAULT_NEXT, with a unit guard against a literal "/portal" fallback. 9/9
  offline specs pass locally. CI (via PR #86): attempt 1 failed at `closeSales` (the "Close sales" button did
  not appear within 15 s, before any offline code); the re-run of the failed job passed everything. Known
  flake, not fixed.
- **Integration: draft PR #87** (`claude/events-staging-main-integration`, `ee9ee69`) = staging line +
  current main (`c598bae`). One conflict (auth/actions.ts imports), resolved by keeping main's
  `authFlowOrigin` and the staging `DEFAULT_NEXT`. CI on the proposed merge: all green, including the
  production-build decoder step. NOT merged.
- Deployed staging website is still `4ff167c` (00013). `6df0bfb` adds only tests plus the SignUpForm
  fallback; not deployed.

### OFFLINE CAMERA DECODER — FIXED, deployed, re-tested on the real iPhone (21 September 2026, 20:30–21:02 BST)

**Fix `4ff167c`** (branch `claude/events-staging-deploy`): jsQR is a static import in
`src/lib/events/scanner/qr-decoder.ts`, so it is a page-referenced asset and the existing complete-copy rule
covers it. "Offline ready" also requires `provenDecoder()` to decode a real QR drawn with the app's encoder,
through the camera's own decode path. A failed copy save or decoder check says "tap Retry" and shows
**Retry offline preparation**. Offline cache v2 → **v3** (activate discards older copies; IndexedDB untouched).
Signature verification, admission and authority are unchanged.

**Regression tests (e2e):** (1) fresh scanner prepared online, camera never opened (every getUserMedia call
recorded), offline, full reload, first camera use must decode Chromium's fake-camera QR and ADMIT. Fails on
the previous code with the exact iPhone error; passes on the fix. (2) A decoder that cannot decode blocks the
badge, says tap Retry, still admits typed codes, and turns green on Retry.
- Found while making (1) fail: the **dev server** references every chunk up front, so the defect cannot occur
  there. New CI step "Offline camera decoder, production build" (`PLAYWRIGHT_PRODUCTION_SERVER=true` serves
  `next start`).
- Found while making (1) fail: **`setOffline()` does not cover a restarted service worker.** Offline, a
  missing file came back 404 from the server. The test also routes the context offline, and asserts a
  never-cached request fails with a network error before trusting the result. The older offline tests still
  rely on `setOffline` alone and may share this blind spot. Follow-up.

**CI:** PR #81 conflicts with `main` (`src/app/auth/actions.ts`; `main` moved by 9 commits), so no
`pull_request` run was created at all. CI ran via **draft PR #86 "CI only — do not merge"** into branch
`ci-base/events-staging-e9c17f6` (= 4ff167c's parent). Run 35644218600: both jobs green, including the
production-build decoder step. The conflict with main is NOT resolved; it must be handled before any merge.

**Deployed:** website `accqui-web-events-stg-00013-7vw` (`sha256:8e720594…`, deployment id 4ff167c). Live:
cache v3, jsQR in `43t34wt72f_99.js` (page-referenced), old on-demand `3zi_7f5wuoi8k.js` no longer referenced.

**iPhone re-test (Home Screen app, device a4df2ff3, epoch 2, pack v4):** before the reload, 0 requests for the
new decoder. Online reopen, camera untouched: page 20:56:06, **decoder 20:56:08** (with page load), sw v3
20:56:10, Offline ready. Aeroplane mode → fully closed → reopened offline: Offline ready. **First camera use
on this build, offline:** no chunk error, ADMIT 7EFD7-52C6B, saved #2. Reconnect → sync.
DB (read-only, events_api): `ticket_admissions` seq 2, ticket 7efd752c (7EFD7-52C6B), device a4df2ff3, epoch 2,
pack v4, admitted 20:00:42Z, received 20:02:25Z; 0 conflicts; last_synced_sequence 2. Paid order b7b5b027
PAID/ISSUED/REDEEMED.

**Rewards redeployed AGAIN (not reconciled; paused as instructed):** 19:56 BST revisions 00045/00046, image
`fc267ada…` pushed straight to Artifact Registry. No Cloud Build and no uploaded source, so the code is
unidentifiable. `SUPABASE_ALLOWED_WRITE_CAPABILITIES` cut to `catalogue-personalization` (rent,
partner-operations and events removed); member lookup 404; website correctly shows "Not available just now"
(503, no loop). accqui-mobile `main` is `c2755dd` (PR #18), still without the Events line. The scanner is
unaffected (device credential). Staff and customer pages need Rewards restored. **Needs coordination:** staging
Rewards must be deployed from a branch that includes the Events line.

Housekeeping: the obsolete local "Wait for settlement" loop from 18 Sep (reads of local `events_journey_demo`)
was stopped, with nothing else touched. The local e2e stack (ports 3390/8390, DB events_e2e_scanner) was
stopped. `EVENT_MANAGER` on the event is still granted (revocation needs the staff API, i.e. Rewards restored).

### PHONE TEST COMPLETE — offline admission end to end on a real iPhone (21 September 2026, 18:30–18:57 BST)

Device: iPhone, iOS 26.6.x, Safari **Home Screen web app** (persistent storage granted; the Google app's
in-app browser was NOT granted it). Pairing `a4df2ff3` "Door phone new", ACTIVE, authority epoch 2
(activated 18:12). Window (owner-agreed): event 18:45–20:45 BST, preparation from 18:30, pack valid until
21:45; event version 6. Sales already closed (13:20), so there was no checkout wait.

| Step | Result (phone, owner-observed) | Server evidence |
|---|---|---|
| Prepare + download pack | "Pack v4 installed, verified and acknowledged", **Offline ready** | pack v4, device a4df2ff3, epoch 2, 2 tickets, validUntil 20:45Z, scannerAcknowledged true |
| Offline admission | ADMIT 77C42-1C39B, saved #1 | (none until sync, as designed) |
| Duplicate rejection (offline) | DO NOT ADMIT, "Already admitted on this phone" | not recorded as an admission |
| Offline reopen (app fully closed, reopened in Aeroplane mode) | loads; pack v4; Saved 1 / Not yet sent 1; duplicate still refused | — |
| Reconnect sync | "Not yet sent: 0" | `ticket_admissions`: ONE row, ticket 77c421c3 (77C42-1C39B), device a4df2ff3, epoch 2, seq 1, pack v4, admitted 17:54:39Z, received 17:56:38Z; 0 conflicts; lastSyncedSequence 1 |

7EFD7-52C6B unused (control). Paid order b7b5b027 unchanged.

**DEFECT FOUND (open, not fixed): "Offline ready" does not cover the iPhone camera decoder.** iPhone Safari
has no `BarcodeDetector`, so `CameraScanner.tsx:48` loads jsQR with `await import("jsqr")` the first time
the camera opens. The offline shell caches `/scanner` plus the assets that page references
(`offline-shell.ts` SHELL_ASSET_PATTERN), and the lazy chunk (`3zi_7f5wuoi8k.js` on build e9c17f6) is not
referenced there. So a phone that never opened the camera online shows "Offline ready", then offline fails
with "Failed to load chunk …". Workaround used: open the camera once online (the service worker caches any
`/_next/` asset it fetches), then go offline. Focused fix to propose: make the decoder part of the offline
shell (prefetch/cache the jsQR chunk as part of `ensureOfflineShell`, and have `offlineShellComplete()`
require it on browsers without `BarcodeDetector`), with a regression test.

Still granted: `EVENT_MANAGER` on this event for the synthetic account (added for the test; revoke on request).

### RESTORED — shared staging Rewards + Events fixes deployed (21 September 2026, ~18:00 BST)

Owner-authorised. Nothing overwritten blindly: live state was reconciled first (API 00043 = `main` af81421,
unchanged since 17:01; no newer builds or migration runs).

- **Rewards:** Cloud Build `4decd425` (repo pipeline, `_APPLY=0` explicit; build, smoke, runtime contract,
  push; "Deploy skipped" confirmed) built `launch-lite-backend@sha256:80b2aa95…`. Its uploaded source is
  byte-identical to **`9049440`** (538 files, 0 differ). Migration job → that image, run `qtfrx`:
  "0 applied, 17 already present", grants re-applied (combined file, incl. Events points), 116 grant checks
  passed. API **`accqui-rewards-api-staging-00044-bh9`** (100%): config diff vs 00043 is exactly two
  items, the image and `SUPABASE_ALLOWED_WRITE_CAPABILITIES` += `events`
  (`catalogue-personalization,rent,partner-operations,events`). Worker service untouched (still `34f572e7`).
- **Verified (read-only):** Events `/v1/event-staff/me` 200, rewards-verified `accqui:3235527a…`; balance
  2000/2000/0 via Events and Rewards; Events service routes mounted (JSON `service_authentication_required`
  without the service credential, not an HTML 404); member holds read 200 through `accqui_api`, where
  paid order `b7b5b027` shows hold `redeemed`, 1000 pts; rent `/v1/rent/evidence-submissions` 200;
  `/v1/rent/overview` 503 `feature_unavailable` (automatic detection off, as configured). No 5xx or DB
  permission errors on 00044.
- **Events/website at `e9c17f6`** (CI green, both jobs): API `accqui-events-api-stg-00008-lcw`, worker job,
  website `accqui-web-events-stg-00012-6zp`. Includes 66c152b (identity classification), 53d7f34 (staff
  `reauth=1`), ac0600a (stub codes), e9c17f6 (staging default sign-in → `/app/discover` via an
  exact-allow-list build setting; production keeps `/portal`; no service-role key).
- **Browser (Playwright, credentials on stdin, no artefacts): 24/24.** Sign-in (no next) lands on
  /app/discover; sign-in with next=door page returns there; no loop. Discover → Events → details; My tickets
  on Discover/Events (desktop and mobile), absent on home/rewards/journeys; 2 QR codes plus both
  references; 2,000 pts; staff administration and door page accessible. The phone-test event is
  SALES_CLOSED, and the catalogue shows PUBLISHED only (SALES_CLOSED→PUBLISHED is forbidden), so the
  listing/details step used synthetic event `318b26c8` ("[STAGING TEST] Discovery check"), created,
  published, verified, then CANCELLED. No orders.
- **Door state:** `8ba8b553` SURRENDERED (0 admissions); 4 pairings RETIRED; `a4df2ff3` "Door phone new"
  REGISTERED at 16:36 (iPhone Safari UA; possibly the Home Screen app). No ACTIVE device. Blockers:
  EVENT_OVER, NO_ACTIVE_DEVICE.

### SHARED STAGING INCIDENT — Rewards redeployed without Events (21 September 2026, 16:34 BST)

**Status: Events staging is BLOCKED. Nothing has been rolled back or overwritten. A combined candidate is
ready and is waiting for coordination with the other active workstream.**

**What happened.** Between 16:34 and 16:37 BST, `accqui-rewards-api-staging` was redeployed three times
(revisions 00038 and 00039 crashed on the policy-hash check; 00040-fzg serves 100%). The audit account is
`ola@accqui.com`, which does NOT identify which person or session did it. From 16:38:27 Rewards answers
`POST /v1/service/events/members/resolve` with 404 (200 all day until 16:36:16), so Events can resolve no
customer or staff identity at all. The same account also enabled Document AI, created the
`accqui-rent-evidence-staging-872601241637` bucket and the `accquiDocumentProcessor` role, and changed
project IAM (16:39–16:40).

**Source, established by content, not by the account.** Cloud Build `4187912e` built image
`launch-lite-backend@sha256:e41cc34e…` from an uploaded working tree with no commit recorded
(`COMMIT_SHA:-unavailable`). Every file in that tarball is byte-identical to **accqui-mobile `origin/main`
at `494a38b`** (PR #16, "reserve existing migration version 16"). The 16:20 build `c1c59911` matches
`461d6b6` (PR #15) exactly. `main` contains none of the 12 Events-line commits (`dc46107` and
ancestors): zero Events routes.

**Database, read from the migration job logs.**
- 16:24 run (`dwzzj`, image `6b4eeedd`) FAILED. Their file was `016_manual_rent_evidence.sql`, but version
  016 was already recorded as OUR `016_event_points_service_fencing.sql` (sha256 `6a051dbe…`). The runner
  correctly refused.
- 16:33 run (`cwx69`, image `e41cc34e` = `494a38b`) SUCCEEDED. SKIP 001–016 (checksums verified),
  APPLY `017_manual_rent_evidence.sql` (`d49051f4…`), grants re-applied from `main`, 116 grant checks passed.
- 017 is additive for Events: a new table, a nullable `ledger_entries.source_rent_evidence_id`, a check
  that constrains only `rent_evidence_earn` rows, and the event-type list rebuilt with nothing removed
  (`event_ticket_redeem` kept, `rent_evidence_earn` added).
- `main`'s `grants.sql` lacks the Events points grants but does not revoke them (its only REVOKE is
  `CREATE ON SCHEMA`), so the 01:00 grants should persist. Not yet proven on the live database.

**Combined candidate — `claude/staging-combined-rent-events`, first at `0aaa710`, now `9049440` (see UPDATE).** `main`
(494a38b) merged with `dc46107`, keeping both:
- config: both write capabilities, `partner-operations` and `events`.
- dependencies: firebase-admin 14.4.0 (the Events bump, exact-pinned in main's style) and main's
  google-auth-library 10.5.0. Lockfile regenerated.
- grants.sql: the rent-evidence grants and the event-points grants.
- routes: Events member lookup and holds (create / list / payment-attempt / clear / redeem / release),
  plus `/v1/rent/evidence-submissions`.
- migrations: all 17 files byte-identical to what the live database records. A deploy applies NOTHING.

CI on `0aaa710`: CI, Staging gate and Container smoke all green. The Staging gate ran 001→017 fresh,
re-ran idempotently (0 applied), passed 116 grant checks, and on real Postgres with 0 skips passed
Events points HTTP surface (includes "resolves an existing member every time, and never creates a second
one"), Events points holds, both partner-invitation activation suites (the race fix), and the rent reward
lifecycle. Their manual rent evidence tests passed in CI.

Known pre-existing gap (not introduced here): `scripts/db/verify-grants.mjs` has NO Events-points checks
on either line.

**UPDATE 17:10 — the other session kept deploying, and the candidate was refreshed to match.**
- 16:52 build `e77c2996` → image `a7f9b455…` = accqui-mobile `main` **`af81421`** (PR #17, content-matched,
  identical tree to `17298f6`). Revisions 00041/00042 (16:56/16:58). Migration run `t6fzd` at 16:55:
  "0 applied, 17 already present", so the schema is unchanged since 16:33.
- 17:01 revision **00043-qgq**: same image, config only. `SUPABASE_ALLOWED_WRITE_CAPABILITIES` went from
  `catalogue-personalization,rent` to `catalogue-personalization,rent,partner-operations`.
- **Refreshed candidate: `9049440`** = `0aaa710` + `af81421` (merged cleanly). CI, Staging gate and
  Container smoke are green, with the same Postgres suites, 0 skips, 116 grant checks and migrations
  17 fresh / 0 re-run. The policy file is byte-identical to live (`32afa5c5…`, which matches
  `ACCQUI_APPROVED_POLICY_SHA256` on 00043), so no new policy approval is needed. Every file that differs
  from the live source is one the Events line itself changes.
- **Config the redeploy needs:** Events revision 00037 had `SUPABASE_ALLOWED_WRITE_CAPABILITIES =
  catalogue-personalization,events`. The live value has lost `events`. The member lookup does not need it,
  but `POST /v1/service/events/points/holds` refuses without it ("Points spending is not enabled for web
  accounts"). A redeploy therefore needs `catalogue-personalization,rent,partner-operations,events`, a
  value the other session is actively editing. Coordinate before setting it.

**NOT deployed.** Redeploying Rewards overwrites the other session's revision, so it needs coordination
first. Affected on redeploy: `accqui-rewards-api-staging` (and the migration job, as a no-op). Not
affected: the Events API, the Events worker, the website.

**Website defects found by this incident (fixed on `claude/events-staging-deploy`, NOT deployed):**
1. `66c152b`: the Events identity checks (customer, staff, event staff) turned ANY Rewards refusal into
   401 "Please sign in again". A missing route (Express's default HTML 404) therefore looked like a bad
   session. Now only `customer_session_required` / `customer_session_invalid` (plus `_expired`) produce 401.
   Anything else is 503 `identity_unavailable`. New test: real adapter, real HTTP server, 22 cases (fails
   12 without the fix). Two old tests used invented codes (`not_a_session`, `nope`). They now use the real
   contract code and keep the invented one as a separate expects-503 case. Service suite 222/222.
2. `53d7f34`: both staff layouts redirected a service 401 to a plain sign-in URL. The sign-in page saw the
   cookie and sent the person straight back, so they looped until "too many redirects". Now they use the
   existing `reauth=1` loop-breaker, as My tickets already did. Test: 6 cases, fails 2 without. Web unit
   1493/1493.
3. Recorded only, NOT fixed: `/portal` returns 500 `SUPABASE_SERVICE_ROLE_KEY is not set` on this
   deployment, and it is the sign-in page's default destination. Do NOT add a service-role key to hide
   it. The fix is a staging default destination or a graceful portal. Owner to decide.

**Scanner / phone-test state (preserved).** Paid order `b7b5b027` is PAID/ISSUED with 2 tickets
(`77C42-1C39B`, `7EFD7-52C6B`) and 0 admissions. Device `8ba8b553` (Google app in-app browser) completed a
clean handover (SURRENDERED 16:21:42, 0 admissions). Pairings `857e5f59`, `991a5397`, `7a66fb18` and
`03f91608` are RETIRED. No active scanner. The window expired at 15:15 (`EVENT_OVER`), and the event is
SALES_CLOSED, version 4. Leave it inactive until Rewards is restored. The Google app's in-app browser
does NOT grant persistent storage, so the next pairing must be a Safari **Home Screen** web app. Staging
scanner trust-domain fix `6cabcc0` is deployed (website revision `00011-pzm`).

### Events staging is DEPLOYED — URL, what works, what does not (21 September 2026)

**https://accqui-web-events-stg-iri6v57qwq-nw.a.run.app**

Public via the staging project's established `run.googleapis.com/invoker-iam-disabled`
annotation, the same mechanism the Rewards staging API uses. **No `allUsers` IAM binding was
added** — `constraints/iam.allowedPolicyMemberDomains` forbids it and the policy was not
touched. Access is **application login only**; no Google sign-in is involved.

#### Test accounts

`events-staging-customer-1@staging.accqui.test` and `-2@`, in Supabase project
`jikothqjmoefpmqukeup`. Passwords in Secret Manager, never printed:

```bash
gcloud secrets versions access latest --secret=events-staging-customer-1-password --project=accqui-rewards-staging
```

User **1** additionally holds `EVENTS_ADMIN` in `ticketing.administration_grants`. User **2**
is a plain customer, deliberately, so cross-role denial is testable.

`.test` is a reserved TLD: these addresses can never receive mail.

#### Deployed versions

| Component | Source | Digest |
| --- | --- | --- |
| Website | `571489d` | `aef30f23…` |
| Events API / worker | `288f222` → **`9969b87`** | `ae0e2245…` (image predates 9969b87; that commit is test-only) |
| Rewards API / worker | `dc46107` | `34f572e7…` |

Migrations: `events_stg` Events **001–015**; `accqui` Rewards **1–16**, grant checks 108/108,
applied by the migrate job on the candidate image pinned to **secret version 2**.

#### The worker does not run as a service

The Events worker is a `setInterval` loop with no HTTP listener. As a Cloud Run service it
cannot start, and at `minScale 0` it would never drain — silently, which is the failure its own
header warns about. It runs as a **Cloud Run job** with `EVENTS_WORKER_ONCE`: one pass, then
exit.

**CORRECTION — overlap is POSSIBLE, and that is safe by design.** An earlier note in this
file claimed a task timeout below the schedule interval made overlap "structurally
impossible". **It does not.** Cloud Run Jobs has **no** max-concurrent-executions control:
`--parallelism` governs tasks *within* one execution, not executions. Overlap can still arise
from a Cloud Scheduler retry (`retryConfig` here has `maxRetryDuration: 0s`, i.e. no retry
window limit), a manual `gcloud run jobs execute` alongside a scheduled one, or a delayed or
cold start pushing a run into the next window.

What actually makes concurrent drainers safe is in the application, and it is deliberate:
`for update skip locked` **plus a lease** that pushes `next_attempt_at` forward
(`EVENTS_OUTBOX_LEASE_SECONDS`, default 60s, capped 600s). The worker's own header states the
intent — "Running none is the dangerous configuration, not running two." The lease exists
precisely because `skip locked` alone is not enough: the row lock dies with the selecting
transaction, which commits before any work runs.

The timeout was still narrowed 300s → **240s**: it keeps a pass inside its window in the
ordinary case and bounds a stuck one. It reduces the LIKELIHOOD of routine overlap; it
guarantees nothing. Measured pass duration **18–22s**, `parallelism: 1`, `taskCount: 1`,
`PG_POOL_MAX=1`.

Automatic executions confirmed at 23:45:02, 23:50:02 and 23:55:02, all succeeded — not just
manual triggers.

**Connection budget, accounting for overlap and rollouts:** `max_connections` 25,
`superuser_reserved` 3 → **22 usable**; 5 in use at rest, 0 of them Events (both services
scale to zero).

| Source | Worst case | Why |
| --- | --- | --- |
| Events API | **4** | during a rollout the old and new revisions can both serve: 2 revisions × `maxScale 1` × pool 2 |
| Events worker | **3** | concurrent executions are possible (scheduled + scheduler retry + a manual run), each pool 1 |
| **Events total** | **7** | against 22 usable, alongside Rewards' own pre-existing draw |

The earlier figure of 3 assumed a single revision and no overlapping executions. Both
assumptions were wrong.

**Cadence effect on fulfilment: none on the happy path.** The outbox is drained INLINE per
order after a webhook (`payments.js:832`, `drainOutbox({ orderId })`). The 5-minute worker is
**recovery only**, so its cadence bounds recovery latency (≤ 5 min + ~22s), not ticket issuance.

#### Test count reconciled — and confirmed by CI

Earlier suite **470** + 3 worker tests + 1 payments test = **474 tests, 474 pass, 0 skipped**.

**CI evidence:** run `35546145310` on candidate `9969b87` (PR #81) — **success**, both jobs.
Its log records exactly `# tests 474 / # pass 474 / # fail 0 / # skipped 0` for the Events
service, plus the Playwright suites (121, 93, 43, 12, 6, 5 passed; 1 flaky, unrelated).
Log preserved off-repo as `CI-35546145310-events-staging.log`.

The **422** figure reported earlier was an **incomplete run**: `TEST_API_DATABASE_URL` and
`TEST_WORKER_DATABASE_URL` were unset, so the restricted-role suites skipped silently — 52
tests, reported as "2 skipped" because whole suites skip as one. CI sets all three URLs and
runs the full 474. **A run without those two variables must not be quoted as the suite total.**

#### Payments are OFF, and fail closed

No Stripe credential is configured, so the service takes no payments: the deployed webhook
answers **`503 webhook_not_configured`**. The container pins `NODE_ENV=production`, so the
development simulator cannot be selected even if `EVENTS_DEV_PAYMENTS=true` were set — now
asserted directly by test.

**No usable sandbox key was found.** Checked: `~/.config/stripe/config.toml` (exists, holds
only device metadata — no API key), the macOS Keychain (no Stripe item), the documented
`local/env/events.env` (never created), and every `sk_test_` match on disk (all `.example`
files and test fixtures). The Stripe CLI binary is not installed.

### Credential exposure, contained — and a privilege default that defeated the isolation (20–21 September 2026)

Two security items from the staging deployment. Both are closed. **No secret value appears
here, and none should be added.**

#### 1. The staging `postgres` password was exposed, and has been rotated

During the deployment I read `accqui-rewards-migration-db-staging` through a redaction filter
written for a DSN. The secret is a **bare password**, so the filter matched nothing and the
value was printed into the session transcript. My error: the redaction was never verified
against the data's actual shape, and the value was not needed at all.

It is the `PGPASSWORD` for **`postgres`** — the instance superuser — used by the
`accqui-rewards-migrate-staging` job against `accqui`.

| Containment step | Outcome |
| --- | --- |
| Consumers enumerated | **Exactly one** Cloud Run job. No service and no scheduler reference it; the two Rewards schedulers call API endpoints, and the API/worker connect as `accqui_api` |
| Execution during transition | Nothing to pause and nothing faked: the job has **no scheduler**, every execution is manual, and all historical executions were `Completed`. None was invoked during the window |
| Rotation | `openssl rand`, written to a `0600` scratch file, applied via **`--prompt-for-password` on stdin** — never argv, chat, logs or a committed file. The stdin mechanism was proved on a disposable login first. File shredded |
| Consumer updated | Job repointed to the **explicit version 2**, verified in the job config |
| Verified | Version 2 authenticates as `postgres` over the Cloud SQL Auth Proxy with `SELECT 1`. **No migration was run to test authentication** — the migration script has no dry-run mode |
| Exposed version | **Disabled**, not deleted, so it cannot be used but remains auditable. No rollback to it |

Service-account access to version 2 was confirmed **by policy**: `secretAccessor` is bound at
the secret level with no per-version bindings, so it covers v2 exactly as it covered v1.
Impersonating the job's identity would have needed `serviceAccountTokenCreator`, which
`roles/owner` does not include — granting it merely to test would have been widening IAM, so
it was not done.

**What could not be established:** whether anyone read the secret. **Data Access audit logs
are not configured on this project**, so `AccessSecretVersion` calls were never recorded. That
is absent logging, not evidence of no access. Enabling Data Access logs for Secret Manager is
a reasonable follow-up and is **not** part of the approved scope.

**The exposure is not undone by rotation.** Rotating and disabling v1 is what makes the value
useless; deleting a message would not. If the transcript is stored or synced, it still
contains a now-dead staging password.

#### 2. Cloud SQL granted the new Events logins `cloudsqlsuperuser` by default

`gcloud sql users create` silently grants **`cloudsqlsuperuser`**, plus `CREATEDB` and
`CREATEROLE`, to built-in users. Both new Events logins had it. **`cloudsqlsuperuser` owns the
`accqui` database.** Measured before the correction:

```
inherits=true   accqui CONNECT=true   accqui CREATE=true
member_of_dbowner=true   accqui schema USAGE=false
```

The ledger was never readable — the schema ACL held, exactly as A-verified predicted. But the
logins could **create objects inside the Rewards database, and as members of its owner role,
alter or drop that database.** Far outside intended operations.

The A-verified analysis assumed the new logins would be plain roles. It did not anticipate the
provider default. **This is the finding the "role memberships do not bypass the restriction"
check existed to catch, and it caught it.**

Corrected on the **two new logins only** — `REVOKE cloudsqlsuperuser`, `NOCREATEDB
NOCREATEROLE`. `cloudsqlsuperuser` itself, `accqui`'s permissions and every Google-managed
role are untouched.

**Any future Cloud SQL login must have this checked at creation.** The privilege is not
visible in `gcloud sql users list`.

#### Post-correction verification, with the real Events credentials

| Check | Result |
| --- | --- |
| `SELECT` / `INSERT` in `events_stg` as `events_api` | works |
| `CREATE TABLE` / `DROP TABLE` as a runtime role | refused |
| Ledger read and write in `accqui` | denied — "permission denied for schema accqui" |
| Role memberships | `events_api → ticketing_api`, `events_worker → ticketing_worker`, nothing else |
| PUBLIC-executable `SECURITY DEFINER` functions in `accqui` | **zero** |
| `accqui` database ACL | byte-identical to the pre-work value |
| `accqui` schema ACL | unchanged |

Still **not** connection-level isolation: the Events logins retain `CONNECT` on `accqui`
through PUBLIC, and catalog metadata stays visible. What stops them is no schema USAGE and no
table privilege.

#### Administrative authority actually used

Migrations and grants ran as **`postgres` through the Cloud SQL Auth Proxy** — the same
identity the approved migrate job uses. The `ticketing_*` roles are `NOLOGIN` by design
("a deployment attaches credentials separately"), so the Cloud SQL logins were given
**membership in the runtime roles only**. No migration or DDL privilege was granted to a
runtime user to avoid the approved mechanism.

#### Stale references

`docs/cto/SUPABASE_REWARDS_IDENTITY.md` and `docs/architecture/rewards-web-v1.md` each mention
`accqui-rewards-migration-db-staging:1` when describing a past authentication failure. **Version
1 is now disabled**; those passages describe history and should be read that way. They contain
the secret's name only — no value — and need no redaction, only the note that the live version
is now 2.

### Staging BLOCKER found and FIXED — partner-invitation activation race (20 September 2026)

**Status: the blocker is resolved. The candidate moved.** Rewards candidate is now
**`dc46107`** (`claude/partner-invitation-activation-race`, draft PR
nojendraola/accqui-mobile#13), replacing `c85562e`. The approved staging scope, A-verified
isolation and the revised limits are unchanged — only the SHA.

#### What stopped provisioning

Gate 1 said every required check had passed on `c85562e` at least once. It had — but not
consistently. The **Staging gate passed on one branch and failed on another for the identical
SHA**, in `partner-invitation-activation-contract`:

```
not ok 1 - converges concurrent retries, audits once, revokes immediately and never changes the ledger
  error: 'Partner invitation could not be activated'
```

First failure in that suite's history. `c85562e` touches only the Identity Platform verifier, its
config, composition and a new test — nothing near partner invitations. But the failing feature is
the one **migration 014** introduces, which the approved plan applies to staging.

#### Diagnosis: a real activation race, not flakiness

Ruled out first: same runner image, same `postgres:16-alpine`, workflow env is literal (no
secrets, nothing branch-dependent); each suite gets a freshly reset schema and the test seeds
random UUIDs, so cross-suite interference is structurally impossible.

In `activatePartnerInvitation`, two identical concurrent activations:

1. Each transaction reads the activation its own authority already holds, to converge on it. It
   matches no row yet — and matching no row, `FOR UPDATE OF staff` **takes no lock**.
2. The winner commits in that gap.
3. The loser reaches the reuse guard one statement later. Under READ COMMITTED that statement gets
   a **fresh snapshot**, sees the activation the convergence read could not, and refuses an
   activation that had just succeeded for this very authority.

The guard cannot tell a concurrent identical retry from a replay under a stale authority — both
look like "an activation exists".

**Customer-visible, not only a flaky test.** Two concurrent submits to
`POST /v1/web/partner-invitations/activate` both verify while the staff row is still `invited`,
then both enter the repository, and one gets a spurious failure.

#### The fix

Re-read the full authority tuple before refusing: converge when the activation is ours, refuse
otherwise. The re-read predicate is **byte-identical** (whitespace-normalised diff) to the one the
convergence read already used, so the authorization contract is unchanged — a different subject,
partner or role, or staff since revoked, still fails closed, and the existing wrong-role and
revoked-replay assertions still pass. No sleeps, no skips, no weakened assertions, no ledger or
authorization change.

#### Evidence

| | before | after |
| --- | --- | --- |
| Forced interleaving (second transaction held at a barrier after its convergence read) | fails **every** time | converges **every** time |
| Unforced test, local | **2 / 20** failed | **0 / 60** failed |
| Both new regression tests against the **unfixed** implementation | **fail** | pass |

The last row is the one that matters: the regression tests demonstrably catch the defect rather
than passing alongside it. Two tests were added — a no-database unit test encoding the
interleaving directly, and a deterministic PostgreSQL test that forces it with a real barrier (the
held transaction signals when it has parked; no timers) and asserts the activation still audits
exactly once. The pre-existing racy test is kept as written; it is how this was found.

Local: all 16 database suites pass under the gate's own per-suite isolation; `npm run typecheck`
(app, core, features, backend) clean — `tsconfig.backend.json` covers the new test file;
`staging-gate-contract-checks` 60/60; `staging-static-checks` 35/35.

Note: `npm --prefix backend test` runs every suite against ONE shared schema and fails 4–5 suites
with a varying set — on the unfixed baseline too. That is pre-existing cross-suite interference
and is not how CI runs it. The gate resets the schema per suite; use that loop to judge.

#### The queued workflows on `c85562e` — root cause was not runner capacity

`Container smoke` 35507608983 and `Staging gate` 35507608996 were both `run_attempt: 1` with
**`jobs: 0`** and `pending_deployments: 0`, while `CI` 35507608988 reached `run_attempt: 3` with 2
jobs. Both were created during the billing block and never materialised a job, so
`POST /runs/{id}/rerun` returns `{}` but cannot advance them. No approval gate, no concurrency
group. Resolved without bypassing anything: `staging-gate.yml` declares `workflow_dispatch`, so it
was dispatched on the real branch; `container-smoke.yml` has only `push` with a `paths` filter, and
a **first push to a brand-new branch gives the filter no diff base**, so it never fires — pushing
the parent commit first, then the candidate, creates a real diff. That parent-first push is how
`dc46107` got all three checks to fire.

#### Preserved evidence (off-repo, session scratchpad)

`FAILING-35539189798-staging-gate.log`, `PASSING-35539137829-staging-gate.log` and
`controlled-race.mjs` (the deterministic harness). The deterministic reproduction is now also
encoded in the repository as a test, which is the durable form.

#### Required checks on the new candidate `dc46107` — all green

| Workflow | Run | Result |
| --- | --- | --- |
| CI | 35540593480 | success |
| Staging gate | 35540593386 | success |
| Container smoke | 35540593397 | success |

All three fired and completed on the exact candidate SHA, in one push, with jobs materialised —
not a rerun of a stuck run.

#### Next action

Proceed with the already-approved isolated Events staging deployment on candidate `dc46107`. Nothing else about the approved scope
changed. Still outstanding: delete the temporary branch `claude/rewards-tenant-ci-rerun`.

### Current increment: payment/points reliability — draft PR #54

`claude/events-points-reliability` (worktree `talentos-points`), stacked on #48. `attachPaymentAttempt`,
`clearPaymentAttempt` and `release` no longer make any Rewards request inside a transaction or while a row lock
is held. Desired state is recorded first (generation + `SYNC_POINTS_HOLD` outbox item in the same commit),
Rewards is inspected then changed with no lock, and the result is recorded by compare-and-set. A release returns
the seat only after Rewards confirms the points. `createIntent` records intent and attempt together and hands out
a client secret only after Rewards confirms the attach. Outbox claims are fenced by `lease_token`. Migration
`012_points_hold_sync.sql` (additive; numbered to avoid #50's 010/011). Details and crash-window inventory:
`docs/architecture/events-points-hold-sync.md`.

- **Local evidence:** new `test/points-hold-sync.test.js`, 18 scenarios as the restricted API/worker roles on the
  isolated database `events_points_test` (18/18); 10 safeguard-removal mutations each made their targeted test fail;
  full service suite 280/280 twice; ESLint 0 errors.
- **CI:** PR #54 `870a1f7`, run 35232906370 — both jobs passed. Events service 280/280 in CI with the restricted roles (the 18 new scenarios ran, none skipped); Events journey 43; payments/tickets 12 (2 skipped by design); unit 1,032/1,032; general Playwright 113 passed, 1 skipped, 1 flaky unrelated (`responsive-public.spec.ts`, /careers overflow at 390 px, passed on retry).
- **Not touched:** main development database (still at migration 009), the £30 booking (PAID/REDEEMED/ISSUED,
  3 tickets), scanner phone-test data, both running stacks.
- **Remaining limitations:** Rewards cannot fence attach/clear by expected attempt (proposal for accqui-mobile:
  `expectedPaymentAttemptRef`); no notification for the attention queue; pre-012 rows not rewritten; no refund,
  reversal or event-cancellation workflow (excluded).
- **CI, kept separate:** code commit `870a1f7` → run 35232906370 passed (above). Docs-only `d48c375` → run 35233861833 passed; it is not code evidence.
- **Next (not started):** see "Rewards boundary proposal" below. Identity must wait for that and for ID-01 agreement.

### Rewards service boundary — IMPLEMENTED in two stacked draft PRs (17 Sep, evening)

Approved scope: the shared Rewards backend only, in accqui-mobile. No mobile screen, navigation or
Expo client file is touched; Events stays website-only. **Nothing is merged, deployed or enabled.**

| Repository | Branch / PR | Base |
| --- | --- | --- |
| accqui-mobile | `claude/events-points-service-auth` — **PR #10** (draft) | #7 `claude/events-points-operations`, with current `main` merged in for #8's ledger row-lock grant |
| accqui-talentos | `claude/events-points-service-integration` — draft PR | #54 `claude/events-points-reliability` |

**Dependency order: accqui-mobile #7 → accqui-mobile #10 → the Events follow-up.** The Events change
cannot work against the old routes; roll back in the reverse order.

**What was wrong** (reproduced against the 015 code before changing it):
- a late attach overwrote a newer payment attempt; a late clear removed a LIVE one, after which release
  was accepted and the payment that then succeeded could not be redeemed;
- **every hold mutation was callable with the customer's own session** — self-release mid-payment left
  an order PAID with no tickets, and a customer could reverse the points of an order already paid for;
- everything depended on a live customer session, so settlement after expiry failed;
- the API required an `Idempotency-Key` the adapter did not send, hidden by the harness's near-copy of
  the routes;
- a suspension after checkout blocked both settlement and release.

**What changed:** a generation fence at Rewards (migration 016; `expectedPaymentAttemptRef` alone is
NOT sufficient — it cannot tell "no attempt yet" from "the attempt was cleared"); service-only mutation
routes with per-operation service identities, default off; the customer's live session required only to
reserve; hold/order binding; write-once settlement reference; suspension no longer stranding money; one
route module shared by the API and the harness; and on the Events side a service credential from the
Cloud Run metadata server, generations and stable idempotency keys on every call, plus terminal
contradictions becoming durable attention cases instead of retry loops.

**Evidence** (details: `docs/architecture/events-rewards-boundary-proposal.md`):
- Rewards, as the restricted `accqui_api` role on a fresh schema per suite: `event-points.integration`
  64/64, `event-points-service-routes.integration` 14/14 (real HTTP), every other database suite green,
  `npm test` green, type-checks, lint and the staging gates green. CI on `cae760a`: CI, Staging gate and
  Container smoke all passed. 11 safeguard-removal mutations each failed their targeted test.
- Events, as the restricted roles: service suite 294/294; unit 1,032/1,032; lint 0 errors (20 warnings,
  identical on the base branch); production build passes with the CI environment values; no dependency
  or lockfile change.
- **Live against the actual local Rewards service:** ordinary checkout settles; the customer's token is
  refused on every mutation (401) and the old routes are gone (404); the worker settles and releases
  with no customer session and cannot spend; late requests are refused (`stale_generation`); release
  during a live payment is refused.
- **Stripe test mode, isolated stack and its own listener:** success; decline then success on the same
  intent; cancel then a new attempt; a missed webhook recovered by reconcile exactly once; a duplicate
  delivery answered `duplicate` with one settlement and one ticket; a release with no customer session.
- **Simulated, never to be reported otherwise:** signing keys. No hosted identity is proved.
- **CI:** accqui-mobile #10 `cae760a` — CI, Staging gate and Container smoke all passed.
  accqui-talentos #61 `4e9f978`, run 35275523410 — both jobs passed: Events service 294/294 (0 skipped),
  journey 43, payments/tickets 12 (2 skipped by design), general Playwright 114 passed, 0 flaky.
  #54's docs-only `65b0c10` also passed; that is documentation evidence, not code evidence.

**Kept for reproducibility** (isolated, none of them a development or production database):
`rewards_service_test`, `rewards_service_demo`, `rewards_race_repro` (Rewards) and `events_points_demo`
(Events). The temporary Events stack, its `stripe listen` and the second Rewards harness were stopped;
the running booking and scanner stacks were never touched.

**Still open:** no notification for the attention queue; pre-012 orders not rewritten; account closure
with an open hold is a Rewards-owner question; the worker cannot take a hold the inline attempt failed
to take (deliberate); refunds/cancellations remain manual via ola@accqui.com.

**Identity is NOT part of this increment.** What ID-01 must decide is listed in §7 of the boundary
document, including the durable member mapping across the Identity Platform cutover.

### Customer identity — IMPLEMENTED, draft PRs (18 September 2026)

| Repository | Branch / PR | Base |
| --- | --- | --- |
| accqui-mobile | `claude/events-member-resolution` — **PR #11** (draft) | PR #10 |
| accqui-talentos | `claude/events-member-identity` (worktree `talentos-identity`) — draft PR | `claude/events-points-service-integration` (#61) |

**Dependency order:** accqui-mobile #7 → #10 → #11 → this Events branch. Nothing
merges to `main` in either repository until the owner says so.

Events now learns who a customer is by asking Rewards, which already verifies
these sessions and already owns the member registry. It stores `accqui:<member id>`
on the order — the member, never the provider subject — and the points hold is
taken for that same member. Every order and ticket operation is scoped to it.
The customer's session travels only to read their balance and reserve their
points; settlement, release and recovery run on the service identity and keep
working after the session expires. An invalid session, an expired one, an
unavailable account and an identity authority that could not be reached are four
distinct answers, and none of them falls back to a development identity.

**State this was built against** (fetched 18 Sep): the website's bearer identity
seam is merged but **default-off**, main's own plan records "no traffic has
moved" and the imported staging tenant as disabled, and Rewards' main has no
Identity Platform verifier and no Events points feature. So **migration
continuity is NOT proved**: a token from the new provider resolving to the same
member needs a link that nothing merged has. That is an open ID-01 dependency.

**Evidence:** Events service suite 304/304 as the restricted roles (9 new
identity tests through the real HTTP API); unit 1,032/1,032; lint 0 errors;
app/e2e type-checks and the production build pass. Rewards: 21/21 route tests
with the real member registry, 64/64 hold tests, `npm test` 477/477, type-check,
staging static and contract gates. **Live against the actual local Rewards
routes:** a real session created an order whose member reference matched the
Rewards member and whose hold matched the order; no session, a malformed one and
a wrong-issuer one were all refused; with the Rewards process stopped the API
answered **503 `identity_unavailable`**, not a refusal; two orders on one session
produced exactly one member reference. **Simulated:** signing keys only — nothing
touched hosted GCP.

### Customer journey connected end to end — draft PR (18 September 2026)

Worktree `talentos-journey`, branch `claude/events-customer-journey`, which
**merges current `main`** into the Events stack (seven conflicts resolved:
`package.json` and the lockfile take main's newer versions plus the scanner's
`uqr`/`jsqr`; the Rewards shell keeps its labelled-sample prop; the partners page
and `/app` layout keep main's LIVE Rewards view model AND the Events journey
navigation; the two docs keep both records, with our stale workstream rows
dropped in favour of main's newer ones).

**What changed.** The website now forwards the signed-in customer's own session
to Events, reusing the merged Rewards gateway's session step (exported as
`customerAccessToken`) — there is one way to establish who the customer is, not
two. The development member reference must now be asked for by name
(`EVENTS_DEV_MEMBER_REF`); with neither a session nor that variable the client
does not call at all, so a failed sign-in can never quietly become "some
development member". The confirmation page no longer draws its sample when a
NAMED order is refused: somebody else's order is a 404, not a fabricated
"you're going".

**Rewards side (accqui-mobile PR #11).** Resolution is a LOOKUP: it created a
member before, through `ensureMember`, and now answers `account_setup_required`
for an identity with no membership. Onboarding is untouched where it belongs
(reserving points still brings a first-time member into being). The development
harness gained an external-identity option, separate service keys and
per-session introspection — all found by driving the real website through it.

**Demonstrated locally, in a browser, with two TEST ACCOUNTS in a local identity
stub** — "Alice" and "Bob" are fixtures in `scratchpad/journey-demo/identity-stub.mjs`,
not people and not hosted accounts. They have separate subjects and resolve to separate
members in the real local Rewards service and its PostgreSQL database:
sign in → browse → apply points → checkout → reserve → pay → settlement →
My tickets, for each of them. Each saw only their own tickets; each was refused
the other's order and tickets (404); a signed-out visitor was redirected to
sign-in; an expired session was refused (401); with the identity authority
stopped the service answered **503 `identity_unavailable`** and recovered when it
returned; and an order paid on a 20-second session was settled to PAID/REDEEMED
with a ticket by the worker alone, after the customer's session had expired.

**SIMULATED, and not to be reported otherwise:** the identity provider. A local
stub signs real-shaped ES256 tokens and answers the few Supabase Auth endpoints
the SSR client and the Rewards verifier use. **Nothing has contacted hosted
Supabase, Identity Platform or any GCP service, and no hosted configuration or
data was touched.** Migration continuity remains unproved: both login providers
resolving to one member needs the cross-provider link nothing merged has.

**Checks:** Events service 304/304 (restricted roles), unit 1,093/1,093, lint 0
errors, `tsc` for the app and the e2e project, production build with the CI
environment values. Rewards: 38/38 for the routes and contract, plus the staging
static gate.

### Staff event administration — draft PR #68 (18 September 2026)

Worktree `talentos-staff`, branch `claude/events-staff-admin`, based on #67. Plan item 3's
staff UI, which until now existed only as a service API driven by `curl`.

**Where it lives.** `/staff/event-administration`, deliberately NOT `/staff/events` — that
route belongs to PR #50's scanner screens, which are a DIFFERENT authority (a per-event door
grant at `/v1/event-staff/...`, versus this `accqui`-scope administration at `/v1/staff/...`).
`authorization.js` is explicit that one never implies the other. **This change and #50 touch no
file in common**, so they do not conflict.

**What it does.** List every event in every state; create and edit title, description, official
artwork, venue, date/time, timezone and entry conditions; set regular price, minimum selling
price, Accqui allocation and the sales window; save drafts, publish, close sales; and look up
the orders and tickets behind an event, including by the reference printed on a ticket.

**Service changes: three READS, no new mutation.** `GET /v1/staff/events/:id/orders`,
`GET /v1/staff/orders/:id` and `GET /v1/staff/tickets?reference=`. Create, update, allocation,
transitions and audit already existed and are used unchanged. Staff ticket and order views are
written out separately from the customer's rather than derived by deleting a key, so the QR
`credential` — a bearer capability — cannot be regained by a later column. A ticket reference
must be COMPLETE: a prefix search would be an enumeration oracle over every ticket sold.

**Authorization is unchanged and still fails closed.** Production administration refuses every
request and names its missing dependencies; the development authorizer cannot be constructed in
production. The website adds a third independent refusal: the preview guard, plus
`EVENTS_DEV_STAFF_ADMIN="true"`, plus a token of at least 24 characters. Missing any of them the
whole subtree 404s — measured against a production build. The token is read in `server-only`
modules and never rendered, returned, logged or put in a URL. **No TalentOS admin gains Events
permissions**: no Supabase session, `profiles.role` or partner claim is consulted anywhere.
Real staff identity remains a separate, unbuilt increment, and nothing here removes it from v1.

**Rules held to:** allocation never below what is held or sold (refused in code, again by a
trigger, and refused means unchanged); no per-person cap; `expectedVersion` on every mutation;
publish and close sales are the only lifecycle changes offered — cancellation, refunds and order
recovery are absent by decision, with the approved wording "email ola@accqui.com" kept; door
times converted through the venue's own zone so an evening near a clock change is not an hour
out; My tickets still inside the Partners/Events journey; the official Accqui `Logo` component
and the existing `.ev-` design system throughout.

**SIMULATED, and not to be reported otherwise: artwork storage.** The data model is real — the
row holds a server-chosen object NAME, never bytes and never a URL, as Cloud Storage will. The
storage is a directory on this machine served by a development-only route. There is no bucket,
no IAM, no signed URL and no Cloud Storage credential in this codebase. Also simulated, as
before: the staff identity (a shared development token, not a person) and the payments provider.

**Evidence.** Events service **317/317** as the restricted roles (+13 new); website unit
**1,117/1,117** (+24); browser **7/7** against the running service and database — create → edit →
publish → **appears in customer discovery** → close sales, the draft genuinely absent before
publication, an allocation below commitments refused and unchanged, field-level validation, the
orders and ticket-reference lookups, artwork stored/served/visible to customers, a non-image
refused despite claiming `image/png`, and no `ACQT1` credential in any staff page. No
regression: journey **43/43**, payments/tickets **13 passed 1 skipped** against CI-equivalent
seed data, lint 0 errors, both type-checks, production build. Details:
`docs/architecture/events-staff-administration.md`.

**CI on #68** `b6980e6`, run 35297489955 — both jobs passed. Events service **317/317** with the
restricted roles; the new **Staff event administration, connected mode** step ran the browser suite
against a real service and database, **7 passed**; journey 43; payments/tickets 12; unit
**1,117/1,117**; general Playwright **121 passed**.

**Found by testing, not by reading:** React resets an uncontrolled form once its action
resolves, so a refused submission handed back an EMPTY form — defeating the service's
"every problem at once" validation. Fixed. And the create page was being prerendered at build
time, which would have shipped a permanent 404; the subtree is now explicitly dynamic.

### Individual staff identity — draft PR #69 (18 September 2026)

Worktree `talentos-staff-auth`, branch `claude/events-staff-identity`, based on #68. Staff stop
being a shared token and become people.

**Two questions, in order.** WHO is answered at the EXISTING authentication boundary: the staff
member signs in exactly as a customer does, the website forwards their own session, and Events
asks Rewards to resolve it to `accqui:<member id>`. WHAT is answered by
`ticketing.administration_grants` (migration **013**) on every request — live, uncached, so a
revocation takes effect on the next request. Being able to sign in is not permission to
administer anything.

**One role, programme-wide:** `EVENTS_ADMIN`. Revocation is a timestamp, never a delete. The
member-reference format is pinned by a CHECK, so `dev:local-operator` cannot be written into a
real grant. **The serving role has SELECT and nothing else** — a compromised API cannot grant
itself administration or lock anybody out.

**Separation from scanner grants is structural.** `administration_grants` (programme-wide) and
#50's `event_staff_grants` (per-event) have DISJOINT role vocabularies: neither CHECK accepts the
other's values. A second table also keeps 013 independent of #50, which is a parallel branch, not
an ancestor. What this branch cannot test is the full cross-event case, because
`event_staff_grants` does not exist here — that belongs to whichever merges second.

**The first grant** is `scripts/grant-administration.mjs`, run by the owner against the database
and audited like everything else. Somebody has to be first, and at that moment no administrator
exists to authorise it; database access is already the highest authority in the system. It stays
the only route, and the Access screen says so rather than offering a button that could not work.

**Not automatically authorized:** no Supabase claim, `profiles.role`, partner claim or
`rewards_partner_access` row is read anywhere. A TalentOS `super_admin`, a partner and a customer
all arrive identically and are all refused without a grant.

**Architecture change worth naming.** `createProductionAuthorizer()` used to refuse EVERY
request and name two missing dependencies; one of them, the identity bridge, now exists and is
consumed, so a service configured with a Rewards adapter gets the real authorizer instead. The
blanket refusal is deliberately gone, and the fail-closed weight moves onto: no grant means
refused, the grants table is empty until somebody with database access acts, and the development
authorizers still cannot be constructed in production.

**Evidence.** `staff-identity.integration` **35/35**; whole Events service suite **352/352** as
the restricted roles (317 before); website unit **1,119/1,119**; lint 0 errors; both type-checks;
production build. Browser with TWO TEST ACCOUNTS IN A LOCAL IDENTITY STUB — "Alice" and "Bob"
are fixtures, not people, and the stub is not hosted authentication — against the real local
Rewards service, **6/6**: signed out → sent to sign in; an account with no grant signed in →
refused plainly on every page of the subtree; the granted account → admitted, named in the
banner, seeing its own grant. The previous increment's administration suite **7/7**, unchanged,
on the development path. Driven by hand: both accounts refused before any grant existed; the
first granted and admitted while the second stayed refused; every audit row naming the
individual account, including the ungranted one's refused attempt to close sales; revocation
effective immediately; an unreachable identity authority answering **503**, not a refusal.
**What this does NOT show:** that a hosted Supabase or Identity Platform token verifies
anywhere. The ACCOUNTS are simulated; the verification rules, member resolution, grant check and
audit rows are real. Details: `docs/architecture/events-staff-identity.md`.

**CI on #69** `583d617`, run 35338620221 — both jobs passed. Events service **352/352** with the
restricted roles (the 35 new identity tests ran, none skipped); staff administration browser suite
7 passed; journey 43; payments/tickets 12; unit **1,119/1,119**; general Playwright 121 passed.
The session-path browser spec SKIPS in CI by design — that job runs no identity provider — and is
covered locally plus by the service suite against a real database.

**SIMULATED:** the identity provider (a local stub — nothing has contacted hosted Supabase or
Identity Platform). **Migration continuity is still unproved**: a grant is exactly as
migration-safe as an order, and needs the same missing ID-01 cross-provider link. A staff member
must already be an Accqui member.

### Same-day event times — draft PR #70 (18 September 2026)

Worktree `talentos-times`, branch `claude/events-same-day-times`, based on #69.

**A same-day event was never blocked.** `ends_at > starts_at` is the only rule — the
`events_time_order` constraint and the validator — and a 14:00-to-20:00 event was accepted
through both the API and the staff form, checked before anything was changed. It only LOOKED
blocked: the customer page rendered "Saturday 21 November" above "Sat 21 Nov, 14:00 GMT — ends
Sat 21 Nov, 20:00 GMT", stating the date three times. It now reads "14:00 — 20:00 GMT", and an
event that really does run past midnight still names the second day.

**The venue's zone was being ignored.** Both formatters hard-coded Europe/London while the event
carries its own IANA zone and the staff form reads and writes in it, so a Paris event at 20:00
was shown to customers as 19:00. `formatEventWhen` takes the zone and REQUIRES it, so no default
can reintroduce the assumption; same-day-ness is decided at the venue too.

**Staff could not see the end time** on the list or manage pages — only inside the edit form.
Both ends now show, and each page's ad-hoc formatter is gone.

**Evidence:** 12 new unit tests (same-day, overnight, midnight exactly, either side of a British
clock change, one pair of instants in three zones, an unusable zone falling back); unit
**1,131/1,131**; lint 0 errors; both type-checks; production build; staff identity browser suite
6/6 unchanged; verified in a browser on a published same-day event. CI run 35340619164, both jobs
passed. Two tests caught my own wrong expectations — 23:00Z is already the next day in Paris.

**Deliberately unchanged:** the single-start displays (listing card, checkout, payment,
confirmation, My tickets) still use `formatEventTime` and keep the London assumption. Correct for
every venue in the catalogue today, and worth its own change rather than a silent sweep.

### Ticket email — draft PR #73 (18 September 2026)

Worktree `talentos-email`, branch `claude/events-ticket-email`, based on #72. **No external email
has been sent**, real sending is off by default, and nothing was provisioned or deployed.

**An approved boundary change, recorded.** Delivery is a background job with no customer session,
`accqui.members` has no email column, and `external_auth_subject` is a one-way fingerprint — so
there was no route to an address at all. The product owner approved storing the verified checkout
recipient in the Events database (`DECISIONS.md`, 18 Sep). Migration **014** adds
`ticketing.order_delivery_contacts`: one address per order, written in the SAME transaction as the
order, **write-once** (a trigger refuses UPDATE, so a later account change cannot redirect tickets
already bought), `insert` for the API which cannot read it back, `select` for the worker which
cannot write it, not granted to the analytics role, and `on delete cascade` as the whole retention
mechanism. Rewards is unchanged.

**Sent through the existing website integration.** The Events service holds no provider credential
and no SDK, and keeps its single `pg` dependency: it posts facts to one narrow website route,
which renders the new `events-tickets` template from the shared registry and sends through the
existing Resend choke point — so a ticket email gets the Accqui lockup, the legal footer,
admin-editable copy and an `email_sends` row like every other Accqui email. The route uses
**`EVENTS_MAIL_INTERNAL_TOKEN`, not `CRON_SECRET`** (that credential also drains the outbox and
reaps media), compared in constant time, 405 on anything but POST, 503 unless explicitly enabled.

**States claim only what is true.** `CAPTURED` (a file; nothing sent), `ACCEPTED` (provider took
it, id recorded), `SUPPRESSED`, `FAILED`. `DELIVERED` exists in the schema and is **never set** —
there is no delivery webhook, and claiming it on acceptance would be the overstatement the
vocabulary exists to prevent. `SENT` stays absent.

**Idempotency, stated precisely:** the provider key `events-ticket:<orderId>` covers the lost
response within the provider's own window (hours, not for ever); local state covers everything
after, because an `ACCEPTED` delivery is never sent again. Neither is claimed as a guarantee
alone. **Suppression is never bypassed** and there is no flag to add one. A failure retries,
abandons into the attention queue, and never touches ticket ownership.

**Evidence.** `ticket-delivery` **21/21** (transport selection with no silent fallback, the
website mailer's credential and stable key, acceptance/suppression/refusal outcomes, an OK
response claiming nothing treated as retryable, no QR credential in either form, the contact's
one-per-order/write-once/shape/source constraints, cascade deletion, and the restricted-role
privileges proved by running as those roles). Whole service suite **459/459** as the restricted
roles (438 before). Website unit **1,192/1,192**, lint 0 errors, both type-checks.

**Two existing tests were given a recipient** rather than loosened: a delivery test without one
now correctly refuses, which is the new behaviour working.

**THREE POINTS VERIFIED AGAINST THE IMPLEMENTATION (19 September), one a real defect.**

1. **The recipient's provenance — DEFECT FOUND AND FIXED.** The address was accepted from any
   `rewards-verified` caller. That proves WHO is asking; a customer holds their own valid session,
   so with curl they could have had their tickets emailed anywhere. It is now accepted only with
   `EVENTS_CONTACT_ASSERTION_TOKEN`, proving the caller is our own server, which read it from the
   session's verified claims. A test attempts the attack and asserts nothing is stored; the
   booking still succeeds either way.
2. **Retention — recorded as PENDING, not invented.** `ON DELETE CASCADE` prevents orphans and is
   not a retention policy. The published `/privacy` categories cover none of this, and the
   nearest precedent (Rewards ledger records) is itself awaiting confirmation. No period was
   invented and no financial history is deleted. What the schema now guarantees, proved by test:
   nothing holds a foreign key to a contact, so a future policy can erase the address while the
   order, its amounts and its payment record survive, and a settled delivery stays settled.
3. **The lost response — migration 015 adds `UNKNOWN`.** `first_attempt_at` is stamped BEFORE the
   provider call. A failure we READ is certain and retries as before. An unresolved one retries
   only while inside the provider window; past it the delivery **stops** at `UNKNOWN` with its
   reason — never resent, and never recorded `FAILED`, which would claim the customer got nothing
   when they may have their tickets. It surfaces in the existing attention queue as
   `unresolvedDeliveries`, and there is deliberately no resend button.
   `EVENTS_MAIL_IDEMPOTENCY_WINDOW_SECONDS` is configuration, not a claim, and defaults to **0**
   so an unset deployment escalates rather than assuming a window nobody promised.

Service suite now **470/470** as the restricted roles; `ticket-delivery` **32/32**.

**SIMULATED:** the email provider, in every automated test — nothing in CI or the suites sends.

**Sender domain CONFIRMED 19 September 2026:** the product owner reports Resend → Domains showing
**`mail.accqui.com` as Verified**. The admin screen was right and `DEPLOY.md` was stale; it is
corrected. **A trap worth knowing:** `RESEND_FROM_EMAIL` defaults in code to `hello@accqui.com` —
the APEX domain, which is not what was verified — so it must be set explicitly to an address on
`mail.accqui.com`.

**One test send AUTHORISED and PERFORMED (19 Sep) — it arrived.** One message, from
`Accqui <hello@mail.accqui.com>` to `ola@accqui.com`, subject `[TEST] Your tickets for
Leicester Jazz Nights: Opening Set`, landed in the INBOX, not spam. Confirmed by the product
owner with a screenshot: the Accqui lockup, the ticket panel (when/where/2 tickets/two
references), the My tickets button, the "ticket codes are not in this email" line and the
`ola@accqui.com` support line all rendered; `reply-to` showed `ola@accqui.com`. **The
authorisation is SPENT** — `scripts/send-one-ticket-test-email.mjs` must not be run again
without a fresh decision.

**RECORD IT AS RENDERING AND TRANSPORT EVIDENCE ONLY.** The script enters the path at the
provider call:

```
worker -> tickets.deliver() -> POST /api/internal/events-ticket-delivery
       -> sendTemplateWithResult -> sendCore -> Resend
                                                ^ the script starts here
```

So it proves the verified sending domain is accepted, that SPF/DKIM/DMARC align, that the
message reaches an inbox and that the template renders in a real client — and **nothing
about the delivery system**. Unexercised: the worker, a real order, `order_delivery_contacts`,
the `ticket_deliveries` states, `first_attempt_at`, the recorded provider message id, the
internal route and its token, suppression, admin overrides, `email_sends`, and the
`events-ticket:<orderId>` idempotency key. The message's details are hand-written constants;
no such order exists and the My tickets link is the production URL, which has no order to
show — **following it verifies no ticket access.** An end-to-end delivery test is separate
work and needs its own approval before any further external email.

**Reply-To corrected, smallest possible override.** The body says "email ola@accqui.com" for a
booking, refund or cancellation, but `sendCore` hard-coded `replyTo: "hello@accqui.com"` for
every template — a reply would have gone to a mailbox the message never named. `EmailTemplate`
now has an optional `replyTo`, `events-tickets` sets `ola@accqui.com`, and the default is
unchanged for the other 21 templates. Four tests in `tests/unit/email-reply-to.test.ts` assert
BOTH directions, that exactly one template overrides (so the default cannot drift), and that
any override names a monitored `accqui.com` mailbox — a Reply-To on the send-only subdomain
would bounce. Reverting the one-line fix makes the ticket test fail, checked. Website unit
**1,196/1,196**, lint 0 errors, `tsc` clean.

General ticket sending remains off (`EVENTS_MAIL_ENABLED`, `EVENTS_MAIL_TRANSPORT`).

### Leg A COMPLETE — the isolated delivery stack is RUNNING (19–20 September)

A fifth preview, built for this and **touching none of the other seven**. Ports and
databases are its own; both databases are disposable.

| Process | Port | Database |
| --- | --- | --- |
| Identity stub (SIMULATED provider, one account: `ola@accqui.com`) | 8330 | — |
| Local Supabase data stub (`scripts/local-supabase-data-stub.mjs`) | 8340 | `accqui_email_local` |
| Rewards service (real code, external identity) | 8304 | `rewards_maildeliver_verify` |
| Events booking service | 8180 | `events_maildeliver_verify` (migrations 001–015) |
| Website (`next dev`) | 3240 | — |

**Use `http://localhost:3240`, not `127.0.0.1:3240`.** Cookies are per HOST, so the
other previews' stale sessions on `127.0.0.1` collide; `localhost` is a clean jar.
`EVENTS_WEBSITE_BASE_URL` is set to the same host so the emailed link lands signed in.

**Order A `eef5dce5-…` — CAPTURED.** Bought and paid in the browser; 1 ticket; contact
`ola@accqui.com` / `website-account-verified` written in the order's own transaction;
delivery `CAPTURED` by `development-capture` with a file on disk carrying the `[TEST] `
subject and **no `ACQT1` credential**. Asked to deliver a second time through its own
code it answered `already_delivered` with **mailerCalls: 0** and wrote no second file.

**Order B `6bf3ed73-…` — genuinely PENDING.** Paid, 2 tickets, contact recorded,
`ticket_deliveries.status = PENDING`, `provider_message_id` NULL, `accepted_at` NULL,
outbox `DELIVER_TICKETS` PENDING with `attempts=1` and `last_error` = *the website mail
endpoint refused (503): Ticket delivery is not enabled*. Nothing was reset by hand: the
Events service is already on `EVENTS_MAIL_TRANSPORT=website`, and the website route is
503 because `EVENTS_MAIL_ENABLED` is unset. The delivery is genuinely owed.

**Nothing can deliver it by accident.** The outbox is drained INLINE, per order, by the
API after a webhook — there is no background drain — and the seven workers belonging to
the other previews are each on their own database (none on `events_maildeliver_verify`)
and none carries the website mail transport. No worker runs for this stack.

**No Resend key exists in the sending process.** `sendCore` reads `RESEND_API_KEY` in the
WEBSITE process; that process and its one child hold none, and the worktree has no
`.env.local`, `.env`, `.env.development` or `.env.production`. The owner's separate
Terminal export does **not** reach it — a different shell is a different environment.

**Suppression and email logging run locally through the real client.** 7/7 in
`tests/mail-local/`, and the live stack reaches the same store through the identity
origin. `email_sends` is at a deliberate **0-row baseline**, so after the authorised send
there will be exactly one row and no ambiguity about which. **Simulation limits, recorded:
the stub is not PostgREST and enforces no RLS** (all three tables are service-role-only
and that client bypasses RLS by design, so nothing that would otherwise apply is skipped);
the identity provider is simulated; payments are simulated; tickets are development-signed
and not valid for entry.

### Leg B COMPLETE — one email sent, and it went the whole way (20 September 2026)

**The authorisation is SPENT.** One message, for order `6bf3ed73-0a6e-4170-8aec-76a6f290def3`
only, and unlike the 19 September send it went through the entire path: the order, its stored
`order_delivery_contacts` row, the worker's own `deliver()`, the internal route, the
suppression check, and Resend.

| Record | Value |
| --- | --- |
| `ticket_deliveries.status` | **`ACCEPTED`** |
| `adapter` | `website` |
| `provider_message_id` | `01a0bbf0-8110-771c-a3f6-bb75a4810a29` |
| `first_attempt_at` | 19 Sep 23:58:35 — stamped on the FIRST attempt, the one the route refused |
| `accepted_at` | 20 Sep 00:11:36 |
| `delivered_at` | **NULL**, and it always will be — there is no webhook |
| `last_error` | none (the earlier 503 was cleared by success) |
| `email_sends` | exactly **one** row: `events-tickets`, `ola@accqui.com`, `sent`, `resend_id` **identical** to `provider_message_id`, `events_order` / that order |

**It cannot send again, and that was proved with the key still live.** Asked directly,
`deliver()` answered `already_delivered` with **mailerCalls: 0**. The outbox item was still
queued (the send went through a scoped script, not a drain), so that was drained too: outcome
`done`, **mailerCalls: 0**, no second `email_sends` row. The guard sits in `deliver()` before
any HTTP call, which is why the live credential made no difference.

**Sending is off again.** The website was restarted from its own env: no `RESEND_API_KEY`
anywhere in its process tree, no `EVENTS_MAIL_ENABLED`, and the internal route answers 503.

### CI HISTORY RECONCILED — the candidate's green run is real and still stands

GitHub Actions began failing account-wide on billing between **00:48 and 11:26 on
20 September**; those jobs never start (3–5s) and the annotation reads *"The job was not
started because recent account payments have failed or your spending limit needs to be
increased."* That is **not** a test result, and none of it lands on the code.

| Commit | Contents | CI | Reading |
| --- | --- | --- | --- |
| **`571489d`** | **CODE** — the artwork feature, 8 files | **success**, run 35477739563, 20 Sep 00:03Z | **The website candidate. Genuine historical evidence, and still valid: every commit after it is documentation only, so the code CI ran against is exactly the code proposed.** |
| `3bdee98` | docs only | success, 00:19Z | |
| `1cbc29d` | docs only | success, 00:48Z | last run before billing failed |
| `38278d2`, `150a100`, `58f3c4a` | docs only | failure, 11:26–11:36Z | **billing, never started** — says nothing about any code |

**Rewards is different and weaker, and must not be described the same way.**

| Commit | Contents | CI |
| --- | --- | --- |
| `7cb5b83` | the firebase-admin bump | CI, Staging gate, Container smoke — **all success**, 00:46Z |
| **`c85562e`** | **CODE** — the tenant fix. **The candidate.** | **all three failed on billing at 11:21Z — NO CI EVIDENCE AT ALL** |

So: the website candidate has a real green run; **the Rewards candidate has none**, only
local evidence (backend 231/231, root 477/477, `tsc` clean, 35 static checks, and a mutation
check where removing the guard fails 5 of 7). Its *parent* is green. **Neither candidate may
be called "green" as a pair until CI re-runs on `571489d` and `c85562e` after billing is
fixed.**

### gcloud INSTALLED, isolated configuration ready, sign-in pending

`brew install --cask google-cloud-sdk` → **Google Cloud SDK 585.0.0** at
`/opt/homebrew/share/google-cloud-sdk/bin` (also linked at `/opt/homebrew/bin/gcloud`).

**Isolation verified, not assumed:** configuration `accqui-events-readonly` created with
`--no-activate` and given `project = accqui-rewards-staging`. `gcloud config configurations
list` shows `default` still `IS_ACTIVE` with **no account and no project**, and there is
**no `application_default_credentials.json`** — ADC was deliberately not configured.

Inspection is blocked only on the owner running `gcloud auth login` against that
configuration; no credential exists yet.

### ROUTE AUDIT AND IAM CORRECTIONS — NOT READY TO PROVISION (20 September 2026)

**`gcloud` is genuinely absent, and so is any credential.** Searched beyond PATH: no binary
under `$HOME`, `/opt` or `/usr/local`, no Homebrew cask or formula, **no `~/.config/gcloud`
at all**, and Docker's daemon is not running. So read-only inspection failed for want of a
client AND a credential, not a role. Minimal install/login steps are written down in §4.7
and deliberately not run.

**Two corrections that were mine, not the reviewer's to catch:**

1. **The proposed `run.invoker` grant on Rewards would have broken existing clients.**
   Rewards authenticates callers in the APPLICATION — `createGoogleOidcInvokerVerifier`
   checks Google issuance, its own URL as audience, and an allowlist of caller emails —
   which is why the deployed staging API answers **401** rather than being refused at the
   edge. The mobile app sends a Firebase token to a publicly reachable service and would
   have been cut off. **The Rewards IAM policy is now not touched at all.**
2. **The worker was an afterthought in my plan and is first-class in the design.**
   `config.ts` reads `EVENTS_POINTS_API_SERVICE_ACCOUNT` **and**
   `EVENTS_POINTS_WORKER_SERVICE_ACCOUNT` separately and refuses to boot with neither.
   Both are **configuration** on the staging Rewards service; neither is a grant.

**Two credentials coexist, documented in `rewards-adapter.js`:** `Authorization` carries the
calling service's Google OIDC token from the Cloud Run metadata server (no key anywhere);
`X-Accqui-Member-Authorization` carries the customer's session, on `reserve` alone. Everything
after checkout runs on the service identity, "because a payment does not stop mattering when
an access token expires an hour after checkout".

**Every externally reachable route audited, not asserted.** Orders and `/v1/me/*` resolve the
member per route (the repository filters `member_ref` in the WHERE clause, so a mismatch is a
404); staff routes verify identity then read the grant live; scanner routes resolve the device
once before any body runs; the webhook verifies a Stripe signature over raw bytes.
**Deliberately open and returning only public data:** health (`{status}` only), the published
catalogue (through the `published_events` view, so drafts cannot leak), and public ticket
verification keys (labelled DEVELOPMENT). **The preview flag is a kill switch layered on top,
never the mechanism** — the staff layout calls the same identity-then-grant check the service
enforces.

**Cost figure corrected: £6–28/month is INCREMENTAL.** What `accqui-rewards-staging` already
spends is unrecorded, so the total is **UNKNOWN** and the existing £50 alert should be read,
not raised blind.

**NOT ASKING TO PROVISION YET.** Two reads outstanding: Cloud SQL tier/headroom/connections,
and current staging spend. **CI has no evidence on either candidate** — GitHub Actions is
blocked account-wide on billing; `571489d` and `c85562e` must be re-run and reported before
either is described as green.

### STAGING: AN ISOLATED ENVIRONMENT ALREADY EXISTS (20 September 2026)

Reading **both** repositories properly found what two drafts had proposed building.
`accqui-mobile/docs/cto/STAGING_DEPLOYMENT_RECORD.md` records a live, verified, isolated
staging project: **`accqui-rewards-staging`**, `europe-west2`, its own Cloud SQL instance
and `accqui` database, `accqui-rewards-api-staging` and `-worker-staging` deployed, a
migration-job pattern, **its own Identity Platform project**, and **a £50/month budget
alert already in place**. `/health/ready` 200 against real Cloud SQL; database privilege
verification 100 passed; the API login cannot create databases or roles.

**Three consequences.**

1. **The 302 imported accounts are excluded by a PROJECT BOUNDARY, not a toggle.** They are
   platform staging identities in the talentos environment's tenant. `accqui-rewards-staging`
   is a different Google Cloud project with its own Identity Platform, so the two synthetic
   test accounts are created there and the platform tenant is never enabled, configured or
   referenced.
2. **No load balancer and no IAP.** The existing verified convention is a public `*.run.app`
   with application authentication — proved in that record: "a protected points request
   without a Firebase bearer token returns 401", which only the application can answer.
   That removes the largest cost line. Cloud Run IAM: `allUsers` on the website and the
   Events API (Stripe must reach the webhook), **Cloud Scheduler only** on the worker, the
   Events SA only on Rewards. Every Events route already requires a session, a grant, a
   device credential or a valid Stripe signature. Hardened IAP+LB stays available at
   +£15–20 and needs no code change.
3. **Cost revised to £6–28/month**, with the recommendation to raise the existing alert
   £50 → £75 rather than create a budget. A budget still stops nothing.

**Cloud SQL capacity is still UNKNOWN and is not guessed.** `gcloud`, `gsutil` and `bq` are
**not installed on this machine**, so the authorised read-only commands could not be run.
The exact three commands and the exact roles needed (`cloudsql.viewer`, `monitoring.viewer`
on `accqui-rewards-staging`) are written out in §4.5 of the plan.

**Tenant enforcement shipped as accqui-mobile PR #12**, `c85562e`, isolated branch
`claude/rewards-identity-tenant-check`. `createIdentityPlatformVerifier` never read
`firebase.tenant`, and tenanted tokens share the issuer and audience of project-level ones,
so it accepted every population in the project at once. Now: no tenant configured =
enforced project-level, a tenanted token is refused; a tenant configured = only that
tenant, and an untenanted token is refused. Tightening project-level mode was checked, not
assumed — Supabase is still the production identity authority and the only tenant is
disabled. **The website verifier on `main` was already tenant-aware** (`actor.ts` verifies
"signature, audience, issuer, expiry, tenant and user state"); the Rewards backend was the
one lagging. Seven tests; removing the guard fails five. Backend **231/231**, root
**477/477**, `tsc` clean, staging static checks **35 passed**.

**Candidate pointer moved after checks passed:** `candidate/events-staging-rewards` →
`c85562e`, still containing #7, #10, #11 and `main`.

### STAGING PLAN CORRECTED, AND A VERIFIER GAP FOUND (20 September 2026)

Five corrections to the first draft, in `docs/architecture/events-staging-candidate.md`:

1. **Stripe ingress specified.** Signature verification already exists and is already
   mandatory (HMAC over raw bytes, constant-time, timestamp tolerance; the route refuses
   every delivery without `STRIPE_WEBHOOK_SECRET`). The Events service runs
   `internal-and-cloud-load-balancing`, and the load balancer's URL map publishes **only**
   `/v1/payments/webhook`, with Cloud Armor limiting it to Stripe's ranges. The booking API
   is not exposed.
2. **A private Cloud Run URL does not open in a browser** — it needs an `Authorization`
   header a browser never sends, so "named accounts get run.invoker" was wrong as a
   browsing story. Corrected to **IAP on an external HTTPS load balancer** at
   `events-stg.accqui.com`: Google sign-in in any browser or phone decides who reaches the
   deployment; the application's own Identity Platform login and the Events grants are
   separate gates and confer nothing on each other.
3. **REAL GAP FOUND — `createIdentityPlatformVerifier` never reads `firebase.tenant`.**
   Tenanted Identity Platform tokens carry the same `iss` and `aud` as the project, so the
   verifier accepts tokens from **any tenant in the project, including production**, and
   from project-level users. The staging tenant is in that project. **Must be fixed before
   provisioning**; the smallest change (~8 lines, fail-closed both ways, plus tests) is
   written out in §5.3 and deliberately **not applied** — it touches production identity
   paths and wants its own review.
4. **`roles/cloudsql.client` is instance-level, not database-scoped.** Isolation is
   PostgreSQL's job: per-service IAM DB users, `REVOKE CONNECT ... FROM PUBLIC`, explicit
   `GRANT CONNECT` only on the owning database, plus `REVOKE CONNECT` on the existing
   rehearsal database. The instance is **`accqui-platform-staging`** (PG17, private IP, IAM
   DB auth, no passwords) and currently holds `accqui_platform_rehearsal_20260917`. Its
   tier, storage headroom and connection limit are **not recorded here** and must be
   confirmed; the Rewards ledger instance is owned by accqui-mobile and must be confirmed
   by that owner.
5. **£40 was described as a cap; it is an alert.** A budget stops nothing. Cloud SQL is
   **not** zero-marginal, and auto storage increase is permanent. With the load balancer
   added — which does not scale to zero — the estimate is **~£22–45/month**, recommended
   budget **£60** with 50/90/100% alerts. The only reliable stop is manual: delete the
   services **and the forwarding rule**.

**Rewards dependency update applied** in its own commit `7cb5b83`:
`firebase-admin` 14.3.0 → 14.4.0, clearing four of six moderate advisories
(`@google-cloud/storage`, `retry-request`, `teeny-request`, `uuid`). Two remain — `gaxios`
and `uuid` nested under `@google-cloud/storage`'s own pinned range — and are **not**
forceable without a breaking change, so they wait for upstream. Backend **477/477**, `tsc`
clean, staging static checks **35 passed**, audit 6 → 2. **Candidate pointer moved:**
`candidate/events-staging-rewards` → `7cb5b83`, still containing #7, #10 and `main`.

**Retention and scanner operating policies remain pending and do NOT block this staging
window** — synthetic accounts, synthetic data. The two stale Stripe orders are left
untouched.

### INTEGRATED STAGING CANDIDATE — named, not built (20 September 2026)

Ancestry was inspected, and **no integration work was needed**.
`claude/events-artwork-storage` (#77, `571489d`) already contains every website branch
including #50 — which reached it through #71 — and current `main`. On accqui-mobile,
`claude/events-member-resolution` (#11, `cdce020`) already contains #7, #10 and its `main`.
`git merge-base --is-ancestor` returned CONTAINED for all of them.

So the candidates are pointers to existing commits. Nothing merged, nothing rebased, no
shared branch rewritten, nothing duplicated:

| Candidate | Repo | Commit |
| --- | --- | --- |
| `candidate/events-staging-website` | accqui-talentos | `571489d` |
| `candidate/events-staging-rewards` | accqui-mobile | `cdce020` |

**Checks:** CI on #77 **success** (run 35477739563); website unit **1,461/1,461**; Events
service **470/470** as restricted roles; Rewards backend **477/477**; lint 0 errors; `tsc`
clean; production build passes; Events migrations **001–015 applied in one pass** on an
empty database. **Dependency audit:** website 0, Events service 0, Rewards **backend 6
moderate** all via `firebase-admin` (a non-breaking bump to 14.4.0 clears them, not done
here), accqui-mobile root 14 moderate but **not in the staging path** — the backend has its
own manifest and imports none of them. No open defects against the candidate.

**The Netlify→Google blocker does not apply.** Inspected before declaring anything missing:
the website **already runs on Cloud Run** (`accqui-web-production`, `europe-west2`, via
Firebase Hosting, secrets in Secret Manager scoped to a dedicated runtime identity). The
workload that needs Google credentials is therefore a Cloud Run service with native ADC —
no key to create, no policy to weaken. Also already provisioned and reusable: private PG17
Cloud SQL with separate migration/runtime identities, three private data-class buckets
(artwork's is a fourth of the same shape), and an isolated Identity Platform tenant with
302 imported accounts, 301 disabled, currently disabled.

**Three tiers kept apart** in `docs/architecture/events-staging-candidate.md`: isolated test
accounts (the whole plan); existing-account migration continuity (**blocked on ID-01** — no
imported account may be enabled, or one human becomes two members); production launch only.

**The plan is written and NOT executed**: one bucket, three service accounts, two databases
on the existing instance, four private Cloud Run services, six secrets, two new test
accounts, one Stripe test webhook — `europe-west2`, ~$10–20/month, recommended **£40/month
budget**. Access by IAM, not obscurity. Rollback is deletion in reverse order; nothing
touches production or Supabase.

**Deliberately not built: a delivery webhook.** Provider acceptance is the claim —
`ACCEPTED` with a message id, `DELIVERED` never set.

**The two stale Stripe test orders, inspected read-only and not touched:**
`events_ticketing_dev / 6ecf4bbe…`, £12.00, `REQUIRES_PAYMENT`, **no** points hold, 1 seat;
and `events_points_demo / 72889eab…`, £10.00, `REQUIRES_PAYMENT`, **400 points still
`held`** (hold `b5f1441c…` in `rewards_service_demo`, expired 17 Sep) and 1 of only 10
seats. The other four open orders in `events_ticketing_dev` are development-provider, not
Stripe. Releasing them needs specific approval.

**Still pending, with options offered and nothing assumed:** delivery-contact retention, and
the scanner operating policies including post-pack revocation.

### Event artwork in Cloud Storage — draft PR, `claude/events-artwork-storage`

Worktree `talentos-artwork`, **based on the session-fix branch with current `main`
merged in**. The merge is the prerequisite, not a cleanup: `src/lib/storage` (main's
object store, from #74) did not exist in the Events stack, and artwork should not invent
a second way to put bytes in a bucket. Two conflicts, both resolved keeping main's
provider-neutral identity reads and this stack's additions on top.

**Artwork is a new data class on the existing contract**, with its own bucket — the only
one of the four whose bytes are shown to the public, and a class boundary is what stops a
poster read path resolving into tenancy evidence. The bucket map became `Partial` (a
made-up bucket name is worse than an absent one) and the constructor's data-class loop is
derived from `OBJECT_DATA_CLASSES` rather than hand-written — it had already drifted, and
the compiler then found every map that needed updating.

**A failed upload cannot break existing artwork.** Every upload writes a NEW object under
a fresh UUID at generation-match 0, so it can only create; the row moves afterwards in the
event's own `expectedVersion`-guarded PATCH. Validation failure, upload failure and PATCH
failure all leave the old artwork displayed. No in-place overwrite path exists.

**`EVENTS_ARTWORK_STORE` names the adapter exactly** (`gcs` / `development`), no trimming,
no case folding, no default, no fallback; the development adapter cannot be constructed in
production. Staff and customer experience unchanged: same form, same `<img>`, same
same-origin `/api/events-artwork/...` URL — which under GCS mints a short-lived,
generation-pinned signed URL per request, so no page or row ever holds one.

**Evidence: `tests/unit/events-artwork-storage.test.ts` 10/10 against a FAKE object store.**
Adapter selection and every near-miss spelling, the production refusal, server-chosen keys,
a fresh object id per upload, a failed write recorded nowhere, bytes not matching their
declared type, unsupported/empty/oversize files, a non-UUID event id, and which object
names the read path accepts including traversal and another data class.
**NOT proved: anything about Google Cloud Storage** — no bucket exists, no IAM binding was
made, no credential is in this codebase, no real signed URL or CORS has been exercised.

**Checks on the merged tree:** unit **1,461/1,461**, lint 0 errors, `tsc` clean.

**The hosted staging request is written down and NOT executed**:
`docs/architecture/events-artwork-storage.md` — proposed bucket
`accqui-events-artwork-stg` in `europe-west2` with public-access prevention enforced and
uniform access enabled (the code refuses a bucket without either), `objectCreator` +
`objectViewer` on that bucket only, `serviceAccountTokenCreator` on itself for v4 signing,
**no service-account key** (the org policy stays as it is), and ~**$12/month** dominated by
egress, with the assumptions stated. Nothing has been created and no spend incurred.

### FIXED — draft PR, branch `claude/events-tickets-session` (base #73)

**Opening My tickets without a usable session now leads to sign-in, and back.**
`/app/events/tickets` redirects to `/auth/signin?reauth=1&next=%2Fapp%2Fevents%2Ftickets`
through the existing `safeNext` gate, which is pinned by unit tests against
`//evil.test`, `/\evil.test`, `/app/events/../..//evil.test`, an absolute foreign URL
and `javascript:` — all of which fall back to `/portal`.

**Three defects, not one, and two were only found by running it.**

1. The page never caught `CustomerSessionRequired`, so being signed out rendered the
   journey's generic error card.
2. **`customerHeaders()` can only say whether a token could be BUILT.** A token this
   process still verified against a cached key set was refused by the booking service,
   and the page showed "something went wrong" instead of a sign-in. `myIssuedTickets`
   now reads the service's own verdict: **401 → sign in, 503 `identity_unavailable` →
   unavailable**, anything else → the sanitized boundary. This mirrors
   `authorization.js`, which already separates `AuthenticationError` from
   `IdentityUnavailableError` for exactly this reason.
3. **A redirect loop.** The sign-in page bypasses itself when a cookie exists, so it sent
   the customer straight back to the page that had just refused them — flicker, never a
   form. `reauth=1` suppresses that bypass, and only that.

**An outage is deliberately a different answer.** `CustomerIdentityUnavailable` renders
"We could not check your sign-in just now" with a retry and **no redirect** — sending
someone to sign in during an outage asks them to do the one thing that also cannot work.
The distinction is made at both ends: `isAuthRetryableFetchError` locally (a transport
failure, not an answer about the session) and the service's 503 remotely.

**The banner no longer invents a provider.** An unreadable balance used to fall through
to "development adapter" — a failure to ask becoming a claim about the answer, most
misleading exactly when a reader is diagnosing. Three states now: the real Rewards
service, a development adapter, or **unknown**.

**Never a fallback.** No development identity, no sample tickets, on any of these paths.

**Browser regression, `tests/e2e/events-tickets-session.spec.ts` — 5/5** against the
running stack and the real email-test order B:

| Checked | Result |
| --- | --- |
| Signed out → sign-in carrying `next=/app/events/tickets` → back to the tickets, real QR codes | passes |
| A session that is no longer usable → a FORM, not a loop → fresh sign-in → tickets | passes |
| Identity authority genuinely stopped → retryable unavailable state, no redirect | passes |
| A second account sees none of order B (`{"items":[]}`, 404 by direct id) and no sample | passes |
| An authentication failure never relabels the Rewards provider | passes |

The outage case replays a signed-in state captured while the stack was up: an empty
context is the "not signed in" case, which correctly redirects and would have hidden the
behaviour under test. Found by running it.

**The identity stub's signing key is now persisted** (`STUB_KEY_FILE`). It used to
regenerate on every start, silently invalidating tokens already in a browser and
surfacing much later as "your session is broken" — which is what cost the first
walkthrough.

**Checks:** website unit **1,207/1,207**, Events service **470/470** as the restricted
roles, `mail-local` **7/7**, lint 0 errors, `tsc` clean. Order B is untouched — still
`ACCEPTED` with `01a0bbf0-…` and exactly one `email_sends` row. **No email was sent, no
Resend key is present, and the internal route is still 503.**

### A REAL DEFECT the owner found by following the link

The emailed **My tickets** link opened and showed **"We could not load this page"** instead of
the tickets.

**Diagnosed, not guessed.** `/app/events/tickets` answers **500 when there is no usable
session** — verified both signed out entirely (`curl` with no cookies) and with an
unverifiable session. `customerHeaders()` raises `CustomerSessionRequired` and the page does
not catch it. The staff routes redirect to sign-in in the same situation; this one does not.
**That is the one link a ticket email exists to carry**, so a customer opening it on another
device, or after their session lapses, meets a generic error instead of a sign-in prompt.
Recorded in `DECISIONS.md`; **not fixed here**, it deserves its own increment.

What triggered it in this run was a harness artefact on top of that defect: the identity stub
regenerates its ES256 key on every start, and it was restarted (to add CORS) after the
original sign-in, so the browser held a token signed with a retired key. The first website
process had cached the old JWKS and kept working — which is why both bookings succeeded — and
the restart for the send fetched the new JWKS, at which point the token stopped verifying.
**After a fresh sign-in the page renders correctly**, showing order `6BF3ED73` with both
tickets (`DDA93-75EDB`, `014DE-0E78D`) and order `EEF5DCE5`. The product did the safe thing
throughout: it refused rather than falling back to a development member or showing anybody
else's tickets.

### Simulation limits that still stand

- **The email itself was real.** The provider, the sending domain, the transport and the
  delivery are not simulated, and neither are the Events records or the `email_sends` row.
- **The identity provider is a local stub.** `ola@accqui.com` here is a fixture in it, not a
  hosted account, and its signing key does not survive a restart.
- **The Supabase data API is a local stub, not PostgREST, and enforces no RLS.** Acceptable
  only because all three email tables are service-role-only and that client bypasses RLS by
  design; no policy that would otherwise apply is skipped. Policies remain untested here.
- **Payments are simulated** — the development provider's signed webhook, no money.
- **Tickets are signed with a development key and are not valid for entry.**
- **`DELIVERED` is still never set**, and no delivery webhook exists.

**The stack stays up** until the owner has read the authorised message and followed its My
tickets link.

### Door staff become individuals — draft PR #72 (18 September 2026)

Worktree `talentos-door`, branch `claude/events-door-identity`, **based on #71** (which is where
both grant tables exist together). Depends on #71, which depends on #70 and on #50.

**The blanket production refusal is gone, deliberately.**
`createProductionEventStaffAuthorizer` used to refuse every request and name the identity bridge
as its missing dependency. That dependency exists and is consumed, so door staff now use the SAME
interface as customers and administrators — `rewards.resolveMember({ memberToken })` returning
`accqui:<member id>`. A service started WITHOUT a way to resolve a session still refuses outright.

**Nothing else moved.** No new identity system, no new role table, no permissions framework. The
grant is still per-event, still `ticketing.event_staff_grants`, still read live by `requireRole`
on every request. Administration and door authority stay separate — now in the sharpest possible
form, since both seams take the same credential: one session, two authorities, and an
administrator with no door grant is still refused at the door.

**A device is still not a person.** A scanner phone authenticates with its own credential on its
own scheme against a stored hash. A person's session opens no device route, and the device's own
credential still works after that person's grant is revoked — which is what lets it work offline.

**`EVENTS_EVENT_STAFF_AUTH` names the mode exactly** (`session` or `development`), with no
trimming, no case folding, no default, and no fallback between them. In production the
development authorizer cannot be constructed at all.

**Evidence.** `door-identity` **26/26** through the real routes: sign-in naming the individual;
missing, malformed and expired credentials; an unreachable identity authority answering 503 on
both `/me` and a scanning route; signing in conferring no role and listing no events; an operator
granted event A refused on every route for event B and seeing only A; revocation blocking the
next online request through the real revoke route, with the row kept and the revoking
administrator recorded; device registration, activation and pack authority recorded against the
PERSON; the device credential proven separate from the session in both directions. Whole service
suite **438/438** as the restricted roles (412 before). Website unit **1,192/1,192** (+8 for the
website mode selection). Offline scanner browser suite **7/7** unchanged on the development path,
including controlled handover and both release blockers. Lint 0 errors, both type-checks,
production build.

**The 16 cross-authority separation tests from #71 are preserved.** One assertion was updated
because this increment deliberately changed its premise: it read "still refuses every production
event-staff request", and now pins what still has to hold — a service with no way to resolve a
session refuses outright.

**DEMONSTRATED IN A BROWSER (18 September, later).** The gap recorded here earlier is closed. A
SEPARATE temporary stack was built rather than restarting anything: its own identity stub (8320,
freshly generated key and fresh subjects), its own Rewards service (8303) on its own database
`rewards_door_verify` loaded from a schema-only dump, its own Events service (8172) on
`events_door_verify`, and its own website (3250). No existing preview was restarted or modified,
and the whole stack was stopped afterwards; its four databases are disposable.

`events-door-identity.spec.ts` — **5/5 through the actual website**, plus the outage case run
separately with the identity authority genuinely stopped (**1/1**):

| Checked | Result |
| --- | --- |
| Signed-out staff sent to sign in | redirect to `/auth/signin?next=/staff/events`, not a refusal |
| Signing in alone grants no access | named individually, "No event roles are granted to this identity", neither event listed |
| Event A grant → prepare and activate | phone paired, activated, authority epoch assigned, recorded against the person |
| Same person on event B | not listed, and the page is a 404 |
| Administrator with no door grant | administers event A, and the door page is a 404 |
| Identity-service outage | temporary-error page, "not a refusal", **no `dev:` reference anywhere** |

Revocation was checked at the service after the browser run: scanning 200 → revoke → **403 on the
very next request**, and 403 on pack preparation. The activated DEVICE stayed `ACTIVE` with its
authority epoch — revoking a person's grant does not retire their device, and **nothing here
reaches a phone that is already offline**.

**Two defects in my own test, found by running it:** the first version intercepted browser
requests to simulate an outage, which proves nothing because identity is resolved SERVER-side — it
is now driven by the harness actually stopping the service, behind `EVENTS_E2E_IDENTITY_DOWN`. The
second version did not sign in first, so it was testing the signed-out redirect instead. Both
fixed. The preparation test also mints a FRESH event each run, because only one device may be
active per event and retiring one to make room would be changing handover behaviour to suit a test.

**Identity remains LOCALLY SIMULATED.** The provider is a stub signing real-shaped ES256 tokens;
"Alice" and "Bob" are fixtures in it, not people. The verification rules, member resolution,
per-event grant checks, audit rows and device credentials are real. **Nothing contacted hosted
Supabase, Identity Platform or any GCP service.**

**SIMULATED:** the identity provider, in every test here — a stand-in answering the way the real
service does. Nothing has contacted hosted Supabase or Identity Platform.

**CI on #72** `c290cf4`, run 35348956745 — both jobs passed.

### Scanner + staff identity, integrated — draft PR #71 (18 September 2026)

Worktree `talentos-integration`, branch `claude/events-scanner-identity-integration`: #70 with
`claude/events-scanner-app` (#50) merged in. Feature-branch integration only; nothing merges to
`main`, and neither source branch was rewritten.

**Why.** #69 built administration grants and #50 built per-event door grants on branches that
could not see each other. Each asserted its own half and said so; neither could assert that
holding one confers nothing of the other, because neither tree had both tables. This is the
first tree that does.

**Five conflicts, all resolved without changing behaviour:** `package.json` (keep main's newer
`eslint-config-next`; `jsqr` moves to `dependencies`, where the scanner had it and where runtime
code belongs), the regenerated lockfile, `src/index.js` and `src/api.js` (both authorizers and
both route blocks coexist — `authorization.js` merged cleanly on its own), and the CI workflow
(both steps kept, administration then scanning). Migrations interleave as
010, 011, 012, 013 and applied in one pass on a fresh database.

**`authority-separation.integration` 16/16**, over the real HTTP routes with both grant tables
present:
- an Events administrator with no door grant is refused on every scanner route for that event —
  presenting the SAME identity string — and refused outright when presenting an administration
  session to a door route at all, because the two seams read different headers;
- a `SCANNER_OPERATOR`, and an `EVENT_MANAGER`, are refused on every administration route
  including the one that hands OUT door roles, which is itself an administration act;
- an operator granted event A is refused on every door route for event B, sees only A in their
  own list, and cannot activate B's device by naming A in the path;
- revocation blocks the next ONLINE request on both sides, through the real revoke route, and
  the row survives with the revoking administrator recorded;
- neither CHECK constraint accepts the other's role values, so the separation is structural
  rather than careful.

**Offline behaviour unchanged, and not overstated.** Registration, activation, one active device
per event and controlled handover all still work with administration in the tree. One test exists
for what it REFUSES to assert: revoking a person's grant stops their online requests on the next
one, and does **not** reach a phone already holding a downloaded pack — the pack is valid offline
by design, the device authenticates as itself rather than as a person, and no network call happens
for it to be refused on.

**Correction to earlier wording in this file.** An earlier version of this section called queuing a
revocation until reconnect "the approved operating policy (O2)". That was wrong, and the citation
does not exist. `docs/DECISIONS.md` records O1/O2/O3 — which include "post-pack revocation
coordination" — as **"Explicit operating-policy approval remains PENDING"**, and the document that
supersedes those drafts, `docs/architecture/events-scanner-operating-policies.md`, has no
queued-revocation rule among its CONFIRMED rules; §2.5 records only that the manual admission
procedure "will be resolved before live use". **What the code does is settled; what staff should do
about an offline device is an operational decision that is PENDING approval.**

**Combined regression result.** Events service **412/412** as the restricted roles (352 + 44 from
#50, +16 new); website unit **1,184/1,184**; lint 0 errors (21 warnings, the extra one pre-existing
in a #50 script); both type-checks; production build with `/staff/event-administration`,
`/staff/events` and `/scanner` all present and no file in common. Browser against one combined
stack: administration **7/7** and offline scanner **7/7**, the latter including camera and manual
scans, a two-tab race, controlled handover, both release-blocker regressions and the
storage-loss path.

**No integration defects were found**, so none were invented: the only changes on this branch are
the conflict resolutions, the new test file and documentation wording.

**CI on #71** `ffd7dd0`, run 35342659965 — both jobs passed. Events service **412/412** with the
restricted roles (the 16 separation tests ran, none skipped); staff administration 7; offline
scanner 7; journey 43; payments/tickets 12; unit **1,184/1,184**; general Playwright 121.

**Still development-only on the door side.** This branch gives ADMINISTRATION a real individual
identity. The event-staff seam is unchanged — a reference from a header behind a flag — and
`createProductionEventStaffAuthorizer` still refuses every request. Giving door staff individual
identity is separate work and nothing here should be read as having done it.

### Branches, commits and CI (checked 18 September 2026, ~03:00)

| Worktree | Branch (PR) | HEAD | Uncommitted | CI |
| --- | --- | --- | --- | --- |
| `talentos-email` | `claude/events-ticket-email` (**#73**, base #72) | see git | none | pending first run |
| `talentos-door` | `claude/events-door-identity` (#72, base #71) | `4d7692e` | none | run 35348956745 — **both jobs passed** |
| `talentos-integration` | `claude/events-scanner-identity-integration` (#71, integration) | `c65f588` | none | run 35342659965 — **both jobs passed** |
| `talentos-times` | `claude/events-same-day-times` (#70) | `d7a9e27` | none | run 35340619164 — **both jobs passed** |
| `talentos-staff-auth` | `claude/events-staff-identity` (#69) | `934b8bd` | none | run 35338620221 — **both jobs passed** |
| `talentos-staff` | `claude/events-staff-admin` (#68) | `edaf9e5` | none | run 35297489955 — **both jobs passed** |
| `talentos-journey` | `claude/events-customer-journey` (#67) | `e75227c` | none | run 35290085173 — **both jobs passed** |
| `talentos-identity` | `claude/events-member-identity` (#65) | `cd732d3` | none | run 35285489531 — both jobs passed |
| `talentos-points-service` | `claude/events-points-service-integration` (#61) | `da9eb34` | none | run 35275523410 — both jobs passed |
| `talentos-points` | `claude/events-points-reliability` (#54) | `65b0c10` | none | passed (docs commit) |
| `mobile-identity` | `claude/events-member-resolution` (**#11**) | `cdce020` | none | CI, Staging gate, Container smoke — all passed |
| `mobile-service-auth` | `claude/events-points-service-auth` (#10) | `1134d37` | none | all three passed |
| `talentos-tickets`, `talentos-scanner`, `talentos-scanner-blocker`, `talentos-ci`, `talentos`, `accqui-mobile`, `mobile` | unchanged | — | — | — |

The CI `events` job gained a step, **Staff event administration, connected mode**, which runs
`events-staff` against the same service the payments and tickets specs use, with
`EVENTS_DEV_STAFF_ADMIN`, the job's existing local staff token and a temporary artwork
directory. `EVENTS_E2E_STAFF` gates the spec, so a run without a service SKIPS rather than
failing for the wrong reason.

**Test results on the newest tips.** Events service **304/304** as the restricted
`ticketing_api_local` / `ticketing_worker_local` roles (9 of them the customer-identity suite driven
through the real HTTP API); website unit **1,093/1,093**; ESLint **0 errors** (20 warnings, identical on
the base branch); `tsc` for the app and the e2e project; production build with the CI environment
values; browser suite **114 passed**; Events journey 43; payments/tickets 12 (2 skipped by design).
Rewards: `event-points.integration` **64/64** and `event-points-service-routes.integration` **23/23** as
the restricted `accqui_api` role on a fresh schema per suite, `npm test` 477/477, type-check, and the
staging static (35) and contract (60) gates.

### Local preview — RUNNING, leave it alone unless the owner says otherwise

**Website: http://127.0.0.1:3200** — the connected customer journey (sign in → events → points →
checkout → payment → My tickets).

Two test accounts exist in the local identity stub — fixtures, not people, and not hosted
accounts. Their e-mail addresses are `alice@example.test` and `bob@example.test`; the
passwords are constants in the demonstration stub, NOT recorded here — read them from
`scratchpad/journey-demo/identity-stub.mjs` in the session scratchpad. The published demonstration
event is *Leicester Live: Preview Night*.

| Process | Port | Pid (18 Sep 00:30) | What it is |
| --- | --- | --- | --- |
| Identity stub | 8310 | 26504 | LOCAL, SIMULATED identity provider |
| Rewards points service | 8302 | 26517 | the real Rewards code, database `rewards_journey_demo` |
| Events booking service | 8130 | 26531 | branch `claude/events-customer-journey`, database `events_journey_demo` |
| Events recovery worker | — | 26533 | service credential only, no customer session |
| Website (`next dev`) | 3200 | 18788 | the same branch |

Their configuration lives in the session scratchpad (`journey-demo/*.env`, owner-only). Stopping them
is `kill` on those pids; the two demonstration databases can be dropped afterwards. **None of this is
the owner's own stack**: the booking stack (8100/3000, worker, Stripe listener, Rewards harness 8200)
and the scanner stack (8110/3100) are untouched and still running.

**Staff administration: http://127.0.0.1:3210/staff/event-administration** — a SECOND, separate
preview for PR #68, on its own database `events_staff_demo` with its own test data. It does not
touch the customer-journey preview above, and uses the DEVELOPMENT Rewards adapter and development
member header rather than the real local Rewards service, so the two are fully independent.

| Process | Port | Pid (18 Sep 03:00) | What it is |
| --- | --- | --- | --- |
| Events booking service | 8140 | see `staff-demo/api.pid` | branch `claude/events-staff-admin`, database `events_staff_demo` |
| Events recovery worker | — | see `staff-demo/worker.pid` | |
| Website (`next dev`) | 3210 | see `staff-demo/web.pid` | the same branch |

**Staff identity: http://127.0.0.1:3220/staff/event-administration** — a THIRD preview, for
PR #69, on database `events_staffauth_demo` with Events on 8150. It runs `EVENTS_STAFF_ADMIN=session`
with NO shared staff token: every call is made as whoever is signed in. It REUSES the
customer-journey preview's identity stub (8310) and its real Rewards service (8302) read-only —
resolving a session is a lookup and writes nothing — so that preview is untouched. Two TEST
ACCOUNTS in the stub, not people and not hosted: **alice@example.test** holds `EVENTS_ADMIN`,
**bob@example.test** holds nothing and is refused.
A second service on 8152 with database `events_staffauth_dev` runs the DEVELOPMENT path so the
previous increment's suite can be re-run; both are disposable. Configuration and both people's
session tokens are in `staffauth-demo/` in the session scratchpad, owner-only.

Its configuration is in the session scratchpad (`staff-demo/*.env`, owner-only), including the
development staff token — which authenticates nothing outside this machine. Seeded for review:
*Leicester Jazz Nights: Opening Set* (published, one paid order, three test tickets) and
*Leicester Comedy Cellar: Saturday Late* (a draft to publish). A second service on 8141 with
database `events_staff_ci` was used to re-run the connected suites against CI-equivalent seed
data; it is disposable.

### What the preview does NOT prove

- **The identity provider is SIMULATED.** A local stub signs real-shaped ES256 tokens and answers the
  few Supabase Auth endpoints the website's SSR client and the Rewards verifier use. The token claims,
  the verification rules and the two separate subjects are real; the provider is not. **Nothing has
  contacted hosted Supabase, Identity Platform or any GCP service**, and no hosted configuration,
  tenant or data was touched. A hosted token has never been verified anywhere.
- **Payments in the preview are SIMULATED.** The preview runs the development provider: the "Simulate
  succeeded" button emits the signed webhook a real provider would send, so verification, ordering, the
  amount check and the outbox all run — but no money moves and there is no Stripe key. Stripe TEST mode
  was proved separately on an isolated stack (success; decline then success on the same intent; cancel
  then retry; a missed webhook recovered by reconcile exactly once; a duplicate delivery answered
  `duplicate`; release with no customer session).
- **Migration continuity is UNPROVED.** A durable member id preserves ownership, but a person keeps
  their points and tickets across the Identity Platform cutover only if a token from the NEW provider
  resolves to the SAME member. Nothing merged does that: `members.external_auth_subject` is unique and
  `member_auth_subject_fingerprints` holds one fingerprint per key version of ONE subject. The
  cross-provider link is an open ID-01 dependency.
- Tickets in the preview are signed with a development key and are **not valid for entry**.

### Remaining work (18 September 2026)

**Blocking the customer journey going anywhere hosted**
1. The cross-provider member link (ID-01, accqui-mobile) — without it the cutover splits accounts.
2. Hosted verification: a real Supabase/Identity Platform token and a real Google OIDC service token,
   with `EVENTS_POINTS_SERVICE_ENABLED` and the `events` capability enabled in staging.
3. Rebasing the Events stack onto `main` (PR #67 merges main in; #54–#65 have not).

**Events v1, still unbuilt**
4. ~~Staff UI for creating, editing, publishing and allocating events~~ — **built in PR #68**,
   with ~~real per-person staff identity~~ **built in PR #69** (both draft, unmerged). What
   remains behind them: hosted verification of a real token, the ID-01 cross-provider member
   link, Cloud Storage artwork in place of the development stand-in, a read-only support role,
   granting through a screen rather than the script, and pagination on the staff lists (capped,
   uncursored, which is the existing convention).
5. Real e-mail sending, production signing keys and a sender domain.
6. Scanner launch requirements: hosted authorization, production-build validation, operating-policy
   approval, production keys, and the remaining device verification (the "unknown" counter on a phone,
   Android, other iOS versions, restart/background, sustained offline use).
7. Two stale Stripe test orders left open (not authorised to cancel).

**Deliberately excluded:** refunds, cancellations and event-cancellation workflows — manual via
ola@accqui.com — and any staff identity or role model, which has not been designed or approved.

### Scanner: status in one paragraph

**The scanner is NOT production-ready.** The specific defects investigated on 17 September are resolved and
verified (see the table below): the two release blockers by their exact iPhone scenarios, the stale ADMIT on the
iPhone, and the lost-storage counter in desktop automation only. Launch still requires: **hosted
authorization** (production event-staff identity and device enrolment; today development-only, production
refuses), **production-build validation** (the preview guard refuses the scanner in a production build, so no
production build of the scanner has run), **operating-policy approval** (sales cutoff, checkout window, earliest
preparation, expiry; manual admission procedure for manually refunded tickets), **production signing keys**, and
**remaining device verification** (the "unknown" counter on a phone, Android Chrome, other iOS versions, device
restart/background termination, sustained offline use).

### Scanner phone test and verification

The physical iPhone test of the development offline scanner (PR #50) is complete. Afterwards the lost-storage
counter was fixed in `87eb179` (approved wording: "unknown"); **its iPhone check is PENDING for the next
consolidated device test before release** — do not reinstall certificates or phone access just for it.

**Review of `87eb179`:** presentation and tests only. The only source change is the status-card JSX in
`ScannerApp.tsx`: when `integrity.status === "lost"` it renders "unknown" (plus still-readable records) from
the same `journal`/`unsynced` values it already had. No change to `store.ts`, the service worker, admission
recording, synchronisation, loss reporting, handover, pairing or the server. Tests only add assertions.

### Scanner verification table (17 September 2026)

Device for every phone row: **iPhone 14 Pro Max, iOS 26.6.2, Safari Home Screen app**, HTTPS gateway limited to
the phone. Commit tested is the scanner code on the stack at the time; only the listed commits count.

**A. Verified on the iPhone**

| Scenario | Commit(s) tested on the iPhone | Notes |
| --- | --- | --- |
| Trusted HTTPS install, Home Screen app, persistent storage granted | `b528f01`, `2e0fc3a` | A certificate warning appeared once while full trust was off; that visit was closed and its data cleared |
| Fresh install contains no earlier scanner data (read-only Web Inspector checks) | `2e0fc3a` | |
| Pair by QR with the phone camera, activate, download and acknowledge pack | `b528f01`, `2e0fc3a` | |
| Real camera QR scan online: ADMIT, uploaded at once | `b528f01` | At `2e0fc3a` the camera was used offline |
| Offline ADMIT, then repeat refused from local records | `b528f01`, `2e0fc3a` | First ADMIT screenshots missing in both runs; saved record confirmed by refusal text / storage check |
| First install, one page load: Offline ready only with a complete saved page copy (28/28 assets) | `2e0fc3a` | At `b528f01` this **failed** (Offline ready shown, offline relaunch could not open) |
| Close completely and reopen offline, admissions intact | `2e0fc3a` (single-load install); `b528f01` only after a later online load had saved the page | |
| Reconnect: automatic sync, exactly one server row per ticket, 0 conflicts | `b528f01`, `2e0fc3a` | |
| Manual reference: admitted reference refused, unused one admitted | `b528f01` (refusal is tester report); `2e0fc3a` admit only | |
| Controlled handover: SURRENDERED, phone returns to pairing | `b528f01`, `2e0fc3a` | |
| No green ADMIT left on screen after handover | `2e0fc3a` | At `b528f01` this **failed** |
| Database deleted with an unsent admission: same-page offline reload and full reopen both stop ("Stop scanning with this phone"), no Offline ready, no scanning, no pairing, no loop; online stays stopped; server 0 admissions | `2e0fc3a` | Deletion "deleted" is tester report. Clean start before pairing is indirect evidence |
| Phone without credentials cannot report its loss; server keeps the device ACTIVE and blocks a replacement | `2e0fc3a` | Confirmed limitation, not a defect |

**B. Verified only in desktop automation (Playwright, Chrome locally and bundled Chromium in CI) or unit/service tests**

| Scenario | Where |
| --- | --- |
| Lost-storage status card reads "unknown", never a confident count (`87eb179`) | e2e local + CI `c230f60`; **iPhone pending** (at `2e0fc3a` the phone showed the "0" defect) |
| Offline reload receiving a fresh document (the original CI condition) | e2e `…-reload-blocker` |
| No persistent storage granted: pack installs but no Offline ready and no scanning | e2e (the iPhone always granted persistence) |
| Journal-only loss (JOURNAL_INCOMPLETE) | e2e |
| Storage behind the server (BEHIND_SERVER): reported, staff alert, preparation blocked | e2e + service tests |
| All site data cleared: phone re-pairs as a new device, activation refused while the old device holds authority | e2e (on the iPhone only the staff refusal message was seen) |
| Two tabs racing on one ticket: exactly one ADMIT | e2e |
| Replacement blocked while a device is active; replacement pack refuses admitted tickets offline | e2e + service tests |
| Resent record answers `duplicate`; second admission stored as a conflict; malformed/foreign/reused records rejected | e2e + service tests |
| Readiness blockers (sales open, checkout window, unresolved payments, no exclusion), per-event roles, device authentication over HTTP | service tests |
| Pack expiry, clock behind records, wrong event, invalid credential | unit tests (admission decision) |

**Not tested anywhere:** Android Chrome (no device); other iPhones/iOS versions; real storage eviction;
device restart and long background termination; sustained offline operation at an event; production build
(the preview guard refuses the scanner in production); production keys; conflict resolution through the staff UI.

**C. Remaining defects and release blockers (scanner)**
- **Release blockers:** none open. Both closed by their exact iPhone scenarios at `2e0fc3a` (first-install
  Offline ready; offline reload after database deletion).
- **Pending verification:** the "unknown" counter (`87eb179`) on a physical phone.
- **Open defects:** none known in scanner logic. Cosmetic: page content scrolls under the iOS status bar in the
  Home Screen app; `/icon-32.png` missing (404).
- **Launch requirements (not defects; the scanner is not production-ready):** hosted authorization (production
  event-staff identity, device enrolment); production-build validation; operating-policy approval (timing values;
  manual admission procedure for manually refunded tickets); production signing keys; remaining device
  verification (counter on a phone, Android, other iOS versions, restart/background, sustained offline).

**D. Latest CI:** #50 `c230f60`, run 35229682012 — **both jobs passed**: scanner step 7/7, Events journey 43,
payments/tickets 12 (2 skipped by design), unit 1,085/1,085, general Playwright 114 passed, 1 skipped, 0 flaky.

### Remaining v1 work (assessed 17 September 2026 against `events-ticketing-v1.md` and DECISIONS)

Refunds/cancellation features stay excluded (manual via ola@accqui.com).

| Plan item | State (development) | Unfinished FEATURES (code) | Deployment / configuration | Testing |
| --- | --- | --- | --- | --- |
| 1–2 Design, pricing core | Done | — | — | — |
| 3 Event administration and discovery | Customer discovery pages and staff API exist; staff scanner screens exist; **staff administration UI in draft PR #68** | Real per-person staff identity (production administration still refuses) | Artwork storage (Cloud Storage) — #68 ships a DEVELOPMENT stand-in only | Staff administration browser suite 7/7 (#68) |
| 4 Inventory and orders | Done, incl. no per-person cap and Rewards order-scoped holds (accqui-mobile PR #7, unmerged) | ~~Rewards calls inside the transaction in attach/clear/release~~ **fixed in draft PR #54** (not merged). Rewards-side fencing proposal (`expectedPaymentAttemptRef`) open. Zero-cash stays refused until decided | Rewards PR #7 merge/deploy (other repo) | — |
| 5 Stripe checkout | Test mode verified end to end incl. 3DS | Two stale orders left open (not authorised to cancel) | Live keys, webhook endpoint | Refund/dispute events only escalated (feature excluded) |
| 6 Tickets and delivery | DEVELOPMENT trust domain; email captured to files | **Real email sending adapter** | **Production signing keys (Secret Manager/KMS), email sender domain** | Delivery failure/retry against a real provider |
| 7 Offline scanner | Development build phone-tested (table above) | Production event-staff identity (see 8) | Production timing approval; scanner allowed in production build | Consolidated device test: counter check, Android, restart/background |
| 8 Identity and staging | Customer identity built (#65/#67); **event administration identity built in #69** — individual sign-in through the existing boundary plus an explicit Events grant. Event-staff (door) authorizer still refuses by design | **Consume the merged Supabase↔Rewards bridge for members; real staff identity for grants** (needs ID-01 interface agreement) | Netlify → private Cloud Run identity (unresolved); Cloud Run/Cloud SQL (paid; not authorised) | Staging dependency contract tests |

**Done since (PR #54):** the increment recommended below. **Next proposed:** identity integration, scope awaiting agreement.

**Previously recommended next bounded increment:** fix the Rewards-call-inside-transaction defect in `attachPaymentAttempt`,
`clearPaymentAttempt` and `release`, using the settlement pattern from migration 008 (durable intent in a
transaction, the Rewards call with no lock, a resumable completing transaction), with crash-point and
concurrency tests on real PostgreSQL. Fully local, no infrastructure or decisions needed, and it removes a known
correctness risk in the money/points path before identity work builds on it. After that: the identity
integration (once ID-01 agrees the interface), then the staff event administration UI.

**Clean-up after the phone test:** gateway stopped; iPhone test app, website data, CA profile and Web Inspector
removed (tester report); CA key, certificates and QR pages in the Mac Trash
(`accqui-scanner-phone-test-20260917-144233`) for the owner to empty.

## 2. Repositories, worktrees, branches, PRs

- **Main clone, untouched:** `~/Documents/Codex/2026-09-12/github-plugin-github-openai-curated-remote/accqui-talentos`
  (`fix/rewards-web-dependency-vulnerabilities`, `ca7d6e2`, clean). Never modify it.
- **Work area:** `~/Documents/Codex/2026-09-16/accqui-events/`

| Worktree | Branch | HEAD | Notes |
| --- | --- | --- | --- |
| `talentos` | `dev/local/events-stripe-setup` | `547c5a6` | setup fixes |
| `talentos-tickets` | `claude/events-stripe-scenarios` (#48) | this commit | **main booking stack runs here**; this handoff |
| `talentos-scanner` | `claude/events-scanner-app` (#50) | `c230f60` | **scanner test stack runs here**; untracked local `playwright.scanner-local.config.ts` |
| `talentos-scanner-blocker` | `claude/events-scanner-offline-reload-blocker` (local only, not pushed) | `87eb179` | investigation; untracked `playwright.blocker-local.config.ts`; has a production `.next` build |
| `talentos-ci` | `claude/events-ci` (#47) | `208ef5f` | |
| `talentos-points` | `claude/events-points-reliability` (#54) | see git | points/payment reliability; test DB `events_points_test`; root and service `node_modules` installed |
| `talentos-points-service` | `claude/events-points-service-integration` (#61, base #54) | `da9eb34` | Events side of the Rewards service boundary. Demonstration database `events_points_demo` kept |
| `talentos-identity` | `claude/events-member-identity` (#65, base #61) | `cd732d3` | service-side customer identity |
| `talentos-journey` | `claude/events-customer-journey` (**#67**, base #65) | `0a3c558` | **this handoff**; merges current `main`; the website half. Demonstration database `events_journey_demo` kept |
| `mobile-service-auth` | accqui-mobile `claude/events-points-service-auth` (PR #10, base #7) | `1134d37` | Rewards migration 016 and the service-only routes; test DBs `rewards_service_test`, `rewards_service_demo` kept |
| `mobile-identity` | accqui-mobile `claude/events-member-resolution` (**PR #11**, base #10) | `cdce020` | member resolution (lookup only) and the development harness; demonstration DB `rewards_journey_demo` kept |
| `accqui-mobile` and `mobile` | `dev/local/events-points-setup` (accqui-mobile#7) | unchanged | Rewards dev harness only |

**Draft PR stack** in `nojendraola/accqui-talentos`; nothing merged or deployed. #39 → #41 → #42 → #43 → #44 → #45 → #46 → #47. Then:
- **#48** (`claude/events-stripe-scenarios`, base #47): Stripe evidence, the manual refund contact line and handoffs.
- **#49** (`claude/events-scanner-verification`, base #47): scanner core and operating rules.
- **#50** (`claude/events-scanner-app`, base #49): development offline scanner.
- **#54** (`claude/events-points-reliability`, base #48): no Rewards request inside a transaction for attach, clear and release; migration 012.
- **(new, base #54)** `claude/events-points-service-integration`: the Events side of the Rewards service boundary — service credential, generations, terminal attention cases.

In **accqui-mobile**: **#10** (`claude/events-points-service-auth`, base #7) — Rewards migration 016,
the generation fence and service-only hold routes. Merge order is #7, then #10, then the Events branch.

Only GitHub Actions runs on these stacked PRs. Netlify previews appear only for PRs into `main`.

**#50 was fast-forwarded on 17 Sep (user-authorised exception to "no merges", for this branch update only)**
from `65d6314` to `b528f01`, adding only:
- `48472da`: release-blocker regression tests;
- `b528f01`: `experimental.reactDebugChannel: false` in `next.config.ts` and a doc update.

Later normal commits on #50: `3718ce6` (Offline ready requires a complete saved page copy; no stale result),
`2e0fc3a`, `60d7571`, `cd1a493` (docs), `87eb179` (lost-storage counts read "unknown"), `c230f60` (docs). PR #50 description updated.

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

**PR #54 `870a1f7`:** run 35232906370 passed (details in §1). See §1 D for the latest #50 result. Earlier: #50 `b528f01` run 35212989118 (scanner 6/6); `2e0fc3a` run
35220321114 (scanner 7/7; one unrelated flaky public-page test). #48 passes at `87e166d`; later #48 commits are
docs only. Local: 7 scanner e2e pass on `87eb179`, and the strengthened storage-loss tests fail on `3718ce6`
with the counter reading "0"; scanner unit 53/53; service 304/304.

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
