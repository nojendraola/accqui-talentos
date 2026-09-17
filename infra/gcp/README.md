# Accqui web on Google Cloud

The website is packaged as a Next.js standalone container and deployed to
Cloud Run in `europe-west2`. Firebase Hosting is the live GCP front door for
`accqui.com` and `www.accqui.com`. Netlify remains available as an unscheduled
rollback deployment during the observation window.

## Runtime boundary

- `accqui-web-production-candidate`: retained public Cloud Run candidate.
- `accqui-web-production`: accepted production service using the immutable
  image built by Cloud Build.
- `accqui-rewards-production.web.app`: Firebase Hosting front door rewritten to
  `accqui-web-production`.
- `accqui-web-production@PROJECT.iam.gserviceaccount.com`: runtime identity.
- Secret Manager: one secret per runtime setting, granted only to the runtime
  identity; build-time public Auth values and the Server Actions encryption key
  are granted only to the dedicated build identity.
- Cloud Scheduler replaces the four former Netlify scheduled functions by calling the
  protected `/api/internal/*` routes with Google-signed OIDC tokens. Each token
  must match the production audience and dedicated scheduler service-account
  email. The legacy `CRON_SECRET` path remains during rollback only.
- Cloud Monitoring checks `/api/health` every minute from Europe, the US and
  Asia-Pacific and raises the production readiness policy if at least two
  regions fail for 60 seconds.

## Platform data foundations

`bootstrap-platform-staging.sh` remains the accepted idempotent staging
bootstrap. `bootstrap-platform-production.sh` invokes the same controls with
separate production service accounts, private buckets and a regional
PostgreSQL 17 Cloud SQL instance. Neither script imports data, changes Identity
Platform providers or touches the Rewards database.

Run `npm run gcp:cutover:preflight` before a cutover. The preflight is
read-only, emits no secret values or user data, and fails non-zero until the
production database, buckets, Identity Platform tenant and all four Cloud Run
application seams are ready.

## Cutover order

1. Build an immutable image with `infra/gcp/cloudbuild-web.yaml`.
2. Deploy the candidate without changing DNS.
3. Add the candidate callback URL to the Auth redirect allowlist.
4. Run public, signed-out authorization and isolated authenticated smoke tests.
5. Deploy the accepted digest to `accqui-web-production` and publish the
   Firebase Hosting rewrite.
6. Create Cloud Scheduler jobs paused, point them to production and verify OIDC
   with a safe no-op invocation.
7. Add ownership and ACME validation records without changing live traffic.
8. After certificates are ready, replace the Netlify apex records with
   Firebase's A record and replace the `www` records with Firebase's CNAME.
9. Publish an unscheduled Netlify rollback deploy, then enable the four GCP
   scheduler jobs and verify their production responses.
10. Keep Netlify deployable during the rollback window; remove it only after
    DNS, session, webhook and background-job reconciliation pass.

Moving Supabase data, Storage and Auth is a separate rolling migration. Hosting
cutover must not invalidate sessions or create two writable systems of record.
See `CUTOVER.md` for acceptance, rollback and remaining migration gates.
