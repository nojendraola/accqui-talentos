# Rewards promotional producer gap — local source audit, 2 October 2026

Audited baseline: `b014ab4174d540a3ec76bb56710e961c2bcfdb57`, branch
`codex/rewards-campaign-gap-audit-v1`, in the assigned local worktree. Source
references below are repository-relative paths with one-based baseline lines.
This report is the only owned change. Tests were inspected, not run. Two parallel
read-only agents were commissioned for producer/retry and unsubscribe/launch
analysis; the report's conclusions are independently checked against local source.

## Decision

The outstanding producer work is a **future promotional activation gate**, not a
dependency of essential account or requested-ticket delivery. The exact existing
marketing producers are Heard's queued `sendEditionToOptIns` and Beta's direct
`createBetaInvite`/`resendBetaInvite`, plus their sender wrappers. Neither supplies
a trusted Rewards member reference and a signed recipient unsubscribe URL.
They are legacy community/beta workflows, not implemented Rewards campaigns.
Do not migrate them into Rewards or relabel their recipients to make them send.

Evidence: the continuation explicitly requires this context **before promotional
email** (`docs/compliance/policy-controls-continuation-2026-10-02.md:140` and
`:185`). The Rewards marketing draft says Rewards can be used without promotional
emails and that the draft activates no campaign
(`src/lib/legal/rewards-policies.ts:15`). The shared dispatch checker returns for
essential templates before marketing flags, review, documents, consent or
marketing suppression (`src/lib/messaging/marketing-dispatch.ts:29`).

The standalone Rewards route allowlist includes `/admin/rewards`, not
`/admin/heard`, `/admin/beta-cohort`, `/admin/restart-london`, `/admin/waitlist`,
`/heard` or `/record/accept` (`src/lib/product-surface.ts:38`, `:231`);
the proxy enforces that decision (`src/proxy.ts:36`). Its Messaging workspace is
a snapshot reader, with no compose/enqueue/send control
(`src/components/rewards/AdminMessagingWorkspace.tsx:12`). The generic internal
outbox route is also outside the standalone public API allowlist
(`src/lib/product-surface.ts:212`); direct invocation/unit coverage is not evidence
that hosted scheduling can reach it. Do not widen routes to activate a campaign.

This is a scoped dependency conclusion, **not launch approval**. Reviewed policy
publication, exact manifest/page parity, supplier/transfer arrangements, retention,
hosted identity/session acceptance and other product release gates remain open.
`REWARDS_POLICIES_REQUIRE_REVIEW` is still `true`
(`src/lib/legal/rewards-policies.ts:4`). No cloud email delivery is established.

## Accepted source classifications

These are the implemented server classifications, not a fresh legal approval of
all template content. Their complete sets are pinned by
`tests/unit/rewards-marketing-token.test.ts:59` and defined at
`src/lib/messaging/marketing-contract.ts:29`.

| Class | Exact template keys | Result on Rewards |
| --- | --- | --- |
| Essential account/security | `magic-link`, `password-reset`, `verify-email`, `otp-code`, `admin-invite`, `welcome-temp-password` | Independent of promotional opt-in. |
| Essential requested fulfilment | `events-tickets`, `offer-vouchers` | Independent of promotional opt-in; retain their own delivery and hard-suppression controls. |
| Other existing essential service/recruitment | `application-received`, `interview-invite`, `interview-confirmed`, `interview-cancelled`, `candidate-feedback`, `renting-review-thanks`, `story-thanks`, `application-not-selected`, `application-waitlisted`, `record-created`, `application-follow-up`, `application-status-update` | Preserve classification and product boundaries; not a reason to expose these workflows on Rewards. |
| Marketing | `heard-edition`, `beta-invite` | Require every current dispatch gate; existing producers cannot satisfy the context contract. |
| Unreviewed/mixed | `waitlist-welcome`, `feedback-request`, `restart-london-invite`, every unknown key | Refused as `marketing_template_unreviewed`, even with a true marketing flag. |

The ticket caller uses `events_order`, not `rewards_member`, and therefore must
remain essential (`src/app/api/internal/events-ticket-delivery/route.ts:157`).
Requested vouchers use `offer_recipient` and an existing delivery choice
(`src/lib/offers-desk/email.ts:21`, `:54`); that choice is not a general promotional
grant. Account verification uses `auth` context
(`src/app/auth/actions.ts:427`). No Events, voucher or auth implementation change
is needed for this producer gap.

## Exact producer inventory

Admin authentication identifies the operator; it does not identify each recipient
as a Rewards member. The legacy guard reads the operator's profile
(`src/lib/admin/guards.ts:24`). `createdBy` is queue provenance, not recipient
authority. A story/edition/invite/waitlist UUID is not a Rewards member UUID.

| Producer / writer | Existing input and send path | Missing context or policy / disposition |
| --- | --- | --- |
| `sendEditionToOptIns` — `src/app/admin/heard/actions.ts:378` | Admin + `OUTBOX_ENABLED` + published edition. Reads only `story_submissions.email` with `wants_updates=true` at `:420`, deduplicates addresses at `:430`, queues `heard-edition` at `:455`. Each row has `{number,title,url}`, `entityType="heard_edition"`, `entityId=editionId` at `:459`. | No authenticated recipient UID/member mapping, verified recipient reference, current purpose-specific receipt, or signed `unsubscribeUrl`. A legacy updates boolean cannot replace the current approved Rewards grant. No producer-level Rewards provider/store/review gate precedes queueing. Keep this legacy producer out of Rewards. |
| `createBetaInvite` — `src/app/admin/beta-cohort/actions.ts:55` | Admin-entered `rawEmail`/optional waitlist id; revokes old email-matched pending invites at `:82`, inserts a beta row at `:95`, calls `sendBetaInvite(email,acceptUrl)` at `:113`. | No recipient member/UID reference or send context, no signed unsubscribe, no Rewards provider/review gate before invite mutations. `sendBetaInvite` at `src/lib/email/resend.ts:621` passes only `{inviteUrl}`; even a valid optional member context cannot add an unsubscribe through that wrapper. This is an excluded move-in beta workflow, not a launch campaign to repair. |
| `resendBetaInvite` — `src/app/admin/beta-cohort/actions.ts:142` | Reads stored email/waitlist id, revokes at `:164`, recreates through `createBetaInvite` at `:179`. | Same missing authority; manual resend is not a new consent grant. Do not reuse/borrow the admin's or member's session as background authority. |
| Direct `sendHeardEdition` wrapper — `src/lib/email/resend.ts:648`, `:658` | `HeardEditionEmailVars` contains only number/title/url; sends only those at `:666`, with optional generic entity context. Repository caller search finds no runtime caller outside the wrapper/tests; active Heard delivery is queued. | Cannot forward a signed unsubscribe through its current vars shape. Optional generic context does not resolve a member or verified contact. Do not describe this unused wrapper as a second active campaign. |
| Restart London `sendOne`, `sendBulkEligible`, `sendTest` — `src/app/admin/restart-london/actions.ts:64`, `:139`, `:198` | Direct, queued and test paths. Stored random token becomes a URL at `:38`; actual rows use `restart_london_recipient` at `:107`/`:161`; test uses `token=test` at `:208`. | Existing random/placeholder tokens are not Rewards signed capabilities and imported cold contacts are not member references. Template remains unreviewed, so classification refuses before token/member checks. Preserve Careers; do not adopt this campaign. |
| Waitlist welcome — `src/app/waitlist-actions.ts:122`; `src/app/admin/waitlist/actions.ts:84`, `:102`, `:140` | Post-join helper uses a durable transition idempotency key, admin single/bulk/resend loops use `welcomeOne` with `entityType="waitlist"`. Shared wrapper at `src/lib/email/resend.ts:510`. | Mixed waitlist/giveaway template is unreviewed. Neither transition key nor waitlist id is member consent. No signed unsubscribe/member reference. Keep out of Rewards; do not reclassify as essential to bypass refusal. |
| Feedback request wrapper — `src/lib/email/resend.ts:640` | Sends `{firstName}`; no runtime caller found by repository search. Template describes beta research at `src/lib/email/templates.ts:1924`. | Unreviewed, no unsubscribe/member producer. A declared template is not an implemented Rewards feature or launch dependency. |

There is **no runtime producer caller of `createMarketingUnsubscribeUrl`** in
`src/`: its definition is `src/lib/messaging/marketing-unsubscribe.ts:33`.
The observed callers are offline test fixtures. Thus “the unsubscribe route is
implemented” does not mean campaigns currently mint and attach accepted links.

## Direct, queue and retry trace

1. All named direct wrappers call private `send`, which forwards context to
   `sendCore` (`src/lib/email/resend.ts:246`). `sendByTemplateKey` at `:279` and
   `sendTemplateWithResult` at `:324` also use that same choke point. Initial
   authority runs before key lookup/rendering at `:107`/`:122`; each of two
   provider attempts rechecks after rendering or a two-second delay at `:195`.
   `recordSend` records provider acceptance/failure after the outcome at `:73`
   and `:215`. Provider acceptance is not inbox delivery.
2. All four runtime `enqueueBatch` callsites are Heard (`actions.ts:455` above),
   Restart London (`actions.ts:153` above), recruitment bulk decisions
   (`src/app/admin/bulk-actions.ts:226`; applicant context at `:211`) and
   in-progress follow-up (`src/app/admin/applications/in-progress/actions.ts:171`;
   applicant context at `:156`). The latter two use essential application keys;
   they are not promotional producers. The generic helper
   `src/lib/email/outbox.ts:48` persists the supplied vars/entity fields at `:72`
   without producer authentication, classification, consent or link creation.
3. GCP enqueue serializes those fields through its execute-only function
   (`src/lib/messaging/cloud-sql.ts:69`). SQL validates batch shape/nonempty
   addresses but does not prove UID ownership
   (`infra/gcp/sql/messaging/001_messaging_runtime.sql:132`, `:153`). Its claim
   function requeues stale **sending** rows at `:233`, claims due queued rows at
   `:240`, and returns the unchanged context. Generic update at `:288` changes
   status/attempt timing only. Supabase's preserved legacy equivalents are
   `src/lib/messaging/supabase.ts:32`, `:60`, `:100`.
4. The dispatcher authenticates and checks `OUTBOX_ENABLED` before claim
   (`src/app/api/internal/outbox-dispatch/route.ts:96`), then calls
   `checkMarketingDispatch` at `:156`. A refusal here becomes failed without
   requeue at `:160`; allowed rows forward context to `sendByTemplateKey` at
   `:164`. Provider/exception failures use the three-attempt backoff at `:197`.
   Bookkeeping has three immediate write retries at `:74`. No retry reconstructs
   missing member context or signs a new recipient link.
5. **Narrow retry gap:** if the dispatcher permits a row but `sendCore` later
   refuses after rendering or its provider-retry delay, `sendByTemplateKey`
   collapses that refusal to plain `"failed"` (`src/lib/email/resend.ts:302`).
   The dispatcher cannot distinguish it from provider failure and can requeue
   it (`src/app/api/internal/outbox-dispatch/route.ts:197`). The next attempt still
   rechecks permission, so this is not an immediate consent bypass; however a
   later renewed grant can revive that queued work. The continuation's blanket
   “not automatically resurrected” statement is proven for dispatcher-level
   refusal, not this inner-refusal window. Status-write failure can also leave
   a refused row recoverable; the route already records the settlement risk at
   `:66`. Do not automatically replay failed historical rows on future enablement.
6. Waitlist has a separate durable replay writer, not the email outbox:
   `src/app/waitlist-actions.ts:96` iterates pending welcome transitions and marks
   them complete only after a successful send. SQL returns pending transitions
   at `infra/gcp/sql/003_waitlist_welcome_transitions.sql:188` and completes at
   `:211`. Failure leaves them pending for a subsequent join/retry. They contain
   no member binding or signed unsubscribe and remain unreviewed on Rewards.
   The admin unsent loop at `src/app/admin/waitlist/actions.ts:140` is another
   retry selection by successful-send history, not a current-consent selection.

The only other application raw provider writer is legacy admin sample/test send
(`src/app/admin/email-templates/actions.ts:250`, `:298`), already refused on Rewards
or inconsistent builds **before** auth/render/provider/audit at `:254`.
`scripts/send-one-ticket-test-email.mjs:140` is an explicit one-off operator script,
not a campaign/retry producer; its spent authorisation is recorded in
`docs/DECISIONS.md` under ticket email test sends. The two old verification scripts
(`scripts/verify-8b-outbox.ts:48`, `:80`, `:119`; `scripts/verify-followup-queue.ts:40`)
are operator fixtures, not runtime send routes. None was executed.
The operator data copier's `email_outbox` projection preserves recipient, vars,
entity fields and retry clocks (`scripts/gcp/messaging-staging-data.mjs:41`);
copying old rows cannot manufacture missing trust. It was not executed either.

## Existing authority and the remaining provider/template gaps

Reuse, do not rebuild, `src/lib/messaging/marketing-dispatch.ts:35`: exact true
marketing flag, completed policy review, exact approved manifest digest, selected
GCP store, canonical signed recipient link, suppression before and after a current
permission read, and `entityType="rewards_member"` with a member UUID at `:69`.
The permission response must match that member, recipient, document and purpose.
The private reader already uses service Google OIDC, its independent default-off
capability, same-service origin/audience allowlist and bounded current response
(`src/lib/messaging/marketing-permission.ts:49`, `:143`). The paired API's exact
UID/verified-current-contact implementation is documented at
`docs/compliance/policy-controls-continuation-2026-10-02.md:178`; this audit did not
inspect another worktree or prove its hosted execution.

The member preferences transport is separate and uses the member's own session
(`src/lib/rewards/member-consents.ts:63`). Its snapshot has documents/choices, no
member/contact reference (`src/lib/rewards/consent-contract.ts:42`). Browser
identity's `userId` is the provider UID (`src/lib/auth/current-browser-identity.ts:138`),
not proven to be the Rewards member UUID. The profile projection exposes email/
display label, not that mapping (`src/lib/rewards/gateway.ts:19`, `:473`). Do not
substitute one UUID for another, search members by email, create members via a
balance read, or borrow a session to call `/member-consents/me` for background mail.

Three producer/policy checks remain absent beyond the already implemented bridge:

- **Before producer side effects:** legacy actions lack a Rewards-only authority/
  identity-provider/store/review gate and a trusted recipient resolver. Dispatcher
  checks protect sending, but cannot undo a wrongly enqueued campaign or the Beta
  revoke/insert writes. Keep legacy workflows outside the Rewards producer scope.
- **Actual promotional content:** Beta and Heard templates declare no
  `unsubscribeUrl` (`src/lib/email/templates.ts:1782`, `:1991`); Heard only offers
  “reply” at `:2033`. Even supplying the dispatch var would create native headers
  (`src/lib/email/resend.ts:161`) without ensuring a visible body link. Template
  overrides can replace both bodies and erase an affordance
  (`src/lib/email/template-loader.ts:126`). No reviewed render digest/allowlist or
  final-body link policy is bound to promotional dispatch. The manifest digest
  binds consent documents, not email-template bytes.
- **Template/provider policy:** a disabled template normally returns null at
  `src/lib/email/template-loader.ts:115`, but a failed override read returns null
  as “no override” at `:89`, sending code defaults at `:124`. The promotional
  path therefore cannot distinguish no override from unavailable pause/review
  state. Sender selection at `src/lib/email/resend.ts:124`, `:143` checks a key
  and chooses template/env/default sender; it does not enforce an accepted
  promotional sender/domain or supplier-policy decision. Existing Resend is the
  only provider in scope. Supplier arrangements/transfer acceptance remain owner
  review items (`scripts/gcp/policy-owner-review-bundle.mjs:130`); an existing key,
  named supplier or historical ticket send does not settle those items.

Unsubscribe mechanics themselves already exist: encrypted purpose/audience/
recipient-bound capability (`src/lib/messaging/marketing-unsubscribe.ts:33`),
explicit signed-out POST and durable read-write-confirming-read at `:106`, GET
without mutation (`src/app/api/unsubscribe/route.ts:71`) and human confirmation
(`src/app/unsubscribe/page.tsx:90`). Marketing-only SQL suppression preserves
hard/unknown delivery blocks independently
(`infra/gcp/sql/messaging/004_marketing_suppression.sql:59`, `:86`). Do not redo
these or claim the unapplied hosted migration is live.

## Smallest executable next patch scopes — proposals only

**For core v1: defer promotional production.** Preserve current off/review controls
and legacy route exclusions. No campaign code patch is required to unblock the
essential-template dependency. Keep consent/suppression retention undecided, its
erasure automation off, and evidence lifecycle off pending its independent gates.
Capability token TTL is not a retention schedule
(`docs/compliance/policy-controls-continuation-2026-10-02.md:308`).

If a future Rewards campaign is explicitly selected, split these bounded patches:

1. **Trusted producer contract, with no legacy conversion.** Proposed new
   `src/lib/messaging/rewards-campaign-producer.ts` plus focused producer tests.
   Require an authenticated Rewards operator/job and a server-resolved existing
   member/contact DTO, obtained by exact UID through the existing authority.
   The current permission bridge validates a supplied pair; it does not enumerate
   an audience or return a missing recipient. First agree with the backend owner
   the narrow read-only producer source for existing member ID + exact UID/current
   verified address; no such campaign source is present in this checkout. Never
   accept browser member/email assertions or reinterpret legacy ids. Reject missing
   authority before writes. Build `{to,vars.unsubscribeUrl,entityType:
   "rewards_member",entityId:memberId}` using the existing signer, then existing
   enqueue/send choke point. Keep the member reference separate from campaign
   correlation and persist no session or positive consent lease. Test mismatch,
   changed/disabled/unverified contact, missing source, invalid surface/provider,
   review/off configuration and zero writes on refusal. Do not wire an audience
   until that contract and campaign purpose are approved.
2. **One reviewed Rewards promotional template and existing-provider policy.**
   Proposed promotional-only policy/render helper and focused tests, with a new
   Rewards-specific template entry only when actual campaign copy is selected.
   Pin its allowed purpose, body/content version, visible signed unsubscribe in
   text and HTML, native header target, and approved existing Resend sender.
   Distinguish absent override from failed lookup and refuse promotional dispatch
   on unavailable policy/paused-state reads or unreviewed replacement bytes.
   Validate the final render and enforce the policy before provider attempts.
   Preserve existing essential and legacy rendering. No new provider, credentials,
   domain verification, secret creation or global footer change. Do not repurpose
   the move-in Beta or Careers Restart London templates.
3. **Preserve terminal marketing refusal across outbox handoff.** Small scoped
   change proposal in `src/lib/email/resend.ts` and
   `src/app/api/internal/outbox-dispatch/route.ts`, with focused outbox tests:
   carry a finite refusal reason separately from provider/transport failure so
   render-time/retry-time permission loss becomes terminal, never generic backoff.
   Cover dispatcher permit → render withdrawal, provider failure → withdrawal,
   later renewed grant, and failed terminal bookkeeping. Keep all existing current
   consent/suppression rechecks and essential outcomes. A stable campaign row
   provider-idempotency key should also be considered for lost status writes:
   `sendByTemplateKey` currently forwards only entity fields (`resend.ts:283`).
   Such a key has a provider window; it cannot justify an unlimited delivery claim.

These are reviewable implementation boundaries, not authority to code them here.
They require no ledger, Careers, PropertyAI, move-in, mobile, banking or Events
changes, and no receipt-table access or new migration for the existing outbox DTO.
Policy/supplier/retention decisions and resource-bound hosted acceptance remain
separate; do not enable a producer merely because offline checks later pass.

## Existing test evidence inspected, not executed

| File / starting line | What its assertions cover / limit |
| --- | --- |
| `tests/unit/rewards-marketing-token.test.ts:12`, `:59` | Opaque signing, tampering, expiry/audience/key/surface refusal and every template classification. No producer contact provenance. |
| `tests/rewards-boundary/rewards-marketing-dispatch.test.ts:18`, `:83`, `:89`, `:96` | Current grants/suppression/review/documents, member attribution, cross-recipient links and essential independence; injected authority. |
| `tests/unit/marketing-permission.test.ts:33`, `:257` | Private service DTO/headers/target/deadline, no borrowed credentials/cache, current false/malformed projection and default reader wiring. No hosted IAM/recipient lookup proof. |
| `tests/rewards-boundary/rewards-marketing-direct-sender.test.ts:22`, `:38`, `:50`, `:56` | All direct choke points refuse, essential ticket/voucher/account sends remain independent, render-time and provider-retry withdrawal prevent provider calls. Renderer/provider mocked. |
| `tests/rewards-boundary/rewards-marketing-outbox.test.ts:16` | Dispatcher-level refusal terminal/no requeue, master off, essential independence, legacy preservation. Sender mocked; does not cover the inner-refusal handoff gap. |
| `tests/rewards-boundary/rewards-marketing-admin-test-send.test.ts:43` | Raw sample/test writer refused across all templates and inconsistent surfaces, independent of flag; mocked auth/provider. |
| `tests/rewards-boundary/rewards-marketing-unsubscribe.test.ts:18`, `:81`; `tests/rewards-boundary/rewards-marketing-unsubscribe-route.test.ts:19` | Explicit signed-out POST, durable confirmation/error refusal, GET no-write, route/page separation and legacy preservation. Storage/SQL mocked. |
| `tests/gcp/marketing-suppression-postgres.test.mjs:19`, `:50`, `:60`, `:90` | Existing opt-in disposable-local-PG tests use restricted roles and distinguish marketing opt-out from hard/unknown delivery blocks; no direct table/helper privilege. Inspected only, no new PostgreSQL execution or hosted proof. |

Search found no existing producer integration test for `sendEditionToOptIns`,
`createBetaInvite`/`resendBetaInvite`, final promotional body/header wiring, or
promotional override-read failure. Dispatch fixtures manufacture valid member
references and links; they do not establish a real trusted producer.

Verification for this documentation-only change: source/caller/line inspection,
parallel read-only cross-check, clean starting tree, report diff and whitespace
review. No old whole suite, browser, database, migration, hosted API, credential,
IAM, mail, payment or deletion verification was run. No source control push/PR
or runtime activation is authorised by this report.
