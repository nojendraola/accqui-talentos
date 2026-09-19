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
bootstrap. `bootstrap-platform-production.sh` is a separate, production-only
plan. It does not delegate to the staging script and cannot run unless
`ACCQUI_PRODUCTION_FOUNDATION_APPROVED` exactly equals
`I_APPROVE_PRODUCTION_FOUNDATION`. Review the plan before supplying that value;
the value is an operator acknowledgement, not a substitute for a reviewed
change window.

The production plan creates only:

- `accqui-platform-production`, a PostgreSQL 17 Enterprise instance in
  `europe-west2`, separate from the Rewards instance/database;
- database `accqui_platform` and two Cloud IAM database users;
- `accqui-platform-migrate-prod` and `accqui-platform-runtime-prod` service
  accounts;
- three private, uniform-access GCS buckets for recruitment, property evidence
  and community content.

Cloud SQL is regional, private-IP-only, encrypted in transit, deletion
protected, storage-auto-growing, backed up with at least 14 retained backups
and PITR, and uses IAM database authentication. Connector/login IAM is
conditioned to the exact platform instance. The migration identity gets
bucket-scoped object administration; runtime gets bucket-scoped object use plus
logging, metrics and tracing. The script refuses Owner, Editor, Cloud SQL Admin,
service-account Admin, Storage Admin, Firebase Auth Admin, Secret Manager Admin
or project-wide Secret Accessor grants. Optional operator impersonation is
granted only on the two exact service accounts.

The bootstrap imports no data or identities, changes no Identity Platform
provider, creates no secrets and deploys no service. All four application
authority variables must be absent or `supabase`; provisioning cannot activate
Identity Platform, Cloud SQL repositories, GCS object storage or Cloud SQL
authorisation context.

Run `npm run gcp:cutover:preflight` before any production-foundation review and
again before cutover. The preflight uses only describe/list/get operations,
emits aggregate controls with no secret values or user identifiers, and labels
missing, denied, unavailable and drifted resources separately.

The default `ACCQUI_PREFLIGHT_PHASE=foundation` requires the infrastructure,
least-privilege IAM, Identity Platform client-signup lock and Google provider to
be ready while both candidate and production keep all four authority flags off.
When pointed at a tenant whose ID contains `staging`, it additionally requires
exactly 302 accounts, 301 disabled and one active. It never prints an account
identifier.

`ACCQUI_PREFLIGHT_PHASE=activation` is reserved for the accepted maintenance
window. It requires a non-empty `ACCQUI_CUTOVER_ACCEPTANCE_REF`, all four
authority flags on both Cloud Run services, and
`ACCQUI_PLATFORM_WRITES_FROZEN=true`. Do not use activation mode to obtain
approval; it only verifies an already approved deployment state.

`infra/gcp/cloudbuild-web.yaml` builds and pushes an immutable image only. Its
four authority substitutions are pinned to `supabase` and are not passed into
the image. The build fails if a caller attempts to override one with a GCP
authority value; runtime activation is a separate reviewed deployment step.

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
