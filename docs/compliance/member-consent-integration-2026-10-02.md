# Rewards member consent — local integration, default off

Date: 2 October 2026. Web foundation: `a32904f`; API foundation: `a74639d`.
Paired integrated API commit: `d477621` (local, not pushed/deployed).
Owner: Codex. Scope: Rewards only. No production/staging deployment or activation.

## What is connected

- `/app/preferences` has a member onboarding mode and an email preferences mode.
- Terms acceptance and privacy acknowledgement are distinct required onboarding
  choices. Privacy acknowledgement is not blanket consent to all processing.
- Promotional email is an optional, separate unticked choice on fresh onboarding.
  An existing current grant requires an explicit keep/stop decision rather than
  silently treating an untouched unticked form as a withdrawal.
- Account and requested ticket/service messages remain independent. This patch
  does not create, activate or route a marketing sender.
- Both Google and password completion use the existing sign-in page's returned
  member destination, with one policy step when enabled. Current assent skips
  the step; preferences are linked from the member account/footer when enabled.
  Careers, business/admin destinations and deletion intent do not get this step.
- Visiting a page or signing in records no consent receipt. Only an explicit
  server action sends choices through the authenticated GCP/private API boundary.
- Immutable receipts are member-bound in the paired API branch. An old grant
  replay returns current state and cannot supersede a later withdrawal.

## Fail-closed boundaries

The web needs all of `REWARDS_MEMBER_CONSENTS_ENABLED=true`, Rewards surface,
exact `identity-platform` mode, and the source policy review flag cleared after
an accepted review. `REWARDS_POLICIES_REQUIRE_REVIEW` is still **true**. The API
also needs its independent exact flag and sealed reviewed-document manifest.
Neither feature is activated by this implementation.

Server actions recheck the release gate, strict choices and same-origin headers.
Credentials come only from the revocation-checked Identity Platform server
session, never browser metadata or a legacy fallback. The private Cloud Run
transport retains its separate ingress credential. Requests refuse redirects,
are private/no-store and have a 10-second timeout; response JSON is bounded.
Only choices, the opaque document-set digest and the sticky UUID key cross the
member boundary. No UID/email/source/version/hash/timestamp is accepted as receipt
authority. The browser receives a safe policy/choice DTO, not receipt history.

The server refuses a stale document set or a superseded replay result rather
than navigating on unknown success. External/traversal/encoded/repeated-slash
destinations are refused. Return navigation is member-only, with a safe `/app`
fallback. It is not permission or an all-API Terms-enforcement mechanism.

Reviewed canonical `/terms` and `/privacy` route to their Rewards documents only
after the review flag changes; current published copy remains untouched. A new
`/legal/marketing` page is review-labelled, not a published approved opt-in notice.

## Validation and limits

Pure contract tests and mocked action/transport tests verify explicit choices,
strict DTOs, stale/replayed outcomes, output sanitisation, redirect/origin refusal,
bounded responses and preserved retry keys. They are not authentication or RLS
proof. The paired API has a real HTTP → repository → PostgreSQL 17 test using the
actual restricted role with mocked loopback authentication. No cloud user/data
is involved.

Local policy pages are checked on desktop and mobile against keyboard and axe
accessibility assertions; this is not complete assistive-technology certification
or an enabled hosted consent-form journey. All source drafts remain noindex and
visibly under review.

Exact local validation receipt:

- 2,063 web unit tests across 136 files passed.
- 741 mocked web-boundary tests across 47 files passed.
- 636 default backend tests passed; no opt-in hosted suites were activated.
- 14 real PostgreSQL 17 repository/HTTP checks and 235 grant checks passed.
- 28 production-build policy browser checks passed (desktop and Pixel 7).
- Web/application and e2e TypeScript, backend TypeScript, scoped web/backend
  ESLint, trust gate, webpack production build, API/worker bundle and whitespace
  checks passed. Backend lint retains one unrelated pre-existing catch warning.
- Independent bounded correctness reviews found parser-order, error-sanitisation
  and ambiguous navigation issues; source fixes passed unchanged assertions.
  This is not an exhaustive security audit or hosted consent-flow acceptance.
- Task-owned tmpfs database/network and temporary dependency link were removed;
  the source dependency manifests/lockfiles and cloud state were unchanged.

Logs: `/private/tmp/accqui-policy-consent-web-unit-20261002.log`,
`/private/tmp/accqui-policy-consent-web-boundary-20261002.log`,
`/private/tmp/accqui-policy-consent-browser-20261002.log`,
`/private/tmp/accqui-policy-consent-web-build-20261002.log`, and paired API
`REWARDS_POLICY_CONTROLS_EVIDENCE_2026-10-02.json`.

A pre-existing limitation remains: a signed-out request reaching the `/app`
layout returns to sign-in with `/app`, losing a direct preferences query's intended
return destination. The normal explicit sign-in/signup entry preserves it. Fix
and verify this before enabling the hosted flow; do not weaken the layout's
authentication gate or trust an unverified request header to hide the problem.

Continuation: this navigation limitation is fixed in the later local work.
The proxy overwrites the bounded hint and the layout validates it independently;
it is not an access input. See `policy-controls-continuation-2026-10-02.md` for
the latest retention/messaging/navigation evidence and remaining release gates.

## Required before release

1. Finish safe 12-calendar-month rent retention: final decision, settled upload,
   persisted generation, durable delete claims, reviewed exception holds and a
   common upload/closure/purge barrier. The old executor is **unchanged**.
2. Decide consent receipt retention/erasure separately; do not reuse rent timing.
3. Recheck current promotional grant and suppression at dispatch; provide a
   functioning unsubscribe path before any promotional send is enabled.
4. Review disclosures/supplier arrangements and per-asset permission scope.
   Validate exact published bytes against the approved manifest before enabling.
5. Resolve the existing isolated session-IAM checkpoint with narrow approval,
   then run hosted Google/password, revocation and UI acceptance. This patch
   grants no IAM and does not repeat blocked fixtures or activate real users.
6. Approved immutable staging rollout, rollback checks and then separate release
   authority. No migration, traffic, financial authority or deletion was enabled.

Marketing design reference: [ICO electronic mail guidance](https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/guide-to-pecr/electronic-and-telephone-marketing/electronic-mail-marketing/),
checked 2 October 2026; its under-review notice is retained as a review caveat.
PostgreSQL guidance informed member locking, isolation and immutable receipt history.
Supabase guidance was used only to preserve the shared legacy/Careers boundary;
no Supabase client/session behaviour was changed.
