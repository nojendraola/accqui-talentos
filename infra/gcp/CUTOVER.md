# GCP production cutover runbook

Last updated: 16 September 2026

## Accepted GCP state

- Cloud Run production service: `accqui-web-production`, region
  `europe-west2`, runtime identity
  `accqui-web-production@accqui-rewards-production.iam.gserviceaccount.com`.
- Accepted image digest:
  `sha256:7307a56307950a7fe57034ca3c92d8310ffc2c4c854ff14e376b6c730d8ae9a2`.
- Firebase front door: `https://accqui-rewards-production.web.app`.
- Production readiness check:
  `accqui-web-gcp-production-readiness-lrwRA7P6k7Y`.
- Public pages, signed-out Rewards authorization and an isolated authenticated
  `/portal` flow pass on the direct service. Firebase front-door public checks
  pass. The temporary user was deleted.
- Four web Cloud Scheduler jobs target production with exact-audience OIDC and
  are enabled. Each returned 200 after the Netlify schedules were removed. The
  outbox target had previously returned 200 with `OUTBOX_ENABLED` absent; the
  Secret Manager setting was restored immediately afterward.

## Domain preparation

Firebase custom-domain resources for `accqui.com` and `www.accqui.com` report
active host, ownership and certificate state. Netlify DNS remains authoritative,
but its application records now route the website to Firebase Hosting:

- apex `A 199.36.158.100`;
- `www CNAME accqui-rewards-production.web.app`.

Mail-related DNS records were not changed. The completed cutover sequence was:

1. Save the current Netlify apex and `www` records and their IDs.
2. Remove only the Netlify-managed apex and `www` application records. Do not
   alter MX, SPF, DKIM, DMARC or other mail records.
3. Add apex `A 199.36.158.100`.
4. Add `www CNAME accqui-rewards-production.web.app`.
5. Verify `https://accqui.com/api/health`, public pages, sign-in, renter portal,
   partner portal, administrator authorization, Rewards gateway and webhooks.
6. Publish Netlify deploy `6aab4fad8da2e6e5492d99a2` without schedule
   registration, then resume the four GCP web scheduler jobs.
7. Reconcile outbox and reaper activity before closing the cutover window.

## Rollback

If certificate, routing, authentication or webhook acceptance fails:

1. Pause all four GCP web scheduler jobs.
2. Delete only the Firebase application records and restore these prior values:
   apex `NETLIFY accqui.netlify.app`, apex `NETLIFYv6 accqui.netlify.app`,
   `www NETLIFY accqui.netlify.app`, and
   `www NETLIFYv6 accqui.netlify.app`, all with the previous 3600-second TTL.
3. Re-enable Netlify schedules only after confirming the GCP jobs are paused.
4. Verify Netlify health, sign-in and background processing.
5. Preserve Cloud Run, Firebase Hosting and logs for diagnosis; do not delete
   the accepted image or secrets during the rollback window.

## Supabase exit gates

Hosting on GCP does not by itself move Supabase. Before Supabase Auth, Postgres
or Storage can be retired, all of the following must pass:

1. Immutable exports and restore rehearsal for identity, database and objects.
2. A verified Firebase Identity Platform import/linking plan that preserves
   password or recovery behavior and never links accounts by email alone.
3. Cloud SQL schema, RLS-equivalent server authorization and tenant-isolation
   acceptance.
4. Object copy with counts and checksums plus retained evidence lifecycle.
5. One authoritative writer, dual-read comparison and reconciliation reports.
6. Session transition, rollback and user-support procedure.

Rewards balances and financial operations remain in the existing Cloud SQL
Rewards service throughout this migration. AI, banking and rent automation do
not receive financial authority.

The live dependency inventory, target boundaries, delivery phases and rollback
procedure are maintained in
[`docs/architecture/gcp-supabase-exit.md`](../../docs/architecture/gcp-supabase-exit.md).
