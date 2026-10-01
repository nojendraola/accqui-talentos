# Renter Club hosted browser continuation — 1 October 2026

Owner: Codex. Web PR #158; backend PR #51. This is a continuation plan, not a
production release receipt or permission to repeat successful cloud awards.

## Accepted backend candidate

- Reviewed, clean, pushed source: `f189a1e993c04c9f7630e7ef601f76997f6c6a8b`.
- GitHub CI `36798332445`, Container smoke `36798332446`, and Staging gate
  `36798332468` passed on that source (the duplicate staging gate also passed).
- Exact tracked-source `git archive` SHA-256:
  `6a3938b339d6b438eb6643ac0a2e4c36125ed22d01fe4d075a2a55ec65b743e8`.
- Cloud Build `e5e38be2-f913-4ce8-8da3-6fe7324aa2e2` succeeded, using the dedicated
  staging builder and `_APPLY=0`. Smoke and exact-image runtime contract passed;
  the deployment step explicitly reported `Deploy skipped`.
- Cloud Build's uploaded source archive SHA-256:
  `96f16b64c9515026231d3492c4fbc2988cfc0fe2bab04c2d966d48dfc5ce3f12`.
  This is the uploaded compression/subset hash, not the full tracked tar hash.
- Immutable image:
  `europe-west2-docker.pkg.dev/accqui-rewards-staging/accqui-rewards/launch-lite-backend@sha256:9309059ec5f27c4cd46f58b916fbce50627608c02cc99b503eca8b4f032a4372`.

Nothing was deployed or migrated. The isolated API still serves paused revision
`accqui-club-e2e-20261001-00004-hwt`. Shared staging and production were not
changed. Do not substitute this image into harnesses pinned to older sources
without separately reviewing their actor, schema and artifact contracts.

## New web blocker and source fix

The private isolated API requires an infrastructure ID token as well as a
member's application token. Existing web readers supplied only the member token.
The server-only private transport adds a separate `X-Serverless-Authorization`
credential via keyless ADC, preserving `Authorization` for application identity.
Both target origins and the canonical audience must be explicitly configured;
wrong targets, redirects and credential retrieval failures fail closed. No token
is supplied by or returned to the browser. Default-off compatibility and member
authorization remain separate. The transport grants no API feature or IAM role.
This follows Google's [service-to-service authentication contract](https://docs.cloud.google.com/run/docs/authenticating/service-to-service).

The prior web candidate predates this fix and must not be used for positive
private hosted acceptance. Require fresh exact-source review/CI and an isolated
build, not a production or shared-staging image/config replacement.

The implementation now connects 28 API fetch sites in 15 existing server-side
readers/command clients and the reauthentication account-deletion route. Direct
signed GCS transports remain unchanged. It uses
the validated URL snapshot after asynchronous credential retrieval, rejects
non-default ports, and preserves the independent member token and cancellation.
Local verification passed 1,864 unit tests and 663 Rewards boundary tests,
including 48 unit and 53 boundary transport cases and 30 deletion-route cases.
The route preserves reauth credentials and backend refusals, clears cookies only
after confirmed deletion, and makes no DELETE or logout on IAM failure. These use
mocked ADC and do
not establish hosted IAM access. Scoped lint, the trust gate, application and
E2E TypeScript with explicit canonical Node/React type packages, and diff checks
passed. Ordinary local ambient type discovery encounters pre-existing duplicate
`@types` directories; dependencies were not changed to hide that condition.
Clean-install CI must still run the unmodified standard type/build gates on the
new pushed source.

## Isolated web build contract

`infra/gcp/cloudbuild-club-isolated-web.yaml` is build/push only. It refuses its
defaults, other projects/tenants, mutable secret versions and enabled features.
Two dedicated secret names are referenced; this patch creates no secret or grant.
The deterministic origin is exactly
`https://accqui-club-web-e2e-20261001-872601241637.europe-west2.run.app`.
The project number was verified independently; the service has **not** been
created. Before use, verify its actual service metadata and default URL status.
The planned DNS segment fits Google's documented [deterministic URL format](https://docs.cloud.google.com/run/docs/triggering/https-request).

The source revision label is an operator assertion, not cryptographic proof.
Submit only a clean tracked-source archive of the accepted pushed commit; record
both archive hashes, the Cloud Build record and pushed image digest independently.
Never upload the local working tree, credential files, dependencies or test outputs.

The isolated build contract and existing product-build contract passed 56 Node
tests, and the YAML was parsed independently. A no-cloud CI step now gates both
contracts. No isolated web build, secret creation, grant or service deployment
has been performed at this checkpoint.

The candidate must explicitly receive runtime settings; Docker builder ARG/ENV
values do not automatically become the final runtime environment:

- both product selectors: `rewards`;
- identity mode: `identity-platform`, server sessions enabled;
- exact staging project and dedicated synthetic tenant;
- exact session/site origins and pinned public Identity Platform API key;
- isolated API base, private transport enabled, canonical API audience and its
  narrowly enumerated target origins;
- per-resource web-runtime IAM for session verification and only this API's
  invocation, with pinned numeric secret references and no account-key download;
- initial feature flags off, no public IAM, DNS or normal traffic change.

Keep the API startup contract, approved policy and manual-evidence policy parity.
Do not use backend `_APPLY=1`: that broad template does not preserve the isolated
configuration/IAM. Do not replay migration 025/026 for a transport-only change.

## Browser acceptance and actor checkpoint

The tenant is disabled, temporary grants were revoked and the previously verified
primary consumer was erased. Five other synthetic identities remain, but current
receipts establish no surviving verified consumer for positive activation. Do not
recreate the erased UID, restore proof with SQL or falsely call an unverified
fixture eligible. An explicitly bounded viable-actor/proof plan is required before
resumption; retained actors alone can test login, unverified refusal, isolation
and partner reads. Preserve the existing test pool and 1,450-point ceiling.

Reuse the local browser suite's interaction selectors, three-tap expectation,
phone viewport and accessibility checks, **not** its intercepted fixture transport.
The hosted runner must bind exact image/tenant/origin targets, use genuine
GCP sessions, perform no automatic retries or extra awards, and keep tokens,
credentials and document data out of artifacts. The old dark-auth runner targets
another tenant and is not a substitute. No real-user session or account is used.

If browser automation supplies a private-ingress token, scope it to requests to
the exact isolated web origin; never use global browser headers that send it to
Google or other origins. A localhost proxy alone does not establish the hosted
HTTPS-origin and secure-cookie acceptance contract.

After separately bounded resumption, require authenticated private dark checks,
member/business isolation, no extra ledger movement for standard activation,
partner honour/reporting and browser rollback. Reconcile the accepted writes,
remove new exact temporary resources and return the API/tenant to their paused
state. No production promotion before the remaining browser/commercial gates and
explicit production approval. Careers, Property AI, move-in, visits, banking,
mobile and Events remain outside this change.

## Hosted preparation preflight — 1 October, subsequent continuation

Exact pushed web source is `882fdaa961fc5c2e57f4873e418b62de253f8283`.
GitHub run `36800364435` passed lint, standard application/E2E type checks,
unit tests, Rewards boundary contracts, the isolated/product build contracts and
the production build. Browser and connected Events jobs were still running at
this preflight; this is not an all-green source receipt.

Read-only GCP checks independently confirmed that the planned isolated web
service, `accqui-club-e2e-web` identity and the two dedicated build secrets do not
exist. Existing source public Identity Platform key version 1 is enabled; no
credential value was read or displayed. The existing custom
`accquiRewardsSessionIssuer` role contains only `firebaseauth.users.createSession`,
`firebaseauth.users.get` and `identitytoolkit.tenants.get`. Its existence is not a
grant to the missing identity or proof of usable sessions. This permission split
matches Google's [Identity Platform access-control contract](https://docs.cloud.google.com/identity-platform/docs/access-control).

The isolated API is still on `accqui-club-e2e-20261001-00004-hwt`, with no
service-level IAM invoker binding or invoker-check-disable annotation, partner
reads false and manual-evidence policy retained. Open banking and automated rent
detection are false. The accepted backend candidate digest still exists in
Artifact Registry. No resource, IAM grant, tenant, funding or test actor changed.

Retained actors can test hosted login, dark refusals and business isolation, but
none is established as verified after the original primary was erased. A bounded
new positive browser-verification plan was presented for founder approval:
one retained synthetic renter, at most 200 newly awarded test points from the
existing pool, and at most 200 test points spent before the zero-balance standard
offer check. No top-up, recreation of the erased UID, document-byte reuse or
rerun of the accepted 71/16/6 HTTP jobs is permitted. The 400-funded/200-spent
figures are retained receipt values, not a fresh live pool reconciliation or a
renewed award authorization. Approval and a fresh pool/actor/offer preflight are
required before any such write.

Private browser ingress must not use Playwright's `route.continue({headers})`
or global headers: installed Playwright 1.60.0 carries those overrides over
redirects. Chromium's native per-request override does not extend across redirect
hops according to the [Fetch protocol](https://github.com/ChromeDevTools/devtools-protocol/blob/master/pdl/domains/Fetch.pdl).
Source-level and local-engine guard checks are preparation only; neither can
replace actual hosted ADC, session and redemption acceptance.

The plan-only ingress module now has 89 passing pure contract tests, including
late context/session cleanup after timeout. Its CLI cannot launch a browser or
read credentials. The opt-in raw Chromium loopback probe separately passed 1/1
with zero retries/skips: same-origin requests received only a public NON_JWT
marker, the cross-origin redirect did not receive it, and native cookies stayed
intact. The first attempt was blocked by the macOS process sandbox; only that
single probe was rerun with the reviewed process permission. Its protocol test
was unchanged by the subsequent late-resource cleanup fix. No GCP token, fixture,
document or points were used. Neither the pure tests nor this engine probe is a
hosted login or redemption receipt. The pure guard tests are added to the existing
no-cloud CI contract step; the opt-in probe remains separately labelled.

## Dedicated private-web prerequisites — subsequent 1 October continuation

GitHub run `36800364435` finished successfully on
`882fdaa961fc5c2e57f4873e418b62de253f8283`, including the complete browser and
connected Events jobs. Only after completion, the reviewed ingress guard commit
`a1cb971fa4a7764ee3e20072bba7523201319ac8` was pushed non-forced to the existing
PR #158 branch. Its separate run `36802636950` remains pending at this checkpoint;
do not describe the new head as all-green or deploy it based on the older receipt.

Within the approved separate synthetic staging environment, the following exact
prerequisites were created in `accqui-rewards-staging`:

- `accqui-club-e2e-web@accqui-rewards-staging.iam.gserviceaccount.com`;
- `accqui-club-web-e2e-identity-api-key`, enabled numeric version 1;
- `accqui-club-web-e2e-server-actions-key`, enabled numeric version 1.

The dedicated browser-key material matches approved staging source version 1.
The Actions material is newly generated standard-base64 32-byte AES material.
Independent checks emitted only format/equality/count results; no secret values
were written to disk, printed or added to source. The creation operator stopped
at its immediate identity verification because IAM temporarily returned
`NOT_FOUND`; separate subsequent list and exact-describe checks established one
matching active service account. Creation was not retried. The account has zero
user-managed keys and zero directly bound project roles. Both secrets have zero
direct resource bindings and no public member. No builder/runtime access has
been granted yet; inherited operator access is not a runtime grant receipt.

The isolated API remains on `accqui-club-e2e-20261001-00004-hwt` at 100%, partner
reads false and the write allowlist empty. Cloud Run serialises the explicitly
empty allowlist as a name-only environment entry, without a literal value or
secret reference; it must not be misreported as an enabled capability merely
because the entry exists. The synthetic tenant still has `disableAuth=true`.

A read-only tenant IAM-policy request using the documented POST body and the
discovery `/v2` path returns HTTP 400 / `INVALID_ARGUMENT`, with the response
identifying the disabled tenant. The older `/admin/v2` reference also refuses;
there is no evidence justifying project-wide IAM or a provider-secret grant.
Do not repeatedly call it or enable the tenant to hide the refusal. No policy
mutation, provider change, new web service, image build, deployment, actor,
document, award, redemption, pool top-up or production operation occurred.

Before hosted authentication can proceed, obtain a bounded resumption decision:
either login/refusal checks without points, or the previously described one-renter
positive test with at most 200 newly awarded/spent synthetic points and no top-up.
Use tenant-scoped session permissions and invocation of only the isolated API;
retain and verify the existing policy etag/bindings. Restore the paused state
after the selected acceptance subset. The unchanged 1,450-point ceiling is not
implicit approval for another award. This preparation is not hosted acceptance.

## Approved private hosted acceptance preparation — subsequent 1 October checkpoint

The user approved **both** login/access-refusal checks and one retained synthetic
consumer's positive browser journey, bounded to 200 newly awarded points and 200
spent from the existing pool, without topping up. Restore the disabled tenant,
empty API write capability set, partner reads off and frozen/default-off web
afterward. Do not recreate the erased primary consumer or repeat accepted HTTP,
partner-reporting or account-closure jobs. This is not production approval.

- Exact-head ingress CI `36802636950` succeeded on `a1cb971` (both main and Events
  jobs). Accepted application source remains `882fdaa`; the later guard commit
  changes test tooling, not application runtime. No duplicate runtime rebuild.
- Tracked web source archive SHA-256:
  `52c590f2b1fe0b239af08d5868ed29d1f59c3f64c5a42e1456528cb336c8ca36`.
- Web Cloud Build `2ac69eed-332a-44a0-8b6c-20d1d4c1c85f` succeeded; immutable image:
  `europe-west2-docker.pkg.dev/accqui-rewards-staging/accqui-rewards/accqui-club-web-e2e@sha256:a9186045f555ce402151a62603ad507789b74f1f013ed6337cc03b46847ff1cc`.
  This is a clean tracked-source build, not an upload of the mutable checkout.
- The dedicated staging builder received per-secret access to both dedicated
  version-1 secrets; dedicated web runtime receives only the browser-key secret.
  Web runtime also has the existing three-permission session role at the exact
  synthetic **tenant**, not the project. No downloadable keys or broad role.
- Only isolated API revision `accqui-club-e2e-20261001-00005-wcc` was deployed,
  preserving its full configuration/startup policy with the accepted `930905…`
  API digest. New private web revision:
  `accqui-club-web-e2e-20261001-00001-zzp`, canonical service URL
  `https://accqui-club-web-e2e-20261001-iri6v57qwq-nw.a.run.app`.
  Both are reconciled/ready, latest revision serving 100%, invoker IAM enforced,
  no public principal; all web features off, frozen, API write capabilities empty.
- Fresh read-only privilege verification passed **212/212**, without applying
  grants or migrations. Retained-state audit preserves the closed/erased primary,
  historical two ledger entries (+200/-200), two erased evidence rows and one
  redeemed priced voucher. Both surviving consumers are active, unverified and
  zero-balance; five FORCE-RLS tables and zero referral-reader memberships remain.
  The pool is **400 funded / 200 spent / 0 reserved / 200 available**; both offers
  are active/attested and have at least nine remaining places. No new award.
- One initial baseline assertion incorrectly demanded a cash-value projection for
  the standard percentage offer. Only that read-only assertion was corrected to
  the nullable schema and actual club contract; priced transparency still required.
  A serving check similarly needed Cloud Run's short traffic revision name rather
  than its fully qualified ready-revision resource. Both stopped before mutation.
- The hosted browser runner has **80 passing pure tests** plus scoped lint/syntax/
  whitespace checks. Pure tests are not hosted login, Document AI or award proof.
  The manual-evidence feature remains true for exact approved policy parity;
  empty rent capability and disabled web evidence—not policy changes—block uploads.

The login operator initially stopped before resumption because a read-only Identity
Platform request lacked the explicit staging quota-project header. The corrected
tenant/Cloud Run policy reads succeeded. Temporary browser access is limited to
two isolated service-level invoker bindings and a one-hour, dedicated-SA-bound
`roles/iam.serviceAccountOpenIdTokenCreator` binding for the operator: no access-token
impersonation or signing role. ID-token propagation is checked through bounded,
read-only credential calls, never by widening IAM or retrying an application write.
At this checkpoint the genuine hosted browser result and positive journey are
still outstanding. Final temporary-access removal and pause receipt must be
recorded before calling this acceptance complete. Production remains unchanged.

## Hosted login stopped safely — subsequent continuation

The founder approved both the retained-actor hosted login/refusal test and the
bounded positive browser journey: at most 200 additional synthetic points awarded
and spent from the existing pool, no top-up, no erased-UID recreation, restore
paused afterward. This is not production or real-user authorization.

The genuine hosted attempt did **not** pass. Browser teardown reported a cleanup
failure; independent request-log classification established one session POST 503,
one CSRF GET 200, and no member navigation. The successful GET is not evidence of
session issuance. The raw upstream reason remains unknown; no broad IAM role or
session bypass has been proposed. Earlier launch/ingress prerequisite failures
were restored before application writes and are not acceptance receipts.

Teardown restored the disabled synthetic tenant, frozen/default-off isolated web,
empty API write capabilities and partner reads off. Temporary exact invoker and
OpenID-only impersonation grants were removed. Fresh read-only reconciliation
again passed: 400 funded / 200 spent / 0 reserved / 200 available, no new ledger
or evidence rows, retained consumers unverified/zero, erased primary preserved.
No new points were awarded or spent; the positive journey has not started.

Source changes add finite diagnostic stage/category logging to session outages
without retaining raw SDK causes, messages, responses, tokens or identities.
Tenant/revocation/recent-auth guards and generic 401/503 responses are unchanged.
Local validation passed 1,882 unit tests, 663 Rewards boundary tests, full lint
(zero errors; existing warnings), trust gate, and app/E2E type checks with explicit
canonical Node/React packages. The unmodified local app type command still fails
on existing duplicate ambient package directories; fresh clean-install CI must
pass the standard command before accepting or building this source.

The browser cleanup correction must require both confirmed context shutdown and
the CDP session's actual close event before skipping a redundant detach. Unknown
cleanup failures still fail closed, and the original sanitized phase failure must
not be overwritten. The plan-only hosted runner and its pure tests are now included
in the no-cloud CI step. No hosted result may be inferred from those pure tests.

Build `2ac69eed-332a-44a0-8b6c-20d1d4c1c85f` uploaded-source SHA-256:
`73425b45aef54305fac9a6529780ce1020aba243101bd19132d0348aaac9c047`.
This is distinct from the tracked-source tar digest above. The existing image
predates these diagnostics and is not proof that the new source was deployed.

The changed actual Chromium shutdown lifecycle probe passed **1/1**, with no
navigation, network or credential retrieval: context and CDP close events were
observed, the guard closed idempotently, and redundant detach was skipped only
after confirmed shutdown. Combined no-cloud contracts passed **230 tests** with
two opt-in skips (232 total); the previously accepted unchanged redirect probe
was not rerun. Cleanup failures retain a sanitized `cleanupFailed` boolean without
overwriting the original phase code. These do not establish hosted login.

## Diagnostic candidate acceptance — subsequent 1 October continuation

Exact source `1174270962ba3cd4c842666726bc4403d4905872` passed the complete
GitHub run `36807553298`, including both browser and connected Events jobs.
The actual login-only UI assertions already belong to that source: they check
the base account heading and zero available points, and require the club card,
evidence submission and club activation to remain unavailable while flags are off.
The local runner changes only its web/guard pins to this accepted source; all
81 pure runner tests pass. Independent source review found no further UI mismatch.

One new build was submitted: `5d1583a3-43aa-470a-bdbe-6efec04549b7`. It receives
the verified tracked archive itself, not a separately mutable checkout. Tracked
tar SHA-256 is `06c797bd620aa2fe44afb6f65209f059a3fc576c3a47d2d3fb87afe116112993`;
uploaded gzip SHA-256 is `2b0b79fe82fa46ebb58e0702831338c9bc37f8ac1ecc340c7d79cecfe2951425`.
This checkpoint records submission only, not a successful build or deployment.
The tenant remains disabled and no new evidence, points or redemptions have been
created. Hosted login must pass before the separately bounded positive journey.

Build `5d1583a3-43aa-470a-bdbe-6efec04549b7` subsequently succeeded with immutable
web digest `sha256:df15a84a81847ad0d8a4ec16df279c5dc87f4b38af5d48819713911c67b8878d`.
The reviewed paused deployment created private isolated revision
`accqui-club-web-e2e-20261001-00008-hc5`; all features remained off, tenant disabled,
API image/configuration unchanged and no points awarded. No production change.

The first diagnostic-image login operator stopped in read-only preflight with
HTTP 400, before any temporary cloud mutation or application login. A separate
bounded read-only projection confirmed that account lookup reports a disabled
tenant. The previous claim that this lookup works while paused was incorrect.
The corrected sequence must verify paused deployments, funding and SQL bindings,
briefly enable the approved synthetic tenant, then immediately verify all five
retained Auth identities and erased-primary absence before temporary ingress,
web thaw or browser login. Failure still disables the tenant in `finally`.
Neither this preflight refusal nor a successful image build is hosted acceptance.

## Incomplete hosted attempt and recovery checkpoint

The corrected account sequence passed exact retained-account verification. The
initial one-minute ID-token readiness window refused; its cleanup completed.
The reviewed replacement uses one monotonic seven-minute budget for both
audiences, exact conditional-policy reads and bounded credential RPCs only,
keeping the tenant disabled while waiting. It does not retry an application write
or grant a broader permission. This bounded readiness subsequently succeeded.

That run then stopped in `isolated_read_configuration`, before browser login,
evidence or ledger writes. Its normal teardown reported tenant/flag/grant cleanup
warnings. A fresh read-only REST check established this last verified state:

- synthetic tenant **disabled**;
- API `930905…`, revision `accqui-club-e2e-20261001-00012-vkc`, write capabilities
  **empty**, partner reads **true**;
- web `df15a84…`, revision `accqui-club-web-e2e-20261001-00009-dqq`, frozen flag
  **false**; no new Rewards feature was enabled;
- no positive journey, evidence submission, new point award or point spend ran.

CLI IAM reads independently report reauthentication required. The remaining
cached management session initially allowed read-only REST checks, but the
guarded recovery operator later stopped before mutation when cached credentials
were no longer obtainable. **Do not claim full pause or temporary-grant removal.**
No production resource was changed.

Google Cloud reauthentication is open in the browser via one local-callback
`gcloud auth login --launch-browser` process (local exec session `6430`). The
founder must complete it; do not copy any code/token into chat or start a second
login flow. Before continuing tests, run the exact guarded recovery operator
`/private/tmp/accqui-club-hosted-acceptance-20261001.CqabaC/restore-paused-rest.mjs`
with `--restore-approved-isolated-pause`, inspect its outcome, and reconcile.
It is restricted to these isolated services, immutable images, frozen/read flags,
the exact conditional OpenID-only membership and two service-level invoker
memberships; it preserves policy etags/other bindings and performs no data writes.
Review any refused verification rather than blindly repeating it.

Only after independently confirming frozen/default-off web, empty API capability
set, partner reads off, disabled tenant and absent temporary grants may genuine
login resume. Both requested hosted tests remain **incomplete**. Source-only
positive-owner design is not an accepted executable or hosted receipt. Preserve
the existing 400-funded/200-spent pool and erased primary; do not replay accepted
HTTP/closure jobs or top up funding.

## Recovery accepted — later 1 October continuation

The single Google login completed. The subsequent CLI problem was restricted
filesystem access to its credential cache, not another authentication failure;
turn-scoped cache/network permissions resolved it without a second login.

The independently reviewed guarded recovery completed successfully:

- web `df15a84…`, ready/100% revision `accqui-club-web-e2e-20261001-00010-dj2`,
  frozen and all nine features off;
- API `930905…`, ready/100% revision `accqui-club-e2e-20261001-00013-725`,
  empty write capabilities and partner reads off;
- synthetic tenant disabled; exact temporary OpenID-only and service invoker
  memberships absent; private invoker checks retained;
- no data writes or production changes.

An independent actual read-only PostgreSQL probe passed after restoration: all
nine retained-renter counters remain zero; the existing fund remains 400 funded,
200 spent, zero reserved and 200 available. Forced isolation and the erased
primary's historical ledger remain intact.

The login operator now tracks each attempted PATCH outcome separately and
requires a definitive refusal or reconciled terminal operation before accepting
an unchanged template or restoring flags. Structural comparison avoids object
key-order false failures. Independent source review accepted this correction.
One new genuine login attempt is in progress; its outcome is not yet accepted.

The source-only positive owner sketch also passed 33 pure dependency-injected
tests. These use test doubles and do not establish browser login, live ledger
results, rent verification or redemption. Its actual owner bindings and fresh
evidence still require acceptance after genuine login succeeds.

## Session-cookie refusal localized — latest 1 October checkpoint

The reviewed operator ran once in local execution `76191`. Temporary private
ID-token access became ready without a broader grant. The genuine browser phase
then stopped with `timeout`, no guard cleanup failure, and no positive journey.
The operator completed its tenant/template/access teardown without warnings.

The exact service/time-bounded diagnostic projection found one event:
`stage=create-session-cookie`, `code=auth/insufficient-permission`. This localizes
the refusal after ID-token verification; it is not a passed hosted session or
access/isolation test. No raw Google error, token, account or log was printed.

An independent actual post-teardown counter probe passed: all nine renter
counters remain zero, the fund remains 400 funded / 200 spent / 200 available,
and forced isolation plus the erased primary's ledger are preserved. It also
confirmed disabled tenant, frozen web, empty API capabilities and partner reads
off. No new evidence, award or point spend was attempted.

Read-only role/runtime inspection confirmed the expected web service identity,
the exact three session-role permissions, and a role that is neither deleted nor
disabled. The tenant refuses policy reads while disabled. A separately reviewed
brief synthetic-tenant resume therefore inspected the exact policy while web
and API remained paused/private: exactly one unconditional binding of the
expected role to the runtime identity exists. The tenant was restored disabled.
No IAM, user or reward write was made by that binding inspection.

The installed Firebase Admin SDK uses the tenant-specific cookie endpoint.
Google's [session permission mapping](https://docs.cloud.google.com/identity-platform/docs/access-control)
requires `firebaseauth.users.createSession`; neither source inspection nor the
binding count proves why effective authorization is refused. No matching
session Data Access audit entry was returned. A project-wide grant being needed
remains an inference, not an accepted fix.

The initial bounded Policy Troubleshooter calls returned `SERVICE_DISABLED`.
After explicit user approval, only `policytroubleshooter.googleapis.com` was
enabled in staging. The tenant-resource check returned HTTP 200 / **GRANTED**
for the runtime principal's `firebaseauth.users.createSession`. A corrected
project-ID resource check returned HTTP 200 / **NOT_GRANTED**. This difference
does not itself prove the tenant RPC requires a project-scoped grant.

A read-only runtime check confirmed the expected project, tenant and service
identity, no ADC/quota-project/emulator overrides, disabled tenant, frozen web,
and all nine feature flags off at revision `00012-bml`. No IAM grant was widened.
Any project-scoped permission correction needs separate explicit approval and
must disclose its cross-tenant staging scope. Do not rerun login or begin the
positive journey until a concrete correction is accepted. Both hosted tests
remain incomplete; production and existing points are unchanged.
