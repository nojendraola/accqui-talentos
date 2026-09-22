# Rent Rewards web V1: handoff state (22 September 2026)

Current state for whoever continues this workstream. Update this file rather than relying on a chat transcript.

You are taking over as CTO, principal engineer, product owner and launch lead for **Accqui Rent Rewards web V1**. Continue from the exact state below. Do not redo completed work. Do not rewrite this plan; act on it.

## 1. Product scope (unchanged)
Web-first beta.
- **Renter:** register/login, upload rent evidence, automated verification, points award, live balance/ledger, partner discovery, offer quote → reserve → one-use expiring voucher, redemption history, saved and recently viewed places.
- **Business:** manually created by Accqui, one unified business role, profile/location/hours/offer editing, funding data, voucher validation with replay rejection, analytics, logout.
- **Minimal Rewards admin:** create/assign/suspend/publish/hide businesses, rent exceptions, pool utilisation, reconciliation, audit, governed reversal.
- **Careers and Rewards are fully isolated.**
- **Out of scope:** mobile apps, wallets, open banking, gift cards, events (owned by a separate workstream), property AI, move-in, Restart London.
- **Economics:** 1,000 points ≈ £5 reference; ledger-only; a capped pool (the `rent-v1` campaign fund). Awards fail closed when no fund is active.
- **Decisions already made by Ola:** keep rent documents **12 months**. Staging runs through a **script Ola double-clicks**.

## 2. Non-negotiable constraints (verbatim from the original brief)
"no secrets in chat, commits or logs; no service-role key in browser code; no direct browser-to-Cloud-SQL access; no public evidence bucket; no permanent evidence URL; no PII in structured logs; no user-editable metadata for authorisation; no partner authority from path parameters alone; no direct balance mutation; no double writers; no broad IAM roles; no downloadable service-account keys; no banking or automated rent authority; no production change without explicit approval; no Careers/Rewards session sharing; no voucher plaintext stored after issuance; no replayable voucher; no unbounded points pool"

"Do not expose Supabase service-role credentials, database passwords, user tokens, invitation credentials, password hashes or PII."

Pause for **explicit, separate approval** before:
- applying production migrations that change live authority;
- enabling production rent awards, redemptions or business provisioning;
- switching authentication authority;
- activating real-money or financial operations;
- changing DNS to a new production service;
- deleting or disabling existing production systems.

A general "yes" or "go on" is NOT approval for any production step. AI must never decide financial outcomes. Do not invent commercial agreements or partner permissions.

## 3. Repositories and local paths (Ola's Mac)
- Web (Next.js 16, app router, `proxy.ts`): `github.com/nojendraola/accqui-talentos`. Local: `/Users/ola/Documents/Codex/2026-09-04/you/outputs/accqui-talentos`.
- API (Express on Cloud Run + Cloud SQL Postgres; the repo also holds the Expo app): `github.com/nojendraola/accqui-mobile`. Local: `/Users/ola/Documents/Codex/2026-09-04/you/outputs/accqui-mobile`.
- Run folder: `/Users/ola/Documents/Codex/2026-09-04/you/outputs/claude-runs/`. It contains the two branch bundles, the PR bodies, `push-rewards-branches.command`, `stage-rewards-api.command`, and `old/` (the first run log).
- Both repos sit inside iCloud Drive (`Documents`), and evicted files cause git "Resource deadlock avoided" errors. Moving the repos out of iCloud is recommended.
- Read `AGENTS.md`, `docs/TEAM_HANDOFF.md`, `docs/DECISIONS.md`, `docs/WORKSTREAMS.md`, `docs/architecture/rewards-web-v1.md` (web), and `infra/gcp/STAGING_DEPLOY.md` (API) before changing anything.

## 4. Branches and PRs (all pushed; PRs open)
Web: a stacked chain, each PR based on the previous one. As of the last session, `origin/main` in the web repo is `97b17f3` (PR #87, the Events line merged).

| PR | Branch | Content |
|---|---|---|
| #97 | codex/rewards-rent-journey-v1 | rent upload route handler (fixes the 1 MB server-action limit), CSRF, validation, progress, retry with the same idempotency key |
| #98 | codex/rewards-redemption-journey-v1 | offer detail with exact cost, confirm step, voucher page with countdown and rotating code, Wallet buttons removed |
| #99 | codex/rewards-account-deletion-v1 | web account deletion (default off, `REWARDS_ACCOUNT_DELETION_ENABLED`) |
| #100 | codex/rewards-web-admin-operations-v1 | admin publish/hide/suspend, audit trail, honest portal failure states |
| #101 | codex/rewards-business-analytics-v1 | business analytics, funding status, duplicate-safe edits, recently viewed places |
| #102 | codex/rewards-launch-polish-v1 | public `/rent-rewards` landing page, copy fixes |
| #103 | codex/rewards-staging-acceptance-v1 (tip `6d808f5`) | staging API acceptance script, production-candidate build `infra/gcp/cloudbuild-rewards-web-production.yaml` (every authority asserted off), `docs/launch/rent-rewards-production-runbook.md`, `ACCQUI_MAIN_REWARDS_ROUTES=redirect` main-site hand-off switch (default off) |

API: `origin/main` in the API repo is `59daa21` (PR #19, the Events points line merged).

| PR | Branch | Content |
|---|---|---|
| #24 | codex/rewards-web-account-deletion-v1 (`9678e28`) | migration 018 (evidence erasure), Supabase-identity account deletion behind the `account-deletion` capability |
| #25 | codex/rewards-web-admin-bridge-v1 (`3aead7e`) | governed web admin ops bridge (Supabase super-admin plus `accqui_staff` re-check) |
| #26 | codex/rewards-retention-analytics-v1 (`3e795cf`, based on #24) | migration 019 `partner_analytics_daily`, 12-month evidence retention job, business analytics endpoint |

- **Staging source branch (no PR):** `claude/rewards-v1-staging-combined` (`9a6ec08`) = current API main + #24, #25 and #26. It is named `claude/**` so the CI, Staging gate and Container smoke workflows run on it.
- **Status after the last session:** all branches have the new `main` merged in, but the latest merges are **not pushed yet**. `push-rewards-branches.command` pushes them from the bundles.
- Merge conflicts resolved during that merge:
  - `playwright.config.ts`: the Events production-server option was kept, and `PLAYWRIGHT_EXCLUDE_EVENTS` is now respected inside the chromium project. The Rewards preview server and projects start only locally or in the general CI job.
  - Auth fallbacks now use main's `DEFAULT_NEXT`.
  - The Events journey navigation is kept on Discover and Partner pages.

## 5. Verified test results (last session)
- API: `tsc` clean; 273 unit tests; all 15 database integration suites, including the Events ones (each on a fresh migrated database); 140 grant checks; 37 static checks; 62 staging-gate contract checks.
- Web: `tsc` for the app and e2e clean; 0 lint errors (the warnings pre-exist on main); banned-lexicon clean; 1,575 unit tests; 94 GCP contract tests; production build passes.
- Playwright, run the way CI does (`CI=true PLAYWRIGHT_EXCLUDE_EVENTS=true`): 135 passed, 1 skipped, including the Rewards preview journeys on desktop and Pixel 7.

## 6. Staging facts (read-only preflight, 22 Sep 2026, 20:57Z)
- Project `accqui-rewards-staging` (number 872601241637), region `europe-west2`.
- API service `accqui-rewards-api-staging`:
  - live revision `00066-2tq`;
  - image `launch-lite-backend@sha256:79dda197da4595dd2334d0207c0db599a242c852f2f945d5967a176b4b924a16`;
  - URL `https://accqui-rewards-api-staging-iri6v57qwq-nw.a.run.app`.
- API flags:
  - `SUPABASE_ALLOWED_WRITE_CAPABILITIES=catalogue-personalization,rent,partner-operations,events` (the shared set that must be kept);
  - partner reads true; invitations and provisioning false;
  - `FEATURE_OPEN_BANKING=false`, `FEATURE_AUTOMATED_RENT_DETECTION=false`, `FEATURE_MANUAL_RENT_EVIDENCE=true`;
  - evidence bucket `accqui-rent-evidence-staging-872601241637`.
- Web service `accqui-web-rewards-staging`:
  - private (IAM auth required);
  - site URL `https://rewards-staging.accqui.com`;
  - `REWARDS_RENT_EVIDENCE_ENABLED=true`; redemptions, financial writes, invitations, provisioning and visit check-in all false.
- Jobs and scheduler:
  - migration job `accqui-rewards-migrate-staging`;
  - schedulers: voucher expiry and member-deletion cleanup;
  - no evidence-retention scheduler job yet.
- Cloud SQL `accqui-rewards-staging` (PG16) has 0 authorised networks.
- Supabase Rewards staging project: `jikothqjmoefpmqukeup`.
- **Shared staging rule** (`infra/gcp/STAGING_DEPLOY.md`), which applies to every agent, including Codex:
  - one source line containing current main;
  - deploy only a pushed SHA with CI, Staging gate and Container smoke green;
  - build with `infra/gcp/cloudbuild.yaml --substitutions=_APPLY=0`;
  - run the migration job against that digest;
  - `gcloud run services update --image …` only, never removing or weakening the `/health/deployment-contract` startup probe;
  - then `node scripts/rewards-deployment-smoke.mjs <url> catalogue-personalization,rent,partner-operations,events`;
  - check `gcloud run revisions list` first, and tell the Events workstream before deploying;
  - **never** deploy a locally built image with `gcloud run services update`.

## 7. Scripts Ola double-clicks (in `claude-runs`)
1. **`push-rewards-branches.command`**
   - Imports the bundles.
   - Pushes the 7 web and 3 API branches plus `claude/rewards-v1-staging-combined`.
   - Opens any missing PRs (existing ones are skipped).
   - Reruns the read-only preflight.
   - Log: `rewards-run.log`.
2. **`stage-rewards-api.command`** (v2, follows `STAGING_DEPLOY.md`)
   1. Checks the state and stops if the live digest is not the expected `79dda197…`, the capabilities differ, or the probe is missing.
   2. Waits up to 30 minutes for all three workflows to pass on the combined SHA.
   3. Runs the pipeline build with `_APPLY=0` and asserts "Deploy skipped".
   4. Points the migration job at the new digest and runs it (018/019 plus grants plus verify-grants).
   5. Binds the custom role `accquiEvidenceEraser` (`storage.objects.delete` only) on the evidence bucket.
   6. Runs `services update` with a no-traffic revision tagged `rv1`. The probe is kept; that revision's capabilities are the shared set plus `account-deletion`.
   7. Runs the deployment smoke and `scripts/staging/rewards-api-acceptance.mjs` (web repo) with one synthetic renter. It checks auth refusal, zero start balance, rent upload, same-key replay, the 409 on a changed payload, the duplicate refusal, ledger reconciliation, and that the renter is refused on admin and business routes. It then deletes the account and verifies the evidence objects are erased. The synthetic identity is always deleted.
   8. On pass: promotes the new image with the shared capabilities. On fail: restores the old image and revision.
   9. Verifies the capabilities, probe, tags and smoke check, and prints a deployment record line.

   Log: `stage-run.log`. Report: `rewards-api-acceptance.json`.

## 8. What to do next, in order
1. Ask Ola to run `push-rewards-branches.command`, then `stage-rewards-api.command`. Read `rewards-run.log`, `stage-run.log` and `rewards-api-acceptance.json`. If CI fails on a pushed branch, fix it on that branch and merge upward through the stack. If staging acceptance fails, diagnose from the logs; the script has already rolled back.
2. Tell the Events workstream before the staging deploy, and record the deployment line in `docs/TEAM_HANDOFF.md` / `docs/cto/STAGING_DEPLOYMENT_RECORD.md`.
3. Have the PRs reviewed and merged in stack order: API #24 → #26, #25; web #97 → #103. Until the API PRs merge, staging runs a non-main branch, and anyone deploying plain main to staging will remove the Rewards changes.
4. Staging web browser acceptance:
   - Blocker: the web service is private, and the staging-origin/Supabase callback gate in `docs/architecture/careers-rewards-staging-status-2026-09-22.md` is still open.
   - Rebuild with the staging origin or configure `rewards-staging.accqui.com`, and add only the matching Supabase redirect.
   - Then run the renter, business and admin journeys with synthetic identities, and clean up afterwards.
5. Add `accqui_staff` rows plus Supabase super-admin records for the web admin operators. This needs Ola's user id.
6. Add the evidence-retention scheduler job on staging (`infra/gcp/scheduler/apply-scheduler.sh`, `17 3 * * *`).
7. Production: follow `docs/launch/rent-rewards-production-runbook.md` gates P1–P8, each only after Ola's explicit approval. Preconditions:
   - `governance/v1-commercial-policy.json` is still `1.0.0-proposed` and must be approved, with its SHA-256 recorded;
   - Ola must set the `rent-v1` fund budget (the pool cap);
   - a production build identity `accqui-rw-build-production` and per-secret grants are needed.
8. Known gaps accepted for the beta:
   - non-Latin recipient names are refused (API v2 moves rent metadata into the body);
   - the main site still serves Rewards routes until `rewards.accqui.com` is live, then `ACCQUI_MAIN_REWARDS_ROUTES=redirect` (a separate approval);
   - no Google sign-in until its OAuth client is approved.

## 9. Working notes
- `next dev` rewrites `AGENTS.md` and `tsconfig.json`; revert them before committing. Delete the stale `.next/dev` after killing a dev server, or `tsc` reports false errors.
- Web build needs placeholder env values: `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_SUPABASE_URL=https://example.com`, a placeholder publishable key and a placeholder service-role key, as in `.github/workflows/playwright.yml`.
- Run the API integration suites each on a fresh database: migrate, then `apply-grants`, then `node --test backend/src/__tests__/<suite>.integration.test.ts`.
- Commits: one branch and one PR per workstream; never push to `main` directly.
