# Events continuation handoff — 16 September 2026, ~21:40 BST

Written at a safe checkpoint: nothing uncommitted, no operation in flight. **Nothing was stopped,
cleaned up or discarded to produce this.** Secrets appear nowhere here.

## 1. Current task and exact next steps

The user authorised a bounded Stripe TEST-mode verification, cancellation of specific test
orders, the Events CI fix, pushes and draft PRs, and independent scanner work. Everything is done
except:

1. **3-D Secure completed in a browser (scenario 2b): done and verified (~22:00 BST).** Order `7c79ccf8`
   paid through a real Stripe challenge; settlement, one ticket and one email capture verified against
   Stripe and both databases. Details in `LOCAL_STRIPE_HANDOFF.md` §15 row 2b.
2. **CI: done (verified ~21:55 BST).** GitHub had moved `claude/events-ci` to `0adf1ba` but never
   processed that push, so #47 still showed `7763559` and no run started. An empty commit `208ef5f`
   re-triggered it (no force-push, no content change). Both jobs passed on #47 `208ef5f`
   (run 35147382576), #48 `a8546d9` (run 35146909218) and #49 `6896bed` (run 35146614322).
   #43–#46 fail only because they predate the CI fix (#47). That is expected; see §5.
3. **Refunds and cancellations: no feature; handled manually (scope correction, ~22:15 BST).**
   - Customer pages and the ticket email say only: "For refund or cancellation requests, please
     email ola@accqui.com." The address was given by the user.
   - `events-refunds-proposal.md` is DEFERRED; do not request its policies.
   - Checkout safety is unaffected.
4. **Scanner (17 September 2026): development increment built, draft PR #50** (`claude/events-scanner-app`,
   stacked on #49, worktree `talentos-scanner`). Staff screens, per-event grants, device registration,
   pack download, IndexedDB admission, camera/scanner-input/manual scanning, reconnect sync and
   controlled handover. Demonstrated in desktop Chrome (not a phone). Details:
   `docs/architecture/events-scanner-offline-app.md` on that branch.
   - Pending the user: sales cutoff, checkout window, earliest preparation, expiry; whether the worker
     may record provider-confirmed payments (currently no).
   - Before live use: the manual admission procedure for manually refunded tickets; cookie banner overlap
     on the scanner; physical-phone matrix; production staff identity.
   - Demo stack (outside the repo): `run/scanner-demo/start.sh` / `stop.sh`, DB `events_scanner_dev`,
     service :8110, worker, web :3100. Local-only Playwright config `talentos-scanner/playwright.scanner-local.config.ts` (untracked).

## 2. Repositories, worktrees, branches, PRs

Main clone, **untouched working tree**:
`~/Documents/Codex/2026-09-12/github-plugin-github-openai-curated-remote/accqui-talentos`
(branch `fix/rewards-web-dependency-vulnerabilities`, `ca7d6e2`). Its `.git` holds fetched refs and
worktree metadata only.

Work area: `~/Documents/Codex/2026-09-16/accqui-events/`

| Worktree | Branch | HEAD | Purpose |
| --- | --- | --- | --- |
| `talentos` | `dev/local/events-stripe-setup` (pushed as `claude/events-local-mac-setup`) | `547c5a6` | setup fixes |
| `talentos-tickets` (**live site runs here**; active) | `claude/events-stripe-scenarios` | this commit | evidence, proposal, this handoff |
| `talentos-scanner` | `claude/events-scanner-verification` | `6896bed` | scanner core |
| `talentos-ci` (temporary; kept) | `claude/events-ci` | `0adf1ba` | CI and quantity-race fix |
| `accqui-mobile` (clone) + `mobile` worktree | `dev/local/events-points-setup` = PR #7 `421e7f5` | unchanged | Rewards dev harness (no mobile edits) |

A pre-existing Codex worktree, `~/Documents/Codex/2026-09-14/…/events-ticketing-v1`, was untouched.

Draft PR stack in `nojendraola/accqui-talentos`; nothing merged or deployed:
- #39 `claude/events-ticketing-v1-stripe`
- #41 `claude/events-local-mac-setup`: Mac setup fixes
- #42 `claude/events-ticketing-v1-tickets`: development ticket issuance and My tickets
- #43 `claude/events-settlement-roles`: redeem outside the transaction (migration 008 `REDEEMED`), worker grants, restricted login roles
- #44 `claude/events-quantity-points`: migration 009 no per-person cap, authoritative points, Pay button, resume `client_secret`
- #45 `claude/events-stripe-evidence`: first real payment evidence, `charge.*` → `payment_intent`, Pay-button e2e (fake Stripe.js)
- #46 `claude/events-payment-cancellation`: decline keeps attempt open, strict-older staleness, staff cancel through Stripe, release guard, webhook family mapping
- #47 `claude/events-ci`: Events CI job, plus `0adf1ba` quantity double-press race fix
- #48 `claude/events-stripe-scenarios` → base #47: §15 evidence, deferred refunds proposal, manual refund contact line, identity-comment correction, this handoff
- #49 `claude/events-scanner-verification` → base #47: scanner foundation (credential verification, `ACQP1` pack format, admission decision) and the operating rules
- #50 `claude/events-scanner-app` → base #49: development offline scanner (service, staff screens, phone app, e2e, CI step)

Mobile: PR `nojendraola/accqui-mobile#7`, unchanged.

Deployment triggers: stacked-branch PRs get only GitHub Actions ("CI" workflow); Netlify deploy
previews appear only on PRs into `main`.

## 3. Running services (started from `run/start.sh`; stop only with `run/stop.sh`, which uses recorded pids)

| Service | Port | Pid at handoff | Notes |
| --- | --- | --- | --- |
| PostgreSQL 16.15 cluster | 55433 (loopback, no unix socket) | — | `~/.accqui-local/pgdata`; start needs `LC_ALL=en_US.UTF-8` (script sets it) |
| Rewards dev harness (`mobile/backend/dev/events-points-dev-server.ts`) | 8200 | 78909 | Member `82b1e6dc…`; its member token (in `events.env`) was issued ~13:50 and **expires ~01:50 on 17 Sep** |
| Events booking service | 8100 | 36007 | as `ticketing_api_local`; `payments: stripe`, `rewards: rewards-service`, `tickets: development (DEVELOPMENT, dev-3d26b6dd09744ffa)`, `ticketMail: development-capture` |
| Recovery worker | — | 42512 | as `ticketing_worker_local` |
| Website (`next dev`) | 3000 | 36774 | from `talentos-tickets` |
| `stripe listen` (supervised loop) | — | 40695 | forwards to `http://127.0.0.1:8100/v1/payments/webhook`; log `run/stripe.log` (mode 600; contains the signing secret — read only through redaction) |

**Restarting the Rewards harness is dangerous.** It creates a *new* member unless
`EVENTS_DEV_MEMBER_SUBJECT` is set, and it inserts another seed ledger entry on every boot
unless `EVENTS_DEV_SEED_POINTS=0`. It also issues a new token that must be copied into `events.env`.

Configuration (gitignored, mode 600; **values are never to be printed**):

| File | What it configures |
| --- | --- |
| `talentos-tickets/local/env/events.env` | service: DB URL (api role), Stripe secret key, webhook secret, dev staff token, Rewards URL and member token, ticket key path, mail capture dir |
| `talentos-tickets/local/env/worker.env` | worker DB URL (worker role) |
| `talentos-tickets/local/env/rewards.env` | Rewards harness |
| `talentos-tickets/.env.local` | website, including the publishable key |

The `talentos/` worktree has older copies of the same files.

Other locations:

| Location | Contents |
| --- | --- |
| `~/.accqui-local/keys/ticket-signing-development.pem` | development ticket signing key |
| `~/.accqui-local/mail/` | captured emails |
| `tools/stripe` | Stripe CLI 1.50.11, from Stripe's release archive, checksum verified |
| `run/` | helpers: `start.sh`, `stop.sh`, `stripe-api.mjs`, `verify-lib.mjs`, `stripe-same-account.mjs`, `stripe-webhook-secret.sh`, `scenario-evidence.json`, `cancellation-report.json`, `stripe-payload-shapes.json` |

Toolchain: Node 22.23.2 via nvm (default Node 24 unchanged); Homebrew PostgreSQL 16 alongside 14 (14 untouched).

Databases:
- `events_ticketing_dev` (migrations 001–009) and `accqui_rewards_dev` (Rewards 001–015 plus grants).
- `events_ticketing_test`: dirty test database; recreate if order-count-sensitive tests misbehave.
- Login roles `ticketing_api_local` and `ticketing_worker_local` (`local/bin/06-runtime-roles.sh`).
- The throwaway `events_ci_dev` and `events_ci_test` from the CI rehearsal were dropped.

## 4. Stripe status (verified, not assumed)

- **Account:** keys, CLI and listener all belong to "Accqui sandbox" `acct_…tg5Z` (GB, GBP), test mode. Checked by API; the publishable key was proven via a cancelled £1 test intent.
- **CLI authorisation works:** `stripe listen --print-secret` exits 0, and `stripe get /v1/account` returns Accqui sandbox (checked ~21:10). The CLI config holds account and display name only; keys are not in `config.toml` (this CLI version appears to use the macOS Keychain). The user reported Stripe's **Authorise button disabled** ("Modify permissions or accounts to authorise"). Re-authorisation was **not** needed and **not** done; nothing was revoked.
- **The 18:43 failure** was the listener's session: "Session expired, reconnecting…" then "expired OAuth token" 401, and the process exited. Earlier "not authenticated" reports in chat were a bug in my check (the CLI prints a hint line first), not a real login failure.
- **Listener now:** running under a restart loop, with 0 exits since restart. Its signing secret matched `STRIPE_WEBHOOK_SECRET` by hash at restart.

## 5. Tests and checks

- **Events service:** 260/260 (fresh CI-style DB and dev test DB, including 10 restricted-role tests). Negative controls confirmed: old `markPaid` → `55P03`; no 008 grants → permission denied; no-op release guard fails 3; old charge mapping fails 2.
- **Website:** unit 1,032/1,032 at #44 (later additions: scanner 21/21). `tsc` app + e2e clean; eslint clean on changed files; production build passes (placeholder public Supabase values).
- **Playwright:** events-journey 43/43 (sample, incl. the new race test); events-payment 9 (+1 skip by design) and events-tickets 4 (connected, simulator, CI mode); events-pay-button 4/4 (live stack, fake Stripe.js; local-only).
- **Scanner vectors:** browser 21/21, service 12/12.
- **Known non-Events failures:** none found. All 27 failures on #39's CI were events-journey without the preview flag.

Unresolved or noted issues, not fixed:
- `attachPaymentAttempt`, `clearPaymentAttempt` and `release` still call Rewards inside their DB transaction; only settlement was fixed.
- An outbox item that eventually succeeds keeps its last `last_error` text (cosmetic).
- Orders `989f1a6a` and `81a20ec2` are `PAID` with `points_hold_status = HELD` locally while Rewards shows them redeemed (pre-008). `989f1a6a` has fulfilment `PENDING` and no issuance item. Completed orders were deliberately not rewritten.
- Global Rewards wallet and activity pages on this stack still show design-preview figures (`main` replaced them); the signed-in header shows "—".
- One false `charge.succeeded` escalation from the £30 payment remains in the append-only log.
- Not authorised to cancel, so left open: `6ecf4bbe` (Stripe, £12) and five simulator orders from 14:11 (`6a75ed4c`, `6ae89781`, `177315d8`, `dd773e02`, `0fe429bd`).

## 6. Stripe evidence: REAL vs simulated

**REAL Stripe test mode:**
- £30 payment `f14707d1` by the user in the Payment Element.
- Cancellation of six unpaid test orders: `53b9a917` plus `12210f84`, `4b85739d`, `f86e6c9d`, `425cd03d`, `1688b395`, each `canceled`, 0 charges, released. The 400-point hold was released once.
- Scenarios 1, 2a, 3, 4 and 7a/7b, and the real payment parts of 5 and 6, as listed in `LOCAL_STRIPE_HANDOFF.md` §15.
- Payload shapes of refund and dispute events from two standalone intents linked to no order.

**FAULT-injected:** listener and worker stopped, worker SIGKILL (landed between items), worker's Rewards URL unreachable.

**Simulated only:** development payment provider tests, a mid-item crash inside issuance, concurrent issuers, provider `processing`/`requires_action`/unreachable during cancel, a success after cancel, and fake Stripe.js button tests.

**Not tested against Stripe:** refunds, disputes, and live mode (never).

**The £30 order must be preserved:** `f14707d1-f2ce-48ba-a1da-0043eb4f0bad`, `PAID`/`REDEEMED`/`ISSUED`, 3 tickets, intent `pi_3UGLSDJPm3x4tg5Z1psrH5my`.

Development member balance at handoff: confirmed 400, held 0, available 400. That is fully explained: seed 2,470 + top-up 2,930 − redemptions 1,200/800/1,200/400/400/800/200.

## 7. Refunds and cancellations

No feature, and none is to be built. Requests are handled manually by email (ola@accqui.com).
Stripe refund and dispute events are only escalated to the attention queue.
`docs/architecture/events-refunds-proposal.md` is DEFERRED; its questions are not requested.

## 8. Scanner

**Done (#49), libraries only:**
- **Credential verification core:** Web Crypto, trust domain first, key id derived from the key,
  vectors shared with the signer, real tickets verified; production rejects development keys.
- **`ACQP1` pack format:** signed, domain-separated, and bound to the scanner device, pack version
  and authority epoch. Node and browser verifiers share 17 vectors.
- **Offline admission decision (`decideAdmission`):** pure. An ADMIT is a proposed record only.

Details: `docs/architecture/events-scanner-verification-core.md`.

**Confirmed rules** (`docs/architecture/events-scanner-operating-policies.md`, DECISIONS):
- one active offline scanning device per event, with no one-entrance restriction;
- no remote-approval takeover: pause digital admission and escalate;
- handover = sync, resolve conflicts, disable locally, surrender, then prepare the replacement;
- server-recorded vs scanner-acknowledged changes kept distinct;
- a checkout deadline triggers reconciliation (never release), and unresolved payments cannot be
  excluded from a pack.

**Pending approval:** sales cutoff (recommended 2 h), checkout window (30 min), pack freshness
(no more than 24 h before start), pack expiry (event end + 2 h).

**Identity (verified on main):** the shared Supabase↔Rewards bridge is merged (accqui-mobile
#1/#6, accqui-talentos #36; off unless configured). Absent: the Events service's use of it, Events
staff roles, per-event scanner operators, device enrollment and authority epochs.

**Not built:** pack preparation endpoint, deadline reconciliation trigger, handover/sync/
acknowledgement, IndexedDB/PWA durability, camera on physical devices, production keys.

## 9. Decisions to preserve (see docs/DECISIONS.md)

- Events is website-only; mobile client code untouched.
- GCP is the target; the Rewards Cloud SQL ledger owns points.
- No per-person ticket cap; inventory availability applies.
- Available points come from Rewards; price floors and 200 points = £1 unchanged.
- No refund or cancellation feature; requests handled manually via ola@accqui.com, with no eligibility or timeline promised. Checkout safety is preserved.
- One active offline scanning device per event (no one-entrance restriction); no remote-approval takeover; handover only after sync, conflict resolution, local disable and surrender.
- No merges, deployments, paid provisioning, production migrations or live payments without explicit authorisation.
- Preserve the successful £30 test order and its tickets.
