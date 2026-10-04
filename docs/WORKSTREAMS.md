# Accqui workstreams

Last updated: 4 October 2026 (hosted login acceptance; older rows retain their historical status, not current production claims)

## Latest release checkpoint — 4 October

The isolated genuine hosted `login-access` run passed 58 checks. Secure GCP
sessions and member/business isolation are accepted for web `1174270` and API
`f189a1e`, not the later extension/campaign stack. Operator cleanup and a separate
read-only audit both passed: isolated tenant disabled, web frozen/all nine
features off, API capabilities empty/partner reads off, all temporary session and
invocation grants removed, and the original expired instance-scoped SQL Client
condition restored. Zero new awards or spends; retained funding remains 400
funded / 200 spent / 200 available. Positive funding/offers remain expired.

Four non-overlapping agents covered web release readiness, API/schema mapping,
provider/dispatcher wiring and independent operator-delta review. Completed
login, startup restoration and historical financial acceptance are not repeated
to resolve provider or funding prerequisites. The dispatcher correction was
reviewed from `codex/rewards-outbox-product-route-v1` and integrated as `6ba1837`:
exact route admission plus a checked GCP-only repository before any Rewards
claim. The 111 focused proxy/store/consent/admin checks, whole-web and e2e
TypeScript, scoped lint and whitespace checks passed. Legacy main/Careers
behavior remains separate. No worker activated sending or changed schema/cloud
configuration.

Fresh public read-only checks found all 16 partners and 22 offers, with no
synthetic labels, and usable coordinates for every partner. Rewards landing and
sign-in, the main homepage and Events returned HTTP 200. Production remains on
its prior accepted revisions. Source consolidation has merged API PRs #51/#52/#53
(main `55d95da`) and web PRs #158/#159 (main `1216529`) with deployment-skip
markers. Every API merged-head CI gate passed. Web PR #160 now receives the
narrow dispatcher fix; its updated head must pass CI before merge. API Cloud
Build `83c8a445-c04b-40cf-aaca-15e6aaeb218f` uses the clean committed main tree,
the existing dedicated builder and `_APPLY=0`: image preparation only, not a
deployment, migration or traffic switch. Record its actual outcome/digest before
calling the candidate accepted. The latest user requests a live release; this
does not supply missing issuer credentials, campaign amounts/funding, policy
decisions or acceptance evidence. Positive hosted rent/redemption, reviewed
exact migration/grant and rollback acceptance, trusted referral providers,
native-wallet device/provider setup and promotional consent/outbox acceptance
remain gates on promotion. See the latest section of
`docs/launch/renter-club-hosted-browser-next-2026-10-01.md` and parent receipt
`outputs/accqui-isolated-hosted-login-2026-10-04.json`.

The dated continuation below records earlier local work, not current cloud
authentication, production catalogue counts or a reason to rebuild it.

Continuation: seven bounded implementation/integration assignments finished locally
for referral authority, wallet HTTP/APNs/lifecycle, campaign owner-review, rollout
planning and central API routing. Web source `9d9d688`: 1,495 Rewards tests and
credential-free production build pass. API routing is integrated at `88639ef`;
actual hosted state remains unverified because GCP authentication expired. New
execution flags cannot supply missing approval/provider authority. Local-only
037 is explicitly refused by the reviewed 027–036 planner. No push, main merge,
hosted migration, deployment, funding, mail or native issuance occurred. See the
continuation section of the integration record below before assigning more work.

Referral timing increment (3 October): Super Admin controls campaign values and
dates. Enrollment closes first; all enrolled friends share one later completion
deadline, not a signup-relative grace period. API `af0fcd3` adds pure timing,
frozen enrollment-plan snapshots and timing-only progress, with 13 new checks,
existing referral regressions, whole-backend types and scoped lint passing.
Final API timing source is `4bfe582` (web-compatible real-year validation).
Aristotle completed the disjoint local web deadline planner on
`codex/referral-campaign-timing-web-v1`, source `56e6930`; integration is `5c7b12d`.
The integration owner retains referral configuration ownership. All 189 focused
web checks, whole-web types, scoped lint/trust and the credential-free production
build at `5c7b12d` passed; offline browser fixtures are not hosted acceptance.
Persisted enrollment, scheduling transport and deadline-aware execution remain
to build/test. No migration, award, funding or cloud activation is included.

Claim an owner and branch before changing code. One person owns a workstream at a time. Work may run concurrently only when file and contract boundaries are clear.

### Referral scheduling build wave — 3 October

Ola authorises parallel agent worktrees and integration through reviewed PRs,
not production deployment, funding or live awards. This wave reuses the timing
planner, attribution, immutable rule versions and ledger already built.

| Owner | Worktree branch | Exclusive change boundary |
| --- | --- | --- |
| Copernicus | `codex/referral-campaign-storage-v1` (API) | Migration 038, campaign contract/repository/admin router and focused tests |
| Anscombe | `codex/referral-campaign-execution-v1` (API) | Migration 039, deadline-aware executor, exact-version rule reader and tests |
| Locke | `codex/referral-campaign-live-web-v1` (web) | Saved campaign transport/actions/UI and member progress |
| Boole | `codex/referral-campaign-acceptance-v1` (API) | New disposable synthetic PG campaign acceptance harness/tests |
| Kepler | Read-only review | Existing unreleased branch/PR dependency and release audit |
| Codex integration | Existing policy integration branches | Shared API/config/composition, attribution gate, combined QA and integration records |

All friends in a campaign retain one shared completion deadline. Enrollment
terms remain immutable. New enrollment is atomic with first attribution only;
replays and pre-existing attributions are not backfilled. Current financial
approval, person-risk, funding and caps remain independent of scheduling.
These workstreams are in progress, not claims of hosted acceptance or release.
The large pre-existing unreleased baseline must be reviewed separately rather
than merged blindly or rewritten by these workers.

| ID | Workstream | State | Base / branch | Depends on | Primary boundary |
| --- | --- | --- | --- | --- | --- |
| REWARDS-FINAL-01 | Remaining v1 functionality (owner: Codex integration; six completed disjoint workers) | Web/API integrated and locally tested; combined 001–036 PostgreSQL coexistence/restore passed; not released | Radius `codex/rewards-radius-v1`; Club web/API `codex/rewards-club-admin-view-v1` / `codex/rewards-club-admin-api-v1`; API privacy/challenges/native wallet dedicated branches; web campaign producer dedicated branch | Main owns central routing, runtime composition/configuration, shared admin nav/page, referral configuration and integrated QA. No worker may edit another stream's files | No hosted migrations, IAM, email, issuance, rewards funding, deployments or pushes. Careers/Property/Events unchanged. Campaign sends/referral awards/certificates and policy/retention decisions remain separately gated. Never merge whole main into a worker to solve a conflict; integrate reviewed scoped commits. See `docs/launch/rewards-extension-worktree-integration-2026-10-03.md`. |
| POLICY-01 | Rewards & Events policies and public QA (owner: Codex; four completed disjoint workers, main integration) | Readable offline HTML review, source-backed build-gap reports and separate finality preflight integrated locally. 79 new web checks and 34 planner/regression checks passed; TypeScript/lint/trust and local desktop/phone review artifact QA pass. Prior full/PG suites remain historical, not repeated. Not released | Web `codex/rewards-public-policies-v1`, HTML source `94306f0`; API `codex/rewards-policy-controls-api-v1`, plan source `689ce95`, reviewed runtime pin `8cb446e`; receipt includes explicit test type correction | Reviewed policies/supplier/asset scope; receipt/suppression retention; individual early-erasure and human rent-challenge workflows; historical generation/finality; narrow hosted-session checkpoint and approved exact staging resources/images/acceptance. Promotional producer work is a separate future gate | Careers, IAM, ledger and cloud state unchanged. Rewards 027–030 and messaging 004 hosted-unapplied; old planner still refuses 030, new planner forbids execution. New controls default-off, policy review flag true. Hosted old-executor quiescence unverified. Evidence: `docs/launch/rewards-v1-remaining-build-2026-10-02.md`, policy continuation and paired API receipt. |
| CLUB-01 | Verified-rent Renter Club (owner: Codex; disjoint transport and read-only QA workers) | Web `1174270` / API `f189a1e`: genuine hosted login-access passed 58 checks; operator cleanup and independent read-only teardown audit passed | Web `codex/rewards-renter-club-v1`, PR #158; API `codex/rewards-renter-club-api-v1`, PR #51 | Positive hosted rent/points/redemption acceptance needs separately accepted live synthetic funding/offers; exact migration/grant, rollback and immutable release gates remain | Login-only: zero new evidence/award/spend. Tenant disabled, web frozen/all nine features off, API capabilities empty/partner reads off; temporary session/invocation grants removed and expired SQL condition restored. Production and existing pool/history unchanged. Do not repeat accepted login/startup tests. See `docs/launch/renter-club-hosted-browser-next-2026-10-01.md`. |
| ADMIN-DAILY-01 | Rewards Super Admin Daily workspace (owner: Codex; four disjoint workers) | Implemented and locally verified; hosted acceptance and rollout remain | Web `codex/rewards-daily-workspace-v1` from `cffb3cf`; API `codex/rewards-admin-workspace-api-v1` from `f219201` | API workspace readers, existing exact-UID staff grant, governed operation flags | Eleven responsive destinations, business/offer editing, review-first Vertex draft assistant, bounded private GCP readers; no new financial authority or Careers changes. See `docs/design/rewards-daily-workspace-v1.md`. |
| WEB-01 | Rewards renter, partner and admin interface | In review | `feat/rewards-web-v1`, PR #23 | — | `src/app/app`, `src/app/partners`, `src/app/admin/rewards`, Rewards CSS/components |
| SEC-01 | Dependency remediation (owner: Codex) | In review; CI passed | `fix/rewards-web-dependency-vulnerabilities`, PR #24; base WEB-01 | Maintainer review | Dependency manifests/locks, worker installs, regression tests; no financial behavior changes |
| ID-01 | Supabase ↔ Rewards identity bridge | Staging deployed; signed-in read smoke passed | `ola/supabase-rewards-identity` in web and API repos | WEB-01 | ES256 issuer/audience verification; provider-namespaced member mapping |
| DB-01 | Partner tenant access migration | Applied to Accqui Product Staging | Migrations 0040–0042 on ID-01 branch | Identity contract | Read-only RLS verified; anonymous and authenticated writes denied |
| API-01 | Web Rewards read gateway | Signed-in staging read smoke passed | `ola/supabase-rewards-identity` | ID-01 | Live balance, ledger, catalogue, offers and journeys; no fixture fallback |
| API-02 | Governed Rewards writes | Catalogue-only enabled in staging after live persistence/isolation/rollback; financial writes off | API branch `ola/supabase-rewards-identity` | API-01, DB-01, reconciliation | Independent personalisation, visits, rent, redemptions and open-banking gates |
| VISIT-01 | Web merchant-code check-in | Implemented behind default-off dual gates; verification pending | Web `ola/rewards-web-visit-checkin` | API-02, approved partner fixtures | One-use codes, idempotent server confirmation, ledger reconciliation and journey refresh |
| PARTNER-01 | Partner onboarding and tenant management | Hosted dual-store matrix passed; staging returned fail-closed with all invitation flags off | Web `ola/partner-invitation-admin` PR #30; API `ola/partner-invitation-admin` PR #4 | DB-01, API-01 | Exact readonly subject/partner binding; hash-only invitations; dual-store activation/revocation; financial access remains disabled |
| EVENTS-01 | Events ticketing v1 (owner: Claude) | Draft PR stack #39→#68, unmerged: pricing, orders, Stripe test mode, tickets, offline scanner, points reliability, Rewards service boundary, customer identity, staff event administration | `claude/events-*` worktrees; latest `claude/events-staff-admin` | ID-01 for the durable cross-provider member link; accqui-mobile #7/#10/#11 for the points contract | Events service `services/events-ticketing`, `src/app/events`, `src/lib/events`; no mobile client, no staff identity, refunds manual |
| RENT-01 | Direct rent evidence verification | Planned | New dedicated branch | API-02 | Landlord/agency/friend/student accommodation flows and international prepayment |
| WALLET-01 | Apple and Google Wallet membership pass | Planned | Mobile/service repository branch | Identity bridge, ledger read API | Pass issuance and server-pushed balance updates |
| GIFTCARD-01 | Authorised supplier integration | Commercial dependency | Separate service branch | Supplier contract | Catalogue, purchase, fulfilment, reconciliation and refund handling |
| RELEASE-01 | Production launch and monitoring | Blocked | Integration/release branch | All launch gates | Feature flags, rollback, alerts, support and store/web release evidence |
| HOME-01 | Public Rent Rewards + Events homepage and business journey (owner: Codex) | Mobile-composed 3D homepage, public marketplace and launch workspaces released in production build `ff0658a8` on 23 September | Web: `ola/homepage-rent-rewards-events`, PR #104; API: `ola/public-catalogue-api` | Production currently has zero published partners and zero on-sale events; real launch content is the remaining dependency | Public partner/offer teasers and event facts; full offer terms, points costs, personal balances, redemption and checkout remain protected |
| GCP-01 | Web hosting and platform consolidation (owner: Codex) | Production foundation and object baseline complete. All 261 private objects (185,232,055 bytes) reconcile by checksum; production Supabase remains authoritative | `ola/gcp-production-cutover`, PR #66 | Clean transformed production database snapshot and approved maintenance window | `accqui.com` and `www` use Firebase Hosting → Cloud Run. The GCP platform target remains isolated from the authoritative Rewards ledger. |
| GCP-02 | Supabase application strangler — identity (owner: Codex) | Tenant import and Google/reset/disabled-user acceptance passed. Browser guards plus password, reset, callback and registration flows are provider-neutral and default-off; founder existing-password acceptance remains | `ola/gcp-production-cutover`, PR #66 | Founder-entered password acceptance, candidate email-action configuration and remaining application seams | Supabase default, exact-UID dual mode, then Identity Platform. Dual reset and non-Supabase registration fail closed to prevent split identities. The imported staging cohort has 302 accounts with only the founder active. |
| GCP-03 | Supabase application strangler — platform repository (owner: Codex) | Waitlist reconciliation accepted. Community, recruitment, property, applicant portal, renter record, member and candidate-booking read shadows plus recruitment/record photo observations are implemented; secure direct-export transformation replaces the rejected managed-import path | `ola/gcp-production-cutover`, PR #66 | Approved source access; clean shadow restore; SQL application, reconciliation and remaining direct call sites | Cloud SQL and GCS adapters are observation-only and explicitly gated. Supabase remains sole writer; production activation, financial, rent and banking authority remain disabled. |

## Integration order

Invitation follow-up: Ola/Codex owns web `ola/partner-invitation-admin` (PR #30,
stacked on #29) and API `ola/partner-invitation-admin` (PR #4, stacked on #3).
Acceptance and super-admin readonly provisioning/revocation are implemented. The
two Supabase migrations are applied and registered on product staging with live
grant, RLS and role-guard verification. Cloud SQL migration 014 and the API
and web deployments are complete. The hosted dual-store runtime matrix passed on
15 September 2026, cleanup completed, and API revision `00020-xtn` restored both
invitation flags to off. Next: review and merge the stacked pull requests before
any separately approved controlled enablement.

Partner locations follow-up: Ola/Codex owns `ola/partner-locations`, PR #27 stacked
on #26. The read-only screen is staging-deployed. API PR #2 passed live
dual-membership HTTP and browser isolation/revocation/rollback. Partner reads are
enabled on API `00016-w9p` after cleanup. Next: governed onboarding/invitations;
no real business memberships have been automatically granted. Financial operations remain off.

```text
WEB-01
  ├─ ID-01 ── API-01 ── API-02 ── RENT-01
  └─ DB-01 ── PARTNER-01 ──────────┘

ID-01 + API-01 ── WALLET-01
Supplier contract ── GIFTCARD-01
All launch gates ── RELEASE-01
```

GCP consolidation follows a separate gated chain:

```text
read-only inventory
  -> shadow Identity Platform / platform Cloud SQL / GCS
  -> identity + schema + object rehearsals
  -> domain-by-domain application seams
  -> one-writer production cutover
  -> reconciliation window and Supabase retirement
```

## Coordination updates

23 September (Rent World recovered): the founder clarified that the requested
full animated version was the later uncommitted WebGL build, not `28802fd`. Its
original source was recovered from local development source maps. A fixed Three.js
scene transforms a rent card into points and then an event ticket across the scroll
chapters, with static and context-loss fallbacks, reduced-motion support and a
manual pause control. Nine focused browser checks pass. Review/release remain
separate.

23 September (typography feedback): the founder identified the rounded/italic
font pairing as the source of the template-like appearance. HOME-01 now uses
one homepage-scoped Archivo system and an editorial rent-to-plans composition.
The four positively reviewed interaction/product features are retained. Added
the requested “£1.20 or £2. Just to book a ticket?” hook without inventing a
competitor comparison. Photo licensing/provenance is checked in. The social
image, backend and release gates are unchanged. Next: founder design review.

23 September: HOME-01 receives the founder-requested premium visual redesign:
official Accqui artwork, ink/cream/green palette, dimensional rewards scene,
pausable/reduced-motion-safe animation, responsive navigation, and an interactive
illustrative ticket with a persistent £0 Accqui booking fee. No animation or 3D
authority was added. Legacy source and live-only event boundaries are unchanged.
Design handoff and verification: `docs/design/homepage-experience-2026-09-23.md`.
The founder explicitly approved production publication on 23 September 2026.
Immutable image `sha256:316c61df…f86ab8d` was candidate-tested and promoted to
Cloud Run production revision `accqui-web-production-00008-628`; accqui.com health,
homepage, Rent Rewards, sign-up and www redirect checks passed.

23 September: public `/events` now lists only service-published, on-sale events
with date, venue, indicative availability, normal ticket price and the £0 Accqui
booking-fee promise. Ticket checkout and points savings require sign-in and return
the member to the selected event. `/rent-rewards` now provides a dedicated live
catalogue surface for authenticated members without exposing offer terms or points
costs publicly. Build `18d184ae-f3b8-4575-ba59-223c14c196c8`, immutable image
`sha256:45aee26a…3d910a`, candidate revision
`accqui-web-production-candidate-00009-px2` and production revision
`accqui-web-production-00009-q58` all passed route, navigation and sign-in hand-off
checks. The homepage edge cache was explicitly revalidated after promotion.

23 September: HOME-01 added the read-only `/v1/public/catalogue` API projection
and public search/filter controls. The projection exposes approved business names,
categories, consumer descriptions, broad outward-postcode areas and live offer
headlines only. Exact addresses/coordinates, opening hours, points economics,
numeric benefits, terms and voucher validity are excluded by an explicit mapper
and tests. Rewards API build `7c10cc43-3ac8-415b-bae3-9081fd7e8421`, image
`sha256:a840bc07…1032b` and revision `accqui-rewards-api-production-00008-zux`
passed no-traffic production-data checks before promotion. Web build
`92f96b18-034d-4064-b413-5f75a3b4071b`, image `sha256:d8618f5f…70462e`,
candidate revision `accqui-web-production-candidate-00010-755` and production
revision `accqui-web-production-00010-6t8` passed public route, honest empty-state
and unknown-event 404 checks. Production data contained zero published partners,
zero offers and zero on-sale events at acceptance.

23 September: HOME-01 completed the operational activation layer without adding
a second publishing path. Rewards administration now shows live, ready and
blocked business totals, explains the publication boundary and leads an operator
from private business creation into the existing governed partner workflow.
Events administration now shows on-sale, draft and remaining-allocation totals,
links to the public listing and gives an empty catalogue one clear first action.
The full 1,573-test suite, TypeScript, scoped lint, candidate routes and production
routes passed. Web build `55290ffc-27e5-4cb0-8e3f-5a23b5fb3683`, image
`sha256:45ffff23…0dae1`, candidate revision
`accqui-web-production-candidate-00011-v67` and production revision
`accqui-web-production-00011-4gp` were accepted; production serves 100% of the
new revision.

23 September: HOME-01 replaced the scaled desktop WebGL treatment on phones
with a portrait composition. Mobile copy now owns the upper viewport and the 3D
card, points and ticket have a clear lower stage; the heading, menu and canvas
fit without horizontal overflow at the accepted 390px viewport. Mobile rendering
uses reduced geometry, six coins, a one-device-pixel ratio and a 30fps cap, with
a branded fallback when WebGL is unavailable. The full 1,573-test suite,
TypeScript, scoped lint, exact mobile browser checks and candidate/public routes
passed. Web build `ff0658a8-d376-4656-84a3-fec99863d498`, image
`sha256:a1244944…7f5df`, candidate revision
`accqui-web-production-candidate-00012-b5l` and production revision
`accqui-web-production-00012-426` were accepted; production serves 100% of the
new revision.

23 September: HOME-01 completed the next mobile discovery pass for public Rent
Rewards and Events. Returning members keep a visible sign-in route on small
screens, join actions lead to the relevant authenticated task, catalogue filters
and cards have touch-sized controls, and event detail actions stack cleanly.
Public reward cards no longer render the offer description: only the approved
headline remains outside authentication, with points cost and complete terms in
the member area. Source `80c19f5`, Cloud Build `40079211-ae2a-4d52-ad79-a0fc3e83ada6`,
candidate `accqui-web-production-candidate-00013-b7r` and production
`accqui-web-production-00013-5wv` passed public route and copy checks. Production
serves 100% of the new revision; financial and Events launch gates are unchanged.

25 September: HOME-01 restored the founder-approved Rent Rewards and Events
design without rebuilding from the stale pre-design branch. Integration source
`6e04257` contains current merged backend `8365ec6` and approved design source
`80c19f5`. Build `67207db0-655a-4b8f-b5fc-3affbc147033`, candidate
`accqui-web-production-candidate-00014-v96` and tagged production revision
`accqui-web-production-approved-0925b` passed public route and approved-copy
checks. Cloud Run directs 100% of production traffic to the restored revision;
previous Events revisions remain tagged only for rollback.

25 September (contrast): HOME-01 keeps the approved composition and strengthens
legibility across the homepage and every customer-facing navigation system.
Opaque on-ink foreground tokens replace scene-dependent translucent text; the
homepage and business headers, mobile drawer, public marketplace, Events,
renter and partner portal navigation now share explicit hover/focus/inactive
contrast states. Source `103bb4f`, build
`0c90cea2-33ed-4b4d-ae1e-59643fb038fb`, candidate
`accqui-web-production-candidate-00015-2ns` and production
`accqui-web-production-contrast-0925` passed route plus desktop/390×844 browser
acceptance. Production traffic is 100% on the contrast revision.

22 September: HOME-01 replaces the public root positioning with Rent Rewards
and Events while preserving `DesignPlay` as unrouted source. Homepage event cards
fail closed: they render only from the configured Events service and never from
preview fixtures. No schema, Rewards authority, payment, auth or deployment
change is included. Next: maintainer design and code review, then separate merge
and release approval. Rollback notes: `docs/architecture/legacy-homepage-2026-09-22.md`.

SEC-01: local audits report zero vulnerabilities across all three dependency
trees; 899 unit tests, six dispatcher tests, lint/type/build and 23 production
request checks pass. Local Chromium launch is sandbox-blocked, but Linux CI run 34707900582
passed the full suite: 121 Playwright tests, one existing skip. Portable npm 10
lockfile verification and all CI gates passed. Next reviewer: maintainer.
Detailed evidence and limitations: `docs/REWARDS_WEB_HANDOFF.md`.
14 September: fetched latest refs and reviewed open PRs #23–30. ID-01 and partner
work have newer unmerged branches; existing rows above describe the WEB-01 base,
not their latest completion status. Events does not overwrite their implementation.
The proposed GCP identity destination needs a successor to ACC-010, preserving
Supabase session continuity during transition. O1/O2/O3 scanner freeze/revocation/
handover proposals remain unapproved. See `docs/architecture/events-ticketing-v1.md`.

14 September (later): Figma design approved. Increment 1a (pure pricing core) is
implemented and verified on `claude/events-ticketing-v1-pricing`, branched from Events
`19f68ce` in an isolated worktree; the original checkout was preserved throughout. Two
dependencies were verified against `accqui-mobile` across all branches and PRs #1–4, not
just `main`: the order-scoped Rewards hold/release/redeem/reverse contract does NOT
exist anywhere (the only reservation is offer-and-voucher-scoped and is not reusable by
Events), while the Supabase-to-Rewards identity bridge DOES exist, unmerged, on
`ola/supabase-rewards-identity` (`b9db817`, PR #1). EVENTS-01 must consume that bridge
and must not change its files without ID-01's agreement. O1/O2/O3 remain unapproved.

14 September (GCP decision): the owner set GCP as the destination for TalentOS databases
and authentication. Events ticketing data is Cloud SQL only — no Events table in Supabase,
no second mutable points balance anywhere. Three contracts are now written and awaiting
review: `architecture/events-cloud-sql.md`, `architecture/events-rewards-points-api.md`
and `architecture/talentos-gcp-migration.md`. None authorizes provisioning, migration or
edits to accqui-mobile. The recommended sequence is: build Events greenfield on Cloud SQL,
merge and deploy the EXISTING identity bridge (accqui-mobile PR #1) rather than writing a
second one, and migrate no existing TalentOS domain as a side effect of Events.

14 September (preview): the customer journey preview is on
`claude/events-ticketing-v1-preview`. The next backend increment targets **local
PostgreSQL**, not Cloud SQL — nothing chargeable is provisioned. The order-scoped Rewards
points API stays owned by `accqui-mobile`; a coordinated implementation proposal is in
`architecture/events-rewards-points-api.md` and no file in that repository has been changed.
Zero-cash orders are an OPEN decision with three options costed in
`architecture/events-cloud-sql.md`; a positive minimum price is respected in all of them.

15 September (PostgreSQL foundation): events, Accqui allocation inventory and audit
history now exist as a real schema in `services/events-ticketing/`, applied to a local
PostgreSQL 16 cluster. Nothing is provisioned in GCP. The blocking dependency for staff
administration is named in code and in TEAM_HANDOFF: `accqui-mobile` PR #1's identity
bridge. The order-scoped Rewards points contract is finalised on the Events side and now
needs the Rewards owner's decision — that is the gate on Events inventory and orders.
Zero-cash policy and O1/O2/O3 remain unresolved.

16 September (Mac run and tickets): the local handoff was run on a real Mac. Setup fixes are on
`claude/events-local-mac-setup`. DEVELOPMENT ticket issuance and My tickets are on
`claude/events-ticketing-v1-tickets`, stacked on it. Stripe is reachable from that Mac,
but test keys are not configured yet, so there is still no Stripe evidence. Surfaced and
NOT fixed: `markPaid` calls Rewards inside its transaction, and `ticketing_worker` lacks
the write grants the worker process uses. Mobile client screens are unchanged.

When a workstream changes state, update its row with:

- owner;
- branch and pull request;
- completed verification;
- new dependency or blocker;
- next reviewer or approval required.

If two workstreams need the same file or schema contract, stop implementation and agree the interface in a small contract PR first.
