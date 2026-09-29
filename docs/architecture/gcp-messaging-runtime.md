# GCP messaging runtime

Status: Rewards production messaging persistence moved to GCP on 29 September
2026 after exact reconciliation and runtime acceptance. Careers messaging
remains on Supabase. Outbound delivery remains independently disabled until
the sender launch gate is approved.

## Scope

The messaging boundary owns:

- `email_outbox`
- `email_sends`
- `email_suppressions`
- `email_template_overrides`
- in-app `notifications`

Email delivery continues through Resend. Moving persistence and dispatch
authority to GCP does not change the delivery provider.

## Runtime

Application code depends on `MessagingRepository`, selected by
`ACCQUI_REWARDS_MESSAGING_STORE` on the dedicated Rewards product surface.

- `supabase` is the safe default and rollback adapter.
- Careers and the combined `main` surface remain pinned to Supabase. A Cloud
  SQL messaging selector on either surface fails closed.
- Only a deployment with both product-surface variables set to `rewards` can
  select the GCP messaging repository.
- `cloud-sql` is accepted only for the exact staging or production Cloud SQL
  instance, database and IAM runtime identity.
- writes require `ACCQUI_MESSAGING_CLOUDSQL_WRITES_ENABLED=true`.
- production additionally requires
  `ACCQUI_MESSAGING_PRODUCTION_AUTHORITY_APPROVED=true`.

Browsers never connect to Cloud SQL. The runtime IAM database role has schema
usage and execute permission on the `accqui_runtime.messaging_*` functions,
but no direct table grants. Notification mutations require a verified user ID
and bind updates to that ID. Queue claims use `FOR UPDATE SKIP LOCKED` so two
dispatchers cannot claim the same row.

Cloud Scheduler calls `/api/internal/outbox-dispatch` with OIDC every five
minutes. `OUTBOX_ENABLED` remains the independent delivery kill switch.

## Data movement

`scripts/gcp/messaging-staging-data.mjs` is an exact-boundary staging/production
runner. It reads the five source relations with a short-lived Supabase service
credential and writes them to the selected Cloud SQL target in one transaction.
The production shadow is transactionally replaced because it is not yet an
authority; staging remains upsert-compatible for repeatable rehearsal. Both
paths require exact row-count and SHA-256 agreement before commit. The runner
logs counts and digests only, never message content, recipient addresses or
notification text.

The migration, data and runtime-acceptance runners each require an exact target
environment, instance, database, IAM database login and target-specific approval
token. Production cannot be selected by changing only one environment variable.
The production schema path deliberately skips the staging-only ACL repair.
If the production platform database has neither the protected runtime schema nor
its migration registry, the schema runner applies and rollback-tests the accepted
production authorisation foundation in the same transaction before messaging.
A partial foundation state is rejected rather than repaired implicitly.

Production follows the same contract during a maintenance window:

1. Pause the GCP outbox scheduler and disable every enqueue/write path.
2. Verify source writes are refused.
3. Take recoverable source and Cloud SQL backups.
4. Copy the final delta and require exact count/digest agreement.
5. Deploy one immutable web image with Cloud SQL messaging selected but no
   traffic.
6. Run authenticated reads and a synthetic send with delivery suppressed.
7. Switch the single messaging writer and then resume the scheduler.
8. Keep Supabase read-only for rollback; never operate two dispatchers.

Rollback after GCP writes begin requires pausing dispatch, freezing GCP writes,
reconciling the GCP delta back to the retained source, and only then restoring
the Supabase selector.

## Staging evidence

- Backup operation: `b8ed41ed-42a1-405f-bca5-9a0b0000002d`
- Accepted migration image:
  `sha256:bb4d00cdc133ea62e730a4068f1a44f2ba737b5841e40c13a0139bf36fd2c6ec`
- Accepted execution: `accqui-messaging-migrate-staging-n889r`
- Rollback-only function and isolation matrix: passed
- Reconciled staging rows:
  - outbox: 1,549
  - sends: 2,850
  - suppressions: 25
  - template overrides: 0
  - notifications: 117
- Exact source/target digest execution:
  `accqui-messaging-data-staging-qxmvc`
- Exact row counts and SHA-256 digests: passed for all five relations
- Temporary source-secret access: revoked after reconciliation
- Runtime-identity acceptance:
  `accqui-messaging-runtime-accept-staging-kl27r`
- Runtime direct-table denial, rolled-back queue round trip and notification
  isolation: passed

## Production evidence

- Accepted source commit: `a8f2f9269e9d8e21e7eb6f5a12d0ea0e765580dc`
- Accepted Rewards web image:
  `sha256:d45914fc5f27d4beb9bc6ed0b1dd960afde5269a97d0a06e701336e62d423a26`
- Active Cloud Run revision: `accqui-web-rewards-production-00009-q2c`
- Active traffic: 100 percent
- Product surface: `rewards`
- Messaging store: `cloud-sql`
- Messaging writes: enabled for the Rewards surface only
- Outbound dispatch: disabled with `OUTBOX_ENABLED=false`
- Careers/main messaging selectors: absent; Supabase remains authoritative
- Reconciled production rows:
  - outbox: 1,549
  - sends: 2,850
  - suppressions: 25
  - template overrides: 0
  - notifications: 117
- Exact row counts and SHA-256 digests: passed for all five relations
- Runtime direct-table denial, rolled-back queue round trip and notification
  isolation: passed
- Temporary source-secret access and migration jobs: removed after acceptance

## Rewards Hosting evidence

Firebase Hosting release `1790716356803000` routes every path on site
`accqui-rewards-web` to `accqui-web-rewards-production` in `europe-west2`
without binding to a transient Cloud Run traffic tag. It replaced the previous
`launch2-web`-tagged rewrite that returned Firebase 404 responses after the
Rewards revision changed.

Public acceptance on 29 September 2026:

- `https://accqui-rewards-web.web.app/rent-rewards`: 200
- `https://rewards.accqui.com/rent-rewards`: 200
- `https://rewards.accqui.com/auth/signin`: 200
- authenticated `/app` entry: redirects to the Rewards sign-in flow
- custom-domain certificate: active for `rewards.accqui.com`
- DNS: CNAME to `accqui-rewards-web.web.app`
- public catalogue: 16 real partners and 22 offers
- synthetic catalogue fixtures: zero

The preceding Firebase release remains available as the Hosting rollback
point. Cloud Run rollback remains the previously recorded image
`sha256:a2fd79a73b2e187cef5d3801dd3b381f866721e7e354fd047dc92778a331aeaa`.
