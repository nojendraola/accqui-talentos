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
