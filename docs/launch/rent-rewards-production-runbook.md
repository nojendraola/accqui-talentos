# Rent Rewards web V1 — production candidate runbook

Status: **candidate only. Nothing in this document has been run in production.**
Every step marked **P-gate** needs Ola's explicit, separate approval for that
step. Approval of one gate never implies the next.

Production project: `accqui-rewards-production` (`europe-west2`).
Target origin: `https://rewards.accqui.com` (DNS not yet created).

## Preconditions (all must hold before P1)

1. Staging acceptance passed: `claude-runs/stage-run.log` ends with
   `STAGING API ACCEPTED` and `RESIDUE: none`.
2. The nine V1 PRs are reviewed and merged to `main` in both repositories; the
   production image is built from `main`, never from a feature branch.
3. Staging browser acceptance (renter, business, admin) passed on the staging
   origin with synthetic identities, and the synthetic identities were removed.
4. `governance/v1-commercial-policy.json` moves from `1.0.0-proposed` to an
   approved version, and its SHA-256 is recorded as
   `ACCQUI_APPROVED_POLICY_SHA256`. The API refuses to start without a match.
5. Web admin operators have `accqui_staff` rows (Cloud SQL) and super-admin
   Supabase records; both are required by the admin bridge.

## Default-off production state

| Control | Where | Launch value |
| --- | --- | --- |
| `REWARDS_FINANCIAL_WRITES_ENABLED` | web | `false` |
| `REWARDS_RENT_EVIDENCE_ENABLED` | web | `false` until P4 |
| `REWARDS_RENT_EVIDENCE_UPLOADS_PAUSED` | web | absent (default off; exact `true` pauses new uploads, history stays visible; no effect unless `REWARDS_RENT_EVIDENCE_ENABLED=true`) |
| `REWARDS_REDEMPTIONS_ENABLED` | web + API | `false` until P5 |
| `REWARDS_PARTNER_PROVISIONING_ENABLED` | web + API | `false` until P6 |
| `REWARDS_PARTNER_INVITATIONS_ENABLED` | web + API | `false` |
| `REWARDS_DEAL_ASSISTANT_ENABLED` | web | `false` until isolated Vertex acceptance |
| `REWARDS_ACCOUNT_DELETION_ENABLED` + `account-deletion` capability | web + API | `false` until P7 |
| `REWARDS_VISIT_CHECKIN_ENABLED` | web | `false` (out of V1) |
| `FEATURE_OPEN_BANKING`, `FEATURE_AUTOMATED_RENT_DETECTION` | API | `false` (out of V1) |
| `rent-v1` campaign fund | Cloud SQL | absent or `paused` until P4 |

Rent awards fail closed without an active `rent-v1` fund: the submission is
recorded as `not_eligible / reward_pool_unavailable` and no points are issued.
The fund budget is the points pool cap (1,000 points ≈ £5 reference value).

## Gates

### P1 — build production candidate images (no runtime change)

- Web: `gcloud builds submit --project accqui-rewards-production --region europe-west2 --config infra/gcp/cloudbuild-rewards-web-production.yaml .`
  The build asserts every authority above is `false`.
- API: the existing `infra/gcp/cloudbuild.yaml` with `_APPLY=0` (build, smoke,
  runtime contract, push; deploy skipped).
- Prerequisites to create first (also part of P1): build identity
  `accqui-rw-build-production`, and per-secret grants for
  `accqui-web-rewards-production-{identity-api-key,server-actions-key}`.
  No project-wide Secret Manager role; no service-account keys.
- Record both image digests. Rollback: none needed (nothing serves them).

### P2 — production migrations 018 and 019

- Both are additive: `018` makes `recipient_name` nullable and adds
  `evidence_deleted_at` plus a cleanup kind; `019` adds `partner_analytics_daily`.
  The running API revision keeps working.
- Run `infra/gcp/migrate.sh` with `APPLY=1`, the API image **digest** from P1,
  and pinned numeric secret versions.
- Verify: migration table shows `018` and `019`; `verify-grants` passes.
- Rollback: not required for compatibility. Do not hand-drop columns.

### P3 — deploy the web service privately (no DNS, no public invoker)

- Cloud Run service `accqui-web-rewards-production`, runtime identity
  `accqui-web-rewards-prod@…`, IAM auth required, all flags per the table.
- Deploy the API image from P1 with `infra/gcp/deploy.sh` (`APPLY=1`) and the
  same default-off values; bind `accquiEvidenceEraser` on the evidence bucket.
- Scheduler: `infra/gcp/scheduler/apply-scheduler.sh` adds the daily evidence
  retention job (`17 3 * * *`, 365 days).
- Verify through an authenticated operator proxy: `/api/health` 200 with the
  build ID, `/app` redirects to Rewards sign-in, Careers routes 404, no
  `allUsers` in the service policy.
- Rollback: `gcloud run services update-traffic … --to-revisions=<previous>=100`.

### P4 — enable rent awards

- Create or activate the `rent-v1` fund with a budget Ola sets explicitly.
- Set `REWARDS_RENT_EVIDENCE_ENABLED=true` (web) and keep
  `FEATURE_MANUAL_RENT_EVIDENCE=true` / capability `rent` (API).
- Watch: fund utilisation, `reward_pool_unavailable` count, manual review queue.
- Rollback: pause the fund (awards stop, uploads still recorded), then set the
  web flag back to `false`.
- Reversible upload pause (keeps rent history visible, deletes nothing): set
  `REWARDS_RENT_EVIDENCE_UPLOADS_PAUSED=true` on a new web revision; remove the
  `rent` capability on the API for the matching server-side stop (uploads then
  get `503 web_write_unavailable`, shown with the same paused copy). Reopen by
  unsetting the flag and restoring the capability. Each is a separate approved
  config change.

### P5 — enable redemptions

- Needs at least one business with a funded, published offer
  (`funding_attestation_id` present; the database refuses otherwise).
- Set `REWARDS_REDEMPTIONS_ENABLED=true` on web and API.
- Rollback: flag off. Open reservations expire after 24 h and return points.

### P6 — enable manual business provisioning

- Set provisioning flags `true`; business accounts are still created only by
  Accqui admins, never self-serve.
- Rollback: flags off. Existing businesses keep their data.

The optional Deal Assistant is a separate switch from provisioning. It uses
Application Default Credentials to call the pinned `gemini-3.5-flash` model in
`europe-west2`; no API key is stored. The web runtime identity needs only the
narrow Vertex prediction permission. Before enabling it, prove in staging that
an unassigned business is refused, hourly rate limiting occurs before model
spend, unknown commercial terms remain blank, points cost remains blank, and
the result can only be saved as a draft. Do not send customer information,
payment details or confidential data in the agreement text.

### P7 — enable web account deletion

- Add `account-deletion` to `REWARDS_ALLOWED_WRITE_CAPABILITIES` (API) and set
  `REWARDS_ACCOUNT_DELETION_ENABLED=true` (web). The API deletes the tenant-bound Identity Platform
  identity as part of the closure; the web clears only its own Rewards sign-in cookies, and only
  after the API confirms a closure: `204`, or `503 account_deletion_cleanup_pending` (closed, with
  an external cleanup step still pending). The result page shows each closure as a confirmation,
  never as an error to retry: `204` as "closed and your sign-in has been removed"; the `503` as
  closed with steps still finishing; and a closure after which the web could not clear its own
  session cookies as closed, with instructions to clear this site's cookies (nothing retries that).
- Rollback: remove the capability. Deletions already done cannot be undone.

### P8 — DNS: `rewards.accqui.com`

- Add a Firebase Hosting / load-balancer front door for the private service,
  then the `rewards` record only. Do not touch apex, `www` or any mail records.
- Add `https://rewards.accqui.com/auth/callback` to the Rewards Identity
  Platform OAuth redirect configuration.
- Verify: TLS, `/api/health`, sign-in, sign-out, Careers cookies not sent.
- Rollback: delete the `rewards` record.

## Monitoring before P4

- Alert policy from `infra/gcp/monitoring-web-alert.json` cloned for the
  Rewards service (5xx rate, latency).
- API: 5xx rate, migration job failures, retention job failures,
  `member_deletion_cleanup` rows older than 24 h.
- Daily ledger reconciliation: sum of ledger events equals balances and fund
  reservations (admin reconciliation view).

## Known gaps accepted for the beta

- Non-Latin recipient names are refused with a clear message (API v2 moves rent
  metadata into the request body).
- The `main` surface still serves Rewards routes until P8; after DNS is live set
  `ACCQUI_MAIN_REWARDS_ROUTES=redirect` on `accqui-web-production` (its own
  approval: it changes the live main site). Rollback: unset it.
- Google sign-in uses the tenant-bound Identity Platform provider and the
  dedicated Rewards production OAuth client.
