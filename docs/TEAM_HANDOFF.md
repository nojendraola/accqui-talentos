# Accqui team handoff

Last updated: 20 September 2026

This file is the durable starting point for developers and coding agents on any computer. GitHub synchronises code; these checked-in documents synchronise context. A chat transcript is useful history, but it is not the source of truth for architecture, ownership or release state.

## Repositories

| Product | Repository | Purpose |
| --- | --- | --- |
| Website and web portals | `nojendraola/accqui-talentos` | `accqui.com`, Supabase web identity, renter web experience, partner portal and admin |
| Mobile and Rewards service | `nojendraola/accqui-mobile` | Expo iOS/Android app and governed Rewards API backed by Cloud SQL |

The web Rewards work is on `feat/rewards-web-v1`, commit `a811c6a`, with draft PR #23. Its Netlify deploy preview is `https://deploy-preview-23--accqui.netlify.app`. Production is unchanged.

## Current state

- GCP web consolidation is implemented on `ola/gcp-platform-migration`. The
  immutable accepted image is deployed to Cloud Run service
  `accqui-web-production` in `europe-west2` and exposed through Firebase Hosting
  at `https://accqui-rewards-production.web.app`. Public-route, signed-out
  authorization and isolated signed-in portal smoke tests pass. The temporary
  smoke identity was deleted after verification.
- Website secrets are stored individually in Secret Manager and exposed only to
  the dedicated web runtime identity. The four web maintenance jobs exist in
  Cloud Scheduler with exact-audience OIDC authentication and remain paused
  while Netlify is authoritative, preventing duplicate work. A safe no-op
  scheduler invocation returned 200 against production.
- Production web readiness is monitored every minute from three regions with a
  critical alert policy. `accqui.com` now resolves to Firebase Hosting and
  `www.accqui.com` redirects to the apex; Firebase rewrites both to the accepted
  Cloud Run production service. Public, authorization and isolated same-domain
  sign-in checks passed after cutover.
- Netlify deploy `6aab4fad8da2e6e5492d99a2` is retained as rollback but no
  longer registers the four production schedules. The equivalent GCP OIDC jobs
  are enabled and all four returned 200 after handover. The existing private
  property-AI dispatcher remains on GCP project `theta-ember-502723-q0`; its
  pull secret was reconciled with the new web runtime and minute ticks returned
  to 200.
- Supabase Auth, Postgres and Storage still serve the website. They are not to be
  removed until identity export/linking, schema and object transfer, one-writer
  reconciliation and rollback all pass. Cloud SQL Rewards remains the only
  source of truth for balances and financial operations.
- PR #53 merged the completed data rehearsal evidence into `main`: two exact
  62-table/13,692-row Cloud SQL rehearsals, 302 imported-but-disabled staging
  identities and all 261 Storage objects reconciled byte-for-byte. The next
  branch is `ola/gcp-application-seams`. Its first server-side bearer verifier
  supports Supabase, exact-issuer dual mode and tenant-bound Identity Platform,
  while defaulting to Supabase so deployment alone moves no traffic.
- The isolated staging platform runtime now has a custom role containing only
  `firebaseauth.users.get`, required for revocation-aware token verification.
  An impersonated permission check confirmed user update/delete and tenant
  administration are denied. No production runtime received the role and the
  imported staging tenant remains disabled.
- PRs #56–#62 merged the first provider-neutral data seam and staging-only
  Cloud SQL waitlist runtime. The initial atomic function and the transactional
  welcome outbox migrations both passed rollback-only SQL acceptance on the
  isolated rehearsal database. The latest pre-migration backup is
  `1789681699805`; migration operations
  `1d44a490-7d7e-4bc3-beb2-40ac0000002d` and
  `1d2af4a4-11df-467f-a53b-3b5b0000002d` completed successfully. Cloud Build
  `59e332ca-e8c6-4dec-9708-fbcc821386ac` produced immutable image digest
  `sha256:5377a2470a99bb73ee0c86bd14e4dba3907f28e9cba606ef0aeb7e2f7b241f65`.
  Cloud Run execution `accqui-platform-waitlist-welcome-smoke-vx8th` then used
  the exact staging runtime IAM identity over the private subnet, proved
  execute-only access and legacy-function revocation, exercised four outcomes,
  replayed and completed durable transitions and retained zero synthetic rows.
  The one-off jobs and temporary source/migration-bucket grants were removed.
  Supabase remains the sole production writer and the Cloud SQL write gate
  remains off.
- PR #64 now contains the PII-safe waitlist shadow reconciliation. Backup
  `1789684977919` preceded final SQL operations
  `479f655a-203b-4df8-b1e5-13ee0000002d` and
  `b7d9d008-a08d-4487-8442-4d3a0000002d`. Exact commit
  `fb1e02b9309380cb6610426a18b78de5448442c4` was built as Cloud Build
  `e9a15bd0-d2d2-41f8-a31f-d3ea4bf79f4e`, digest
  `sha256:8166b587bb36228b40e3e851e337493c330818eed3155ac8d784694460169e50`.
  Read-only execution `accqui-platform-waitlist-reconcile-compare-mrczk`
  matched all 56 source and target rows with no row, field or duplicate-email
  differences. It used one-request atomic source snapshots, retained no stable
  row digests and logged only aggregate evidence. The target was already exact,
  so no apply-mode write ran. The temporary job, storage grants and migration
  secret grants were removed. Supabase remains authoritative, no deployment has
  Cloud SQL waitlist writes enabled, and financial/identity/rent/banking paths
  were untouched. Next: merge PR #64, move remaining waitlist access paths
  behind repository contracts, then run the observation window.
- Supabase exit discovery and the accepted shadow foundation are recorded in
  `docs/architecture/gcp-supabase-exit.md`. The read-only production inventory
  found 302 users, 62 public tables, 81 RLS policies and 261 private objects
  (about 180 MB). All 296 password identities use bcrypt `$2a$` cost 10; the 31
  Google identities require provider-subject-preserving import. The separate
  PostgreSQL 17 staging instance, three private GCS buckets, scoped service
  accounts and empty tenant-isolated Identity Platform namespace are now
  provisioned. Bootstrap rerun and configuration checks passed. No Supabase
  account, row or object was imported, and the Rewards database was not
  changed. A non-PII collision preflight compared all 302 Supabase accounts
  with the one project-level Identity Platform account and the empty staging
  tenant: UID, normalised-email and provider-subject collision counts are all
  zero. Operator impersonation is scoped directly to the two staging service
  accounts. The runtime identity passed private object create/read/delete and
  was denied bucket-IAM administration; the temporary object was removed. The
  on-demand Cloud SQL backup restored successfully into an isolated clone; the
  database and both IAM users were verified before the clone was removed. The
  retained backup can reproduce the test. A temporary Cloud Run Direct VPC job
  then connected over TLS as the runtime identity and returned
  `accqui_platform`. Cloud SQL Client and Instance User IAM bindings are
  conditioned to the staging instance; a bounded Rewards negative test did not
  establish a session. Both temporary jobs were deleted. Staging foundation
  acceptance is complete. Next: establish direct source export access and get
  separate approval for the founder-controlled identity rehearsal.
- PR #66 advances the production cutover without changing authority. The
  isolated production foundation passes least-privilege preflight and all 261
  private objects (185,232,055 bytes) match the Supabase baseline by checksum.
  Provider-neutral browser guards are implemented behind Supabase-default,
  exact-UID dual and Identity Platform modes. Community, recruitment and
  property now expose read-only Cloud SQL shadow adapters with explicit target
  gates and rollback-only SQL acceptance; Supabase remains the sole writer.
  The full local suite passes 1,110 unit tests, 44 GCP contract tests, strict
  TypeScript and scoped lint. None of the new domain SQL has been applied. Next:
  obtain approved direct source database access, build a clean transformed
  production shadow, apply the contracts there, and run row-level reconciliation
  before scheduling any production write freeze or authority switch.
- The current `ola/gcp-community-admin-authority` branch moves
  `/admin/community` reads and all announcement/event/delete/pin actions behind
  the existing provider-neutral Community repository. Cloud SQL administration
  is staging-only, exact-UID and exact-role authorized, audit-atomic and
  execute-only for runtime IAM; production Cloud SQL authority is still
  rejected in code. Migrations 007–009 passed staging installation, exact-role
  catalog checks and rollback-only admin/non-admin runtime acceptance. The two
  disabled fixtures were retired exactly, and both staging jobs are pinned to
  digest `sha256:eba51c89407399c4f51410cf754576912349b51b9f00ca12874b80f208d3f9d9`
  in read-only migration/runtime inspection phases. Local gates pass 1,207
  unit tests plus 32 Community SQL and runner checks. Draft PR #75 is ready for
  review; do not merge or enable production authority without separate
  approval. The outer `/admin` layout remains a separate Supabase dependency
  and is the next admin-shell seam.
- The stacked `ola/gcp-admin-shell-authority` branch now moves that outer
  `/admin` layout and the shared admin guards behind a provider-neutral,
  exact-UID read contract. Supabase remains the default. Cloud SQL authority is
  refused outside the exact staging target, requires Identity Platform, and
  uses two actor-bound `SECURITY DEFINER` reads with no direct runtime access to
  global email-template state. The SQL installer is intrinsically staging-only
  and rejects the wrong database, session identity or current identity. Local
  validation passes 1,218 unit tests, 108 GCP contracts, strict application and
  E2E TypeScript, lint with 17 pre-existing warnings, and a complete 23-path
  security diff review with no reportable findings. The source inventory is
  196 coupled files: 27 authentication, 143 database, 18 storage and 40
  client/configuration. Cloud Build `6dc45e78-16dc-4e06-b783-a83da24bd08b`
  published digest
  `sha256:d76ddf45179cefa6db5635c2c659548d8b07d81465362eea5caa8a523d9691e1`.
  Staging installation (`accqui-community-migrate-staging-4vz7t`), read-only
  admin/non-admin runtime acceptance (`accqui-community-accept-staging-vk6pz`)
  and exact fixture retirement (`accqui-community-migrate-staging-5zctn`) all
  passed. Both jobs are parked on the accepted digest in non-mutating inspect
  phases, the retired non-admin variable and both temporary build IAM grants
  are absent. Production authority and PR #75 remain unchanged. Draft PR #78
  contains this stacked slice.

- The stacked `ola/gcp-admin-dashboard-authority` branch / draft PR #79 now
  moves the `/admin` overview counts and ten most recent submitted applicants
  behind the same provider-neutral admin-shell contract. Both providers repeat
  the current exact-UID admin check; Cloud SQL runs both projections inside one
  actor-bound transaction and exposes them only through two staging-owned,
  execute-only `SECURITY DEFINER` routines. Draft applicants are excluded.
  Local validation passes 1,219 unit tests, 111 GCP contracts, strict
  application and E2E TypeScript, lint with 17 pre-existing warnings, and a
  complete security diff review with no reportable findings. Direct Supabase
  coupling is now 195 files: 27 authentication, 142 database, 18 storage and
  40 client/configuration. Cloud Build
  `449361ff-701f-46a7-a8bb-203497304958` published commit `3a5b929` as immutable
  digest
  `sha256:0cf34f74e89abca3a236c91695ddc7c21a8389ffea6a704f0994588017732a59`.
  Staging installation (`accqui-community-migrate-staging-f2zxp`), read-only
  admin/non-admin acceptance (`accqui-community-accept-staging-pp5ww`) and exact
  retirement of both identities and applicant rows
  (`accqui-community-migrate-staging-82w2c`) passed. Both jobs then passed their
  parked inspection executions (`accqui-community-migrate-staging-ngjxq` and
  `accqui-community-accept-staging-fvp9v`). The temporary non-admin variable and
  both temporary build IAM grants are absent. Supabase remains the sole
  production authority; PRs #75 and #78 remain unchanged and unmerged.

- The stacked `ola/gcp-admin-applications-authority` branch / draft PR #80 now
  moves `/admin/applications` search, status filtering, score/submission sort,
  pagination and score display behind the provider-neutral admin-shell
  repository. Supabase remains the default and uses the request-scoped server
  client so existing admin RLS is evaluated on each read. Cloud SQL uses two
  actor-bound staging-only `SECURITY DEFINER` routines with literal wildcard
  escaping, validated status/sort/paging and explicit null refusal. Local
  validation passes 1,221 unit tests, 114 GCP contracts, both TypeScript suites
  and lint with 17 pre-existing warnings; CI run `35541049411` passed build and
  Playwright. Final security scan
  `afe468bc-6063-49b7-8f4e-01944f43aa95` reports no findings. Cloud Build
  `7615bb12-7fe8-432a-bb75-3dbdf04ec240` published commit `08bf292` as digest
  `sha256:bc335c8167a503625fa16b34ee869d6c8b19af9a6a9c876ffbd6ad2ac945d51e`.
  Install (`accqui-community-migrate-staging-blg7t`), read-only runtime
  acceptance (`accqui-community-accept-staging-wxpp6`), exact cleanup
  (`accqui-community-migrate-staging-clht8`) and both parked inspections
  (`accqui-community-migrate-staging-q64sp`,
  `accqui-community-accept-staging-9jbsx`) passed. Fixture variables and both
  temporary build IAM grants are absent. Supabase remains the sole production
  authority and no financial, rent or banking capability changed.

- Dependency remediation is in PR #24, owned by Codex on
  `fix/rewards-web-dependency-vulnerabilities` (created before this team's
  branch naming convention was added). Application, property worker and
  dispatcher audits are clean; see [verification handoff](REWARDS_WEB_HANDOFF.md)
  for the passing CI evidence (899 unit tests, six dispatcher tests and 121
  Playwright tests, one existing skip). Maintainer review is next. Financial boundaries are unchanged.
- Responsive renter, public partner, partner portal and Rewards admin interfaces are implemented.
- Netlify preview, CI build, lint, type checks, 899 unit tests and 114 Playwright tests passed for PR #23.
- Financial actions remain disabled until staging identity, API and reconciliation checks pass.
- Partner-access migrations 0040–0042 are applied to Accqui Product Staging.
- Partner invitation migrations `20260912235408` (acceptance) and
  `20260913154605` (administrator provisioning/revocation plus profile-role
  protection) are applied and registered on Accqui Product Staging. RLS, RPC
  grants and an authenticated self-promotion rejection were verified live. Both
  invitation feature flags remain off; no invitation or membership was created.
- Cloud SQL migration 014 is applied to Rewards staging. API revision
  `accqui-rewards-api-staging-00017-gzm` serves the immutable reviewed image at
  100% traffic; health checks return 200 and both invitation endpoints fail closed
  with their feature-disabled 503 responses.
- Web deploy `6aa88bd934e74ca896295b51` serves the invitation-admin branch at
  `https://rewards-supabase-staging--accqui.netlify.app`. Live HTML and client
  bundle checks contain only the Product Staging Supabase project reference.
  Protected-route redirects pass and production remains on its unchanged
  `main` deployment. Both invitation switches remain false.
- The Supabase renter identity bridge is deployed to staging; existing Firebase mobile identities remain separate unless explicitly linked.
- Saved places passed live web persistence, cross-account isolation and hosted rollback. Only catalogue personalisation is enabled in staging; financial capabilities remain off. See `docs/architecture/rewards-web-v1.md` for exact revisions and cleanup evidence.
- Migration credential follow-up resolved: the one-off fixture runner omitted the whitespace trimming already present in the real migrator. A hosted read-only check authenticated successfully and confirmed migration records 1–13. No password reset or secret change was needed.
- Cloud SQL remains authoritative for points, offers, journeys, rent awards, redemptions and settlement.
- Partner/admin read-only access update is staging-deployed on `ola/rewards-partner-access`, draft PR #26 stacked on #25. Hosted demo business/financial metrics are removed. Own-assignment browser and deployed RLS checks passed; admin-positive count rendering still needs a live authorised-session check. Operational permissions remain unconnected and financial writes remain off.

## Start-of-task checklist

Invitation continuation: web PRs #29–#30 and API PRs #3–#4 implement default-off
acceptance plus super-admin-only readonly provisioning/revocation. The web admin
diff passed a complete Codex Security review with zero reportable findings. The
two Supabase migrations and Cloud SQL migration 014 are now applied to staging,
and both the API and web are deployed with both invitation flags off. The
two-user/two-business runtime matrix remains pending. Do not enable either
invitation flag or issue an invitation yet.

Latest partner continuation: `ola/partner-locations` / PR #27 is deployed to web
staging (source `75b31f0`). Location reads, safe error states and active navigation
are implemented. Enabled two-session browser acceptance and rollback passed;
partner location reads are enabled on API `00016-w9p`. Financial operations remain
off. Do not re-run older one-off fixture scripts without their cleanup and
credential-handling notes. See Rewards architecture for exact evidence.

1. Read `AGENTS.md`, `CLAUDE.md`, this file, `docs/DECISIONS.md` and `docs/WORKSTREAMS.md`.
2. Read the architecture document for the area being changed.
3. Run `git fetch --all --prune` and `git status --short --branch`.
4. Confirm the assigned workstream and its owner; do not start an overlapping implementation.
5. Create a dedicated branch from the workstream's stated base.
6. Record any assumption that changes product economics, authorization or data ownership before coding.

## Branch policy

- Until PR #23 is merged, Rewards follow-up branches start from `origin/feat/rewards-web-v1` and target that branch.
- After PR #23 is merged, new branches start from and target `origin/main`.
- Use `ola/<feature>` or `dev/<developer>/<feature>` branch names.
- Never let two people push to the same feature branch.
- Use a pull request for every merge. Resolve cross-workstream conflicts in an integration branch, not directly on `main`.

## Finish-of-task checklist

1. Update the relevant architecture and decision documents.
2. Run lint, application and test type checks, unit tests and relevant Playwright coverage.
3. Review `git diff --check` and confirm no secrets or local generated files are staged.
4. Commit with a focused message and push the feature branch.
5. Open or update the pull request with scope, safety boundaries, migrations, verification and rollback notes.
6. Update `docs/WORKSTREAMS.md` with the branch, PR and next dependency.

## Security and release rules

- Never share `.env` files, service-role credentials, signing keys or service-account keys through Git or chat.
- Database migrations are applied to staging first and are never applied merely because the SQL file exists.
- No agent or client decides points balances, reward eligibility or settlement.
- Production deployments, financial-write enablement and irreversible migrations require explicit approval.
