# Rewards v1: remaining build versus release work

Read-only local source audit, 2 October 2026. The core renter, rent-award, Club,
partner and Daily workspace paths are built. Their presence does not establish
an enabled, accepted hosted release. This report is bounded to the local sources
and refs below; it provides neither a launch percentage nor new test results.

## Snapshot and evidence conventions

- **W** = `/Users/ola/Documents/Codex/2026-09-04/you/work/accqui-rewards-build-gap-audit-v1`,
  source HEAD `b014ab4174d540a3ec76bb56710e961c2bcfdb57`, branch
  `codex/rewards-build-gap-audit-v1` before this report commit.
- **A** = `/Users/ola/Documents/Codex/2026-09-04/you/work/accqui-policy-controls-api-v1`,
  observed HEAD `fddb8c9b5da534bb017ada3e89186cc3d4a035f1`, branch
  `codex/rewards-policy-controls-api-v1`. During inspection it advanced from
  `8cb446e9fdb9b2ec6a80dea790bab9d442d19bd3` through `689ce95`: the delta adds
  only the separate offline finality preflight and its tests. Feature citations
  below are unchanged across those snapshots. Later concurrent commits are outside
  this snapshot. A concurrent uncommitted change to
  `backend/src/__tests__/policy-finality-preflight.test.ts` is excluded and untouched.
- `W:path:line` and `A:path:line` expand against those absolute roots and commits.
  A test file citation establishes checked-in coverage, not that it ran here.
  **L** means implemented with a dated checked-in local verification receipt;
  **U** means current hosted/runtime acceptance unverified; **B** means a specific
  requested capability is absent in the inspected implementation; **I** means
  built on an existing workstream and awaiting release integration/acceptance;
  **D** means deferred future scope. L/I and U can apply together.

`AGENTS.md`, `CLAUDE.md`, TEAM_HANDOFF, DECISIONS, WORKSTREAMS and Rewards architecture
were read. No cloud/browser calls, tests, installs, migrations or API edits were
performed. Independent reads were batched; no parallel-agent capability was
available in this session. Only this report is owned and committed by this audit.

## Existing workstreams are build evidence

| Local ref inspected | Exact tip | Relationship to audited source |
| --- | --- | --- |
| W `codex/rewards-daily-workspace-v1` | `e216755a3690dbb03e1ae531c8232911cf765cea` | Ancestor of W; Daily readers, shell, business/offer editing and AI review UI already included. |
| A `codex/rewards-admin-workspace-api-v1` | `8c2f6493f7739a72956fc3fabb64072b3468badd` | Ancestor of A; `backend/src/ops` has no diff against A. |
| W `codex/rewards-renter-club-v1` | `bb38845ae7c0735df7ee1060d400cf6ab03392c0` | Ancestor of W; membership card, redeem and confirmation components have no diff against W. |
| A `codex/rewards-renter-club-api-v1` | `f189a1e993c04c9f7630e7ef601f76997f6c6a8b` | Ancestor of A; Club, referral and priced-redemption modules have no diff against A. |
| W `codex/rewards-places-popular-times-v1` | `722f4e6019cbbef478c3086ebb52265f421c178b` | Existing Places enrichment inspected; source is already represented in W. |

The inspected local W `main` (`860dd4ca40db2ad70e640f67ca9a1699820c768b`)
and A `main` (`f219201e56b41ebdcf796e83f0d0bd99518660df`) trees lack the
Daily/Club files checked above.
That is an integration distinction, not missing feature code and not proof of
what a deployed image serves. Current workstream ownership is recorded at
`W:docs/WORKSTREAMS.md:10` and `:11`. Older RENT-01/WALLET-01 “Planned” labels at
`:21` and `:22`, and historical deployment claims, are not current source facts.

Local verification receipts used without rerunning or copying their totals:

- Club web fixtures and restricted PostgreSQL acceptance:
  `W:docs/launch/renter-club-v1-release-checklist-2026-09-30.md:51` and `:274`.
  Browser fixtures intercept HTTP; they do not establish hosted login or document processing.
- Daily workspace preview/boundary and restricted PostgreSQL acceptance:
  `W:docs/design/rewards-daily-workspace-v1.md:70` and `:96`.
  These receipts do not establish a hosted positive super-admin session.
- Policy/finality follow-up: `W:docs/compliance/policy-controls-continuation-2026-10-02.md:367`
  identifies tested runtime `fe7ac37` and owner-tool source `c352a64`; `:396`
  records focused local and restricted PostgreSQL verification. Earlier whole-suite
  and browser receipts remain historical, not fresh exact-HEAD acceptance.

## Feature gap matrix

| Feature | Evidence-backed current state | What remains and classification |
| --- | --- | --- |
| Renter join and GCP authentication | Tenant registration and verification-email request exist (`W:src/lib/auth/identity-platform-registration.ts:41`). Recent, revocation-checked token exchange creates the session (`W:src/lib/auth/identity-platform-session.ts:131`); downstream API rechecks the configured population/session (`A:backend/src/runtime/auth.ts:215`). Rewards mode requires an explicit selector (`W:src/lib/auth/browser-identity-mode.ts:18`). | **Implemented; U.** Configure/review exact tenant, origin, email-action and transport contracts; resolve effective session-cookie authorization and accept the genuine signed-in journey. Existing auth coverage is at `W:tests/unit/current-browser-identity.test.ts:51`. No new login implementation is implied. |
| Rent evidence and automatic verification | Bounded multipart upload, private storage, Document AI extraction and deterministic decisions are wired (`W:src/app/api/rewards/rent-evidence/route.ts:24`; `A:backend/src/rent/manual-evidence.ts:134`, `:582`). Evidence is not an award until verified. | **L/U.** Runtime processor/bucket, rollback and genuine-browser acceptance remain. Current form supports self-paid £200–£5,000, current/previous month, same-month payment (`W:src/components/rewards/RentEvidenceForm.tsx:219`). Sponsored/prepaid flows are not implemented; older broad student-accommodation plans must not promise them. These are separate scope extensions, not changes to the agreed automatic v1 flow. |
| Points rate and monthly cap | Immutable rule seed is 1 point/£1 with 1,500/month (`A:backend/db/migrations/022_rent_evidence_earning_rules.sql:30`); calculation floors then caps (`A:backend/src/rent/earning-rules.ts:88`). Member/month duplicate protection precedes funded award (`A:backend/src/rent/manual-evidence.ts:424`). | **L/U; configure/QA.** Verify the actual effective rule and funded pool. Rules are versioned and editable by governed operations, so the seed does not prove current hosted values. Coverage: `A:backend/src/__tests__/rent-earning-rules.test.ts:25`. |
| No lifetime cap | The former pilot ceiling is bypassed when `removeLifetimePilotCap` is true (`A:backend/src/rent/manual-evidence.ts:434`); composition derives it from `renter-club` capability (`A:backend/src/runtime/composition.ts:111`). | **L/U; configuration coupling.** Final launch policy has no lifetime cap. Capability-off candidates/rollback retain the older ceiling. API and worker configuration must agree; no further removal implementation or pool top-up is implied. |
| Immediate points and spendability | Verification appends a **confirmed** state and settles the pool transactionally (`A:backend/src/rent/manual-evidence.ts:463`). Available balance subtracts pending debits, excludes pending positive earnings (`A:backend/db/migrations/006_local_offer_redemptions.sql:170`). Priced redemptions read that balance (`A:backend/src/redemptions/redemption-repository.ts:620`). | **L/U.** Accept reconciliation and enabled spending gates. Earlier pending awards remain pending until their existing settlement path runs; automatic new awards are immediate. There is no second balance to build. |
| Zero-point Club offers and verified-rent gate | Standard routing uses the live catalogue's undefined/null points cost (`W:src/components/rewards/RedemptionPages.tsx:43`). Club quote and activation require verified rent; activation snapshots terms and enforces replay/capacity without a ledger debit (`A:backend/src/club/renter-club-repository.ts:152`, `:169`). | **L/I/U.** Integrate/review and accept enabled web/API gates with real approved offers. Verified renters may have zero balance. Every **new** Club offer requires verified rent; priced flow also receives the gate under Club configuration (`A:backend/src/api.ts:2016`; `A:backend/src/redemptions/redemption-repository.ts:556`). |
| Returning-renter 3–4-action path | Rewards card → offer (`W:src/app/app/[[...section]]/page.tsx:155`), Redeem → staff-ready submit (`W:src/components/rewards/RenterClubRedeem.tsx:28`), server redirect → live confirmation (`W:src/app/app/club-actions.ts:42`; `W:src/components/rewards/RenterClubConfirmation.tsx:53`). | **L/U.** Source supports **3 actions from the rewards list**, **2 if already on the offer**, or **4 through a partner page**. Details below. Hosted browser QA, not another redemption screen, remains. |
| Redemption history and priced vouchers | Club member history/confirmation pages exist (`W:src/components/rewards/RenterClubPages.tsx:76`). Separate priced reservation/reveal/validation remains implemented (`A:backend/src/api.ts:2002`; `A:backend/src/redemptions/redemption-repository.ts:292`, `:468`). | **L/I/U.** Verify both lifecycles and expiry/replay independently. A free activation must not be counted as a priced voucher or payment. |
| Business confirmation | Partner activity provides authorised confirmation (`W:src/components/rewards/ClubPartnerActivity.tsx:23`). API requires exact active business/staff and live activation, then records `honoured` (`A:backend/src/club/renter-club-repository.ts:297`). | **L/I/U.** Hosted business actor/isolation, expiry and duplicate-confirmation acceptance remain. This is staff-reported honouring, not verified purchase/savings. Coverage: `A:backend/src/__tests__/renter-club.integration.test.ts:396`. |
| Optional self-reported spend | Optional bands retain selection on failure and save separately (`W:src/components/rewards/RenterClubConfirmation.tsx:12`; `W:src/app/app/club-actions.ts:46`). API stores once, replaying the same band and refusing replacement (`A:backend/src/club/renter-club-repository.ts:336`). | **L/I/U.** Accept failure/retry and member isolation. Neither purchase verification nor revenue calculation is missing from this intentionally self-reported feature. |
| Partner dashboard | Live business/profile/offer controls and analytics exist (`W:src/app/partners/portal/[[...section]]/page.tsx:55`, `:67`, `:107`). Club summary separates activations, honours, unique/repeat members and declared bands (`W:src/components/rewards/ClubPartnerActivity.tsx:20`; `A:backend/src/club/renter-club-repository.ts:242`). | **L/I/U.** Membership/role configuration, business terms/funding/publication and hosted acceptance remain. Latest-record lists are bounded separately from the period summary; counts are not verified revenue. |
| Super Admin Daily workspace | Existing shell, business/offer management, rules, member/rent/ledger/voucher readers and audit are included (`W:src/lib/rewards/admin-workspace-nav.ts:2`; `W:src/lib/rewards/admin-workspace.ts:45`; `A:backend/src/ops/workspace-repository.ts:80`). Policy branch adds evidence holds. | **L/I/U.** Exact super-admin hosted acceptance and release integration remain. **Coverage limit:** its redemption reader targets `local_offer_redemptions`, not Club activations (`A:backend/src/ops/workspace-repository.ts:84`). A unified admin Club view would require an additional read projection/UI if required; do not rebuild Daily or claim existing partner Club reporting is absent. |
| Human rent challenge/review | Rent metadata is visible, but API explicitly declares `manualRentReview: false` and `rentEvidenceDocumentRead: false` (`A:backend/src/ops/workspace-repository.ts:33`). Current design records absent staff evidence-read/review workflow (`W:docs/design/rewards-daily-workspace-v1.md:52`). | **B for in-product review tools.** Define/build bounded support evidence access and audited challenge disposition if operations needs it. Support contact exists; that alone does not establish a completed human-review workflow. Automatic verification remains the final v1 default. |
| Referral attribution versus payouts | Sharing, explicit claim and aggregate milestones exist (`W:src/components/rewards/ReferralAttributionPanel.tsx:51`; `A:backend/src/api.ts:1984`; `A:backend/src/referrals/referral-attribution-repository.ts:64`). No referral ledger award is made. | **L/I/U for attribution; D/undecided for awards.** Configure/accept attribution separately. No welcome/referral quantities, payout rules or budget are decided; absence of payouts is not a v1 build blocker. GET summary can create a code (`A:backend/src/referrals/README.md:13`), so it is not a harmless read-only runtime probe. |
| Selected Accqui reward/membership card and logos | Web card renders server-derived name, available points and membership/rent status (`W:src/components/rewards/RenterClubCard.tsx:6`; `W:src/components/rewards/RenterClubPages.tsx:47`). Official Accqui logo is present; partner logos/wordmarks are already rendered (`W:src/components/rewards/DiscoveryFilters.tsx:58`). | **L/I/U.** Preserve the selected design; accept actual member-state rendering. Card reference is not a payment/scanner credential. Logo design is already built, not a new launch task. |
| Actual Apple/Google native passes | Existing architecture describes signing, issuer objects and update services (`A:docs/cto/WALLET_MEMBERSHIP_CARD_V1.md:14`, `:29`). Typed client calls exist (`A:src/services/wallet-card-api.ts:47`). The web card is explicitly not a native pass (`W:docs/launch/renter-club-v1-release-checklist-2026-09-30.md:30`). | **D, future native-pass integration; bounded inventory.** Certificate/issuer approval and flags are separate configuration gates (`A:docs/cto/WALLET_MEMBERSHIP_CARD_V1.md:51`). No `backend/src/wallets` generator or wallet route was located in A, named Daily/Club refs, local production-candidate tree or inspected retained platform/runtime refs. This does **not** establish platform-wide absence. Reconcile any owner-held generator branch before assigning implementation work; do not label a present-but-disabled generator missing or present contracts as working signed passes. |
| Geographic discovery | Search/category/saved-place discovery is built (`W:src/components/rewards/DiscoveryFilters.tsx:29`). Live location metadata exists, but displayed `distance` is an outward postcode (`W:src/lib/rewards/view-model.ts:93`). API catalogue carries coordinates (`A:backend/src/catalogue/catalogue-repository.ts:129`). | **Implemented area discovery; B for renter-centred distance/radius sorting in the inspected web path.** No renter location input/distance filter is connected there. Fixed Leeds Places bias is enrichment, not renter geo discovery. This is a bounded source gap, not a claim that all platform geolocation is absent. |
| AI deal assistant | Partner/admin assistant and Vertex transport exist (`W:src/app/admin/rewards/deal-assistant-actions.ts:27`; `W:src/lib/rewards/deal-assistant-gemini.ts:77`). Human-reviewed fields create a private draft; no AI publication/funding (`W:src/components/rewards/AdminDealAssistant.tsx:35`, `:55`). | **L/I/U.** Provider/configuration, authorised actor and real draft acceptance remain. Keep `REWARDS_DEAL_ASSISTANT_ENABLED` default-off. Do not implement another assistant or let AI set balance/eligibility. Coverage: `W:tests/rewards-boundary/admin-deal-assistant-action.test.ts:68`. |
| Google Places | Enrichment, postcode match, attribution and signed photo proxy exist (`W:src/lib/rewards/google-places.ts:115`, `:213`, `:245`). Venue hours/reviews/Maps links are rendered (`W:src/app/app/[[...section]]/page.tsx:215`). | **Implemented with checked-in mocked coverage; U.** Exact flag, server key/proxy secret, quota, match quality and rights review remain. Popular times is a Maps link, not an embedded measured chart. Coverage: `W:tests/unit/rewards-google-places.test.ts:47`. No credentials inspected or provider call made. |
| Consent, suppression and policies | Separate optional consent form and server receipts exist (`W:src/components/rewards/MemberConsentForm.tsx:22`; `A:backend/src/consent/member-consents.ts:174`). Dispatch rechecks receipt/recipient and suppression; essential messages bypass marketing consent (`W:src/lib/messaging/marketing-dispatch.ts:30`, `:59`, `:79`; `A:backend/src/consent/marketing-permission.ts:97`). | **L/U plus review/configuration.** Review flag remains true (`W:src/lib/legal/rewards-policies.ts:4`); consent navigation refuses activation meanwhile (`W:src/lib/rewards/consent-flow.ts:5`). Trusted campaign member/unsubscribe context and consent/suppression retention/individual erasure remain unresolved (`A:docs/cto/REWARDS_POLICY_CONTROLS_EVIDENCE_2026-10-02.json:180`). Existing controls must not be counted as missing. |
| Rent retention, holds and individual erasure | Generation-bound lifecycle, immutable trusted final decision, 12 UTC calendar months and accountable holds are implemented (`A:backend/db/migrations/030_rent_evidence_final_decision_provenance.sql:15`, `:62`; `A:backend/src/rent/evidence-lifecycle.ts:121`, `:187`). Holds UI exists (`W:src/app/admin/rewards/evidence-holds/EvidenceHoldsQueue.tsx:36`). | **L/U for standard retention/holds; B for individual early-erasure workflow.** Claims refuse deletion before `purge_after`; releasing a hold does not assess or execute statutory erasure. A support email/account-closure path is not a built manual assessment/approval/execution workflow. Historical generations/finality, hosted migration, old-executor quiescence and backup/version handling remain QA/configuration gates. |
| Paid ads, subscriptions and future perks | Commercial future scope is explicitly inactive (`W:docs/launch/renter-club-v1-plan-2026-09-30.md:47`). | **D.** No v1 build requirement, launch percentage deduction or inferred pricing/payment implementation. |

## Source-derived action count

For an already signed-in, rent-verified member with an eligible standard offer:

1. Select the offer from `/app/rewards` (card links to `/app/offer/<id>`).
2. Select **Redeem**; this opens the staff-ready confirmation in place.
3. Select **Staff are ready — confirm**; successful server activation redirects
   directly to `/app/local-offers/<id>` and renders the live confirmation.

There is no required QR reveal, points reservation, optional spend response or
merchant confirmation in those three member actions. Through a partner page,
select partner → select offer → Redeem → staff-ready confirm is four actions
(`W:src/components/rewards/DiscoveryFilters.tsx:57`;
`W:src/app/app/[[...section]]/page.tsx:219`). Auth setup and first-time rent
verification are prerequisites, not offer-redemption clicks. Failure, stale terms
or unavailable service can add recovery actions. Local fixture QA exists; no
hosted click performance, latency or positive full journey was measured here.

## Remaining work, without rebuilding completed features

**BUILD / explicit scope:** individual early-erasure assessment and accountable
execution is missing; in-product human rent challenge/evidence-access tools are
missing. Renter-centred geo filtering and a unified admin Club projection are
specific absent extensions, not reasons to rebuild discovery or Daily. Native
passes stay future scope, with generator-branch inventory reconciled before any
new build assignment. Sponsored/prepaid evidence requires a separate supported
contract before it can be promised.

**INTEGRATE / CONFIGURE:** reuse the existing Daily and Club branches; reconcile
reviewed source/images, exact identity population/private transport, active
memberships, authoritative standard-offer terms/funding, effective earning rule,
API/worker Club coupling and provider settings. Preserve default-off controls.
The new offline 027–030 preflight is already built and refuses execution/approval
(`A:backend/src/acceptance/policy-finality-preflight.ts:1`, `:21`); the older
027–029 planner is not authority for 030. No hosted migration is established by
its checked-in presence.

**QA / REVIEW:** the latest documented Club checkpoint is a session-cookie
`auth/insufficient-permission` refusal after ID-token verification
(`W:docs/launch/renter-club-hosted-browser-next-2026-10-01.md:445`). The tenant
Troubleshooter GRANTED versus project NOT_GRANTED distinction does not prove
the required correction (`:478`). Both hosted tests remain incomplete (`:488`).
Accept renter/merchant/admin journeys, isolation, replay, expiry, ledger/pool
reconciliation, genuine 3–4-action flow and rollback only in separately authorised
runtime work. Review exact published policy bytes, suppliers/transfers, asset
rights and retention decisions; keep policy review required. Current hosted
cleanup quiescence/generation/backup state is unverified
(`W:docs/compliance/policy-controls-continuation-2026-10-02.md:408`).

Final product decisions govern this matrix: £1 → 1 point, 1,500 per member/rent
month, one award/month, no launch lifetime cap, automatic verification and
immediate confirmed points; all new Club offers require verified rent, standard
offers cost zero points, older issued stand vouchers retain original terms
(`W:src/lib/rewards/legacy-voucher-policy.ts:3`). Referral awards are undecided;
paid ads/subscriptions are deferred. No historical roadmap or local test receipt
overrides those decisions or grants runtime activation authority.
