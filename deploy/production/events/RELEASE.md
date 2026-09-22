# Events production release: exact steps per approval bundle

**Nothing here has been run.** Each bundle needs its own explicit approval from the owner. The project is
`accqui-rewards-production` and the region is `europe-west2`. The pattern copies staging (`accqui-events-api-stg`,
the `accqui-events-worker-stg` job and Scheduler `accqui-events-worker-drain-stg`), which is the path proven on
the real phone.

In these commands, `<SHA>` is the merged `main` commit, `<DIGEST>` is the pushed image digest and `PROJ=accqui-rewards-production`.

Every `update` command below uses `--update-env-vars` / `--update-secrets`, **never** `--env-vars-file` or
`--set-secrets`, on an existing service. Those two replace every setting the service already has.

## Gate (deferred, owner)
- CI green on the merged heads (GitHub billing).
- Netlify production-branch publishing checked and decided (`accqui.netlify.app` uses production Supabase).

## Bundle P1: Events infrastructure, dark (chargeable; sells nothing)

Everything below is inert while there is no Stripe key and no website route to it.

1. **Service accounts.** Create `accqui-events-api-prd` and `accqui-events-worker-prd`. Grant each
   `roles/cloudsql.client` on the project. Grant `roles/secretmanager.secretAccessor` **on each secret it
   mounts only** (`secrets.txt`).
2. **Secrets.** Create the five P1 secrets in `secrets.txt`, generating the values in Cloud Shell so they
   never pass through a laptop or a log. The signing key:
   `openssl ecparam -name prime256v1 -genkey -noout | openssl pkcs8 -topk8 -nocrypt`, piped into
   `gcloud secrets create events-ticket-signing-key-prd --data-file=-`.
3. **Database.**
   - `gcloud sql databases create events_prod --instance accqui-rewards-production --project $PROJ`
   - Create the users `events_owner`, `events_api` and `events_worker`, with passwords from their secrets.
4. **Image.**
   ```bash
   gcloud builds submit services/events-ticketing --project $PROJ --region europe-west2 \
     --tag europe-west2-docker.pkg.dev/$PROJ/accqui-rewards/events-ticketing:<SHA>
   ```
5. **Migrations 001–016.** Run a one-off job with the same image and `node src/migrate.js`, as `events_owner`.
   Then, as the owner:
   - `grant ticketing_api to events_api`
   - `grant ticketing_worker to events_worker`

   These are the same as `local/bin/06-runtime-roles.sh`.
6. **API.**
   ```bash
   gcloud run deploy accqui-events-api-prd --project $PROJ --region europe-west2 \
     --image europe-west2-docker.pkg.dev/$PROJ/accqui-rewards/events-ticketing@<DIGEST> \
     --service-account accqui-events-api-prd@$PROJ.iam.gserviceaccount.com \
     --add-cloudsql-instances $PROJ:europe-west2:accqui-rewards-production \
     --no-invoker-iam-check --max-instances 2 \
     --env-vars-file deploy/production/events/api.dark.env.yaml \
     --set-secrets PGPASSWORD=events-api-db-password-prd:1,EVENTS_TICKET_SIGNING_KEY=events-ticket-signing-key-prd:1,EVENTS_MAIL_INTERNAL_TOKEN=events-mail-internal-token-prd:1,EVENTS_CONTACT_ASSERTION_TOKEN=events-contact-assertion-token-prd:1
   ```
   `--no-invoker-iam-check` is staging's model: every route authenticates itself, and Stripe must reach the webhook.
7. **Worker job.** `gcloud run jobs deploy accqui-events-worker-prd` with the same image, plus:
   - `--command node --args src/worker.js`
   - `--env-vars-file deploy/production/events/worker.dark.env.yaml`
   - the worker's secrets: `PGPASSWORD=events-worker-db-password-prd:1`, the signing key and the mail token
   - `--tasks 1 --max-retries 1 --task-timeout 240s` and the Cloud SQL instance

   Then grant `roles/run.invoker` on this job to `accqui-rw-schedule-production`, and create
   Scheduler `accqui-events-worker-drain-prd`:
   - schedule `*/5 * * * *`, time zone Etc/UTC
   - POST to `https://run.googleapis.com/v2/projects/$PROJ/locations/europe-west2/jobs/accqui-events-worker-prd:run`
   - OAuth as `accqui-rw-schedule-production`, deadline 180s

   All of this is exactly as staging.
8. **Preflight.** Deploy job `accqui-events-preflight-prd` with the same image, env and secrets as the API,
   `--command node --args src/preflight.js`, and execute it.
   - **Expected at P1: exit 2**, "runnable, not sale-ready".
   - The only failures must be the four checks named in `test/production-release-config.test.js`.
9. **Monitoring.**
   - Uptime check on `https://accqui-events-api-prd-…/health/ready`, copying `Accqui Production API Readiness`.
   - Policies from `monitoring-readiness-alert.json` (put the new check id in place of `UPTIME_CHECK_ID`) and
     `monitoring-attention-alert.json`.
   - Both attached to the owner's notification channel.
   - `gcloud monitoring policies create` needs the gcloud alpha/beta component, which is not installed here.
10. **First administrator.** Run `scripts/grant-administration.mjs` for the owner's Accqui member, once.

## Bundle P2: production Rewards with the Events line (accqui-mobile #19, after merge)

1. Build with `infra/gcp/cloudbuild.yaml` and `_APPLY=0`. Run the migration job against that digest; it
   re-applies the grants, including the Events points tables.
2. **Before any `_APPLY=1`:** render with `APPLY=0` and diff against
   `gcloud run services describe accqui-rewards-api-production --format=export`.
   **Read-only comparison already done (22 Sep).** The live service and the template agree on scaling
   (min 1, max 20), service account, Cloud SQL, VPC egress and every secret reference. The deploy changes
   exactly this:
   - **Startup probe:** `/health/ready` becomes `/health/deployment-contract?require=<capabilities>`.
   - **New settings:**
     - `EVENTS_POINTS_SERVICE_ENABLED` and the two Events accounts (the Events line);
     - `FEATURE_MANUAL_RENT_EVIDENCE`, `RENT_EVIDENCE_BUCKET` and `RENT_DOCUMENT_AI_PROCESSOR`, rendered
       off and empty by default.
   - **Identity, the big one:** `SUPABASE_AUTH_PROJECT_URL` and `SUPABASE_AUTH_PUBLISHABLE_KEY` are **empty on
     all three revisions of the current production service** (00001–00003, 16 Sep). Today it cannot
     identify an accqui.com sign-in; earlier history is unknown.
     - They must be set, through `_SUPABASE_AUTH_PROJECT_URL` / `_SUPABASE_AUTH_PUBLISHABLE_KEY`, to the
       production Supabase project that accqui.com uses (`https://kslhjgbvivxtgbeikpsr.supabase.co` and its
       publishable key).
     - This also switches on Rewards identity for the existing `/app` pages on accqui.com.
   - **Capabilities:** re-read `SUPABASE_ALLOWED_WRITE_CAPABILITIES` from the live service **at execution
     time**. Keep every capability it already lists, and add `events`. It was empty on 22 Sep, which would
     give `events` alone. Never replace the list wholesale, and never add `rent` or `partner-operations` as
     a side effect.
3. Deploy with:
   - `_EVENTS_POINTS_SERVICE_ENABLED=true`
   - `_EVENTS_POINTS_API_SERVICE_ACCOUNT=accqui-events-api-prd@…`
   - `_EVENTS_POINTS_WORKER_SERVICE_ACCOUNT=accqui-events-worker-prd@…`
   - the capability list from step 2 (the fresh read, plus `events`).

   Both accounts are added to the API's allow-list automatically.
4. Run `node scripts/rewards-deployment-smoke.mjs <prod-url> <capabilities>`. It must pass.

## Bundle P3: production web, Events still dark

1. Build with `infra/gcp/cloudbuild-web.yaml` and `_STRIPE_PUBLISHABLE_KEY=pk_live_…`. A publishable key is
   not a secret, but it only appears in this build.
2. Update `accqui-web-production`:
   - `--image …@<DIGEST>`
   - `--update-env-vars` with the four entries in `web.events.env.yaml`
   - `--update-secrets EVENTS_MAIL_INTERNAL_TOKEN=events-mail-internal-token-prd:1,EVENTS_CONTACT_ASSERTION_TOKEN=events-contact-assertion-token-prd:1`
   - `EVENTS_SURFACE_ENABLED` stays unset.
3. Check that `/api/health` reports the new deployment, and that `/app/events` still returns 404.

## Bundle L: activate live payments (the event stays a draft)

1. In the **live** Stripe dashboard, add a webhook endpoint `https://accqui-events-api-prd-…/v1/payments/webhook` for:
   - `payment_intent.succeeded`, `.processing`, `.payment_failed`, `.canceled`
   - `charge.refunded`, `refund.*`, `charge.dispute.*`
2. Create `events-stripe-secret-key-prd` (live) and `events-stripe-webhook-secret-prd` (from that endpoint).
3. Update the API and the worker:
   - `--update-env-vars` from `live.env.yaml`, which already holds the owner's recorded decisions
   - `--update-secrets STRIPE_SECRET_KEY=events-stripe-secret-key-prd:1`, plus `STRIPE_WEBHOOK_SECRET=…` on the API
4. Re-run the preflight. It must now **exit 0**, sale-ready.
5. Create the owner's event in staff administration from `launch-event.draft.json`, once the owner's form
   is filled in. Leave it as a **draft**: unpublished until the owner approves its details.

## Bundle C: unannounced soft launch (NOT owner-only)

There is no per-buyer allow-list. Once the surface is on and the event is published, **anyone** who finds it
can buy. "Canary" here means unannounced, not restricted.

1. `gcloud run services update accqui-web-production --update-env-vars EVENTS_SURFACE_ENABLED=true`. Publish the event
   only on the owner's approval of its details. The owner has accepted that anyone who finds a published event can buy.
2. Canary checks (launch checklist §9). No live decline test: declines are covered in Stripe test mode. The
   owner's real purchase (C3) and any refund each need their own explicit authorisation. If anything is wrong,
   rollback step 1 straight away.

## Bundle O: open sales publicly

Announce. Nothing to deploy.

## Rollback (stop selling without stranding money)

Turning the website flag off alone is **not** a rollback. The server must stop new bookings, while webhooks
and the worker finish the payable work already in flight.

1. **Stop new bookings, server-side.** Close sales on the event in staff administration. That is the
   `SALES_CLOSED` transition: the event leaves the published view, and the service refuses every new
   reservation (`event_not_on_sale`), whatever calls it.
   - Orders already reserved may still start paying within the configured checkout window.
   - After that window, new payment attempts are refused and open payments are reconciled with Stripe.
2. **Keep the Events API, the worker and the live Stripe settings running.** Stripe webhooks, settlement,
   ticket issuance, delivery and reconciliation drain what is in flight. Removing the live key or
   `EVENTS_ALLOW_LIVE_STRIPE_KEY` here would stop the service starting with a live key, and would strand
   paid orders.
3. Wait until the staff "attention" list and the overdue-orders list are empty, or handled by a person.
4. Only then hide the pages by unsetting `EVENTS_SURFACE_ENABLED` on the web. Stop the scheduler only after
   the outbox is empty.
5. Nothing is deleted. Orders, tickets, payments and admissions stay as records.

## Production commercial policy: PINNED, and why a plain `main` build is wrong

**Production runs the policy artefact `e86c27ff1e621f6b8bb50d88c4710e856d10a47b1cea693e7f23ff3373427444`,
which is the approved policy plus one line, `"manualRentEvidence": false`.** It is the file as committed in
accqui-mobile `336f815`, before that flag was flipped to `true` for staging in `edfab90`.

- `ACCQUI_APPROVED_POLICY_SHA256` on `accqui-rewards-api-production` is that digest. The startup check
  refuses any image whose policy file does not hash to it, so a wrong build cannot take traffic — it fails
  closed, which is how this was caught on 22 Sep.
- The owner approved the **disabled** position (22 Sep) and declined enabling manual rent evidence in
  production. The runtime switch `FEATURE_MANUAL_RENT_EVIDENCE` stays unset (off), and the code refuses to
  start unless the runtime switch and the policy agree (`assertRuntimeFeaturePolicyParity`).
- The previous approved policy, `d4f344c5…`, predates the feature and omits the line entirely. The merged
  code requires every feature flag to be present and boolean, so that file can no longer start. Adding the
  line as `false` is the smallest artefact that keeps the same commercial position.

**How production gets that policy: a MOUNTED FILE, not a rebuilt image.**
The image is built from `main` unchanged, so every repository test still runs, including the one that asserts
the repository's own policy file. Production then supplies its approved artefact at runtime:

- Secret `accqui-rewards-commercial-policy-production`, **version 1**, holds the approved policy. Its stored
  content hashes to `e86c27ff…` (verified after creation).
- The Rewards service mounts that **pinned version** (never `latest`) at
  `/etc/accqui/policy/v1-commercial-policy.json`, and `ACCQUI_POLICY_PATH` points there.
- Read access: `accqui-rw-api-production` only.
- `loadApprovedLaunchPolicy` reads whatever `ACCQUI_POLICY_PATH` names and hashes it against
  `ACCQUI_APPROVED_POLICY_SHA256`, so the check is untouched — and the approved artefact is now versioned in
  Secret Manager rather than baked into an image.
- Substituting the file inside the image is the WRONG route: `backend/src/__tests__/policy.test.ts` asserts the
  repository artefact says `true`, so such a build fails its own tests (measured, 22 Sep).

**To change the approved policy later:** add a new secret version, verify its hash, then update
`ACCQUI_APPROVED_POLICY_SHA256` and the mounted version together in one revision. A mismatch fails closed.

**Drift warning.** `main` carries the staging policy (`manualRentEvidence: true`, `32afa5c5…`) and its schema
now requires `true`. A plain build from `main` therefore produces an image production will REFUSE, and
"fixing" that by moving the approved digest would silently enable the feature commercially. The lasting fix is
a per-environment policy artefact, agreed with the workstream that owns the rent work; it is not done here.

## A2 AS EXECUTED (22 September 2026)

| Piece | Deployed |
|---|---|
| Events API | `accqui-events-api-prd-00001-k5f`, image `events-ticketing@sha256:e78653f5…` (talentos `97b17f3`) |
| Events worker | job `accqui-events-worker-prd`, same image; Scheduler `accqui-events-worker-drain-prd`, `*/5 * * * *` |
| Events database | `events_prod` on the existing instance; migrations 001–016; 22 tables |
| Rewards | `accqui-rewards-api-production-00005-wg8`, image `launch-lite-backend@sha256:905fb403…` (accqui-mobile `59daa21`) |
| Website | `accqui-web-production-00005-57t`, image `accqui-web@sha256:ac2e223d…` (talentos `97b17f3`), Events settings added, `EVENTS_SURFACE_ENABLED` NOT set |

Verified: Events preflight = runnable, NOT sale-ready (live Stripe key, webhook secret, payment minimum and
scanner timing are the only failures); Rewards `/health/deployment-contract?require=events` ready with all four
Events routes present and authenticated; `accqui.com/app/events` redirects to sign-in (hidden); website
configuration otherwise unchanged (nothing removed, nothing altered).

Cloud SQL headroom before A2: `max_connections` 100, 11 in use. Events adds at most ~12 (API 2×5, worker 1,
preflight 1). **Caution:** Rewards is `maxScale 20` with a pool of 10, so Rewards alone could exhaust the
instance under heavy load; that predates A2 and is unchanged by it.

Deviations from the P1 plan, for the record:
- A sixth secret, `events-owner-db-password-prd`, and a `accqui-events-migrate-prd` job and service account
  were needed for the migration user; the plan listed five secrets and assumed the API account.
- Cloud SQL grants new users `cloudsqlsuperuser`, `CREATEDB` and `CREATEROLE` by default. Both runtime users
  were stripped back to `ticketing_api` / `ticketing_worker` only (the staging lesson, repeated here).
- Cloud Run jobs and services need the VPC network interfaces (`accqui-rewards-production` /
  `accqui-serverless-production`) to reach the private database; the Cloud SQL annotation alone is not enough.
- The website build carries NO Stripe publishable key: live payments are not approved, so the pay page would
  not render card fields. Bundle L must rebuild the website with `pk_live_…`.
- **Event administration is NOT granted yet:** production Rewards had zero members, so the owner must sign in
  at accqui.com/app once to create their member record first.
