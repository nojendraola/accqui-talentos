# Partner performance reports — Stream 3

Local implementation only. No release, activation or hosted acceptance is claimed.

## Base and ownership

- Worktree: `/Users/ola/Documents/Codex/2026-09-04/you/work/accqui-sx-partner-reports-20261006`.
- Branch: `codex/six-partner-reports-20261006`.
- Exact unchanged HEAD/base: `12165290c4fc9d3fabf510ad8953157a7b12c9b9` (accepted main, PR #159).
- Ownership read from `outputs/accqui-six-workstreams-2026-10-06.json` in the parent workspace.
- Parent-supplied backend base: `8465c95ae27e2b03df7d7cd64ce925d03c943ee5`; this worker made no backend change or new backend verification claim.
- The saved referral campaign increment `40e9130342dd67af38784bf212cbba3506cf9d1c` was inspected as a retained reference, not recreated or integrated here.

AGENTS, CLAUDE, TEAM_HANDOFF, DECISIONS, WORKSTREAMS and Rewards architecture were read before edits. Relevant Club/integration guidance, installed Next layouts/pages, Server/Client Components and Route Handler documentation were also read. The requested PostgreSQL skill and security privileges/RLS/short-transaction references informed the tenant/read boundary; this stream adds no SQL.

## Reuse and the genuine increment

Existing code already reports partner analytics and Club outcomes. Disabled flags are not missing implementations.

- Analytics implementation `4946845`, retained branch tip `origin/codex/rewards-business-analytics-v1` at `5dee352f682d9e399c477323850a6ef824f8707f`: existing `getPartnerAnalytics` in `partner-workspace.ts`, 1–90-day bounded private read, business-ID binding and aggregate daily output. Current base already updates this reader to the GCP credential/private transport seams; it was not copied from the older Supabase branch.
- Club foundation `f23a9e6`, retained Club tip `bb38845ae7c0735df7ee1060d400cf6ab03392c0`: existing `getClubPartnerSummary`, its strict bounded summary schema, and `ClubPartnerActivity` already distinguish activations, honours, unique/repeat members and optional declared bands. The new report never reads/extrapolates the latest-redemption list.
- Current `getOwnPartnerAccess` and `getPartnerWorkspace` provide the caller's bounded active assignments and exact business workspace. Every report/export calls them again; the selected business must remain active. Existing private readers independently authorize downstream requests.
- Existing `admin-club-workspace.ts` defines the rolling 30-day/count-coherence rules reused for report validation. No admin endpoint or identity is used by the partner report.
- Existing portal shell and official `Logo` (`/accqui-logo.svg`) are retained. Only the report surface gets new animation and print styles.

The new gap filled is a shareable aggregate performance page, source/period/freshness explanations, keyboard-accessible filtering/printing, and a freshly authorized CSV download. No analytics warehouse, member listing or second business authority was added.

## Changed files

1. `src/lib/rewards/partner-reports.ts` — server-only orchestrator, exact-true read gate, business authorization, source/period/count validation and fixed bounded CSV projection.
2. `src/components/rewards/PartnerPerformanceReport.tsx` — aggregate UI, native forms and print action; imports server contracts as types only.
3. `src/app/partners/portal/reports/performance/page.tsx` — dynamic private report page and unauthenticated redirect.
4. `src/app/partners/portal/reports/performance/partner-performance-report.css` — report-only responsive, finite/reduced-motion and scoped print styles.
5. `src/app/partners/portal/reports/performance/download/route.ts` — bounded same-origin native POST export, explicit GET/HEAD refusal and private response headers.
6. `tests/rewards-boundary/partner-performance-report.test.ts` — synthetic reader/page/export boundary tests.
7. `tests/rewards-boundary/partner-performance-report-ui.test.ts` — actual React hydration in offline Chromium plus responsive/keyboard/print checks.
8. This handoff.

Shared catch-all, navigation, auth, config, API gateway/composition, packages, Wallet and other workstreams are untouched. No commit, push, PR, merge, migration, cloud/provider request, email or financial mutation occurred.

## Parent wiring and existing API interfaces

- Page: `/partners/portal/reports/performance?partner=<active-business-uuid>&days=7|30|90` (days defaults to 30).
- Export: native POST to `/partners/portal/reports/performance/download`, URL-encoded `partner` and `days` exactly once each. No client snapshot/counts are accepted. Request body is capped at 1,024 bytes, including chunked/undeclared-length bodies; foreign/missing Origin, cross-site provenance, unknown/duplicate fields and invalid IDs/periods fail closed. GET/HEAD perform no reads.
- Parent navigation seam: add a Reports destination pointing to the page above through the parent-owned `src/app/partners/portal/layout.tsx` link list, gated on the report read selector if desired. Preserve the selected business query in any contextual overview link. This worker did not edit the shared shell/nav/catch-all.
- The inspected `[[...section]]` page only accepts its enumerated single sections. The new two-segment static report and three-segment download routes sort before the optional catch-all in the installed Next router; no catch-all modification is needed.
- New web selector: `REWARDS_PARTNER_REPORTS_ENABLED` must be exactly `"true"`; unset/other strings return paused without reads. Existing `REWARDS_RENTER_CLUB_ENABLED` must also be exactly true. Neither flag was changed on any runtime. Existing business/API read selectors, private transport and session configuration must independently be accepted by the parent.
- Server function: `getPartnerPerformanceReport({ partner?: unknown, days?: unknown })` returns `ready` with a sanitized snapshot and bounded active-business choices, or `disabled | unauthenticated | forbidden | unavailable | invalid`. Explicit foreign/revoked IDs are denied rather than falling back to another business.
- Reused GETs only: `/v1/web/partner-access`, `/v1/web/partners/:id/workspace`, `/v1/web/partners/:id/club/summary`, `/v1/web/partners/:id/analytics?days=N`. No new backend endpoint, parser, SQL or role grant is required by this increment.

Club reports keep the source's rolling 30-day timestamp interval. Discovery uses its distinct inclusive UTC calendar-date interval (7/30/90 days). Changing the discovery filter does not change Club coverage, and editing the filter does not change the export's displayed period before submission/reload. Source periods are never combined. Daily rows are bounded, unique and in range; absent dates are not filled with zeros.

`retrievedAt` is the web server's retrieval-completion time, explicitly not a database snapshot/update timestamp. The sources are independent reads, not an atomic cross-source snapshot. CSV re-reads, so its counts/retrieval time can differ from the previously displayed report. There is no invented freshness SLA or stale-data approval.

CSV contains only business name, fixed source/metric/value, period bounds/basis, provenance and retrieval time. No member/activation/reference IDs, member names, rent evidence or raw spend amount is included. Text fields are quoted with doubled quotes; control line breaks are flattened; formula prefixes after whitespace/Unicode formatting/NFKC normalization receive a leading apostrophe. Existing 90-day/row bounds plus a 256,000-byte output cap stop unbounded exports. All handled success/refusal responses carry private no-store headers; CSV additionally has fixed attachment filename and nosniff. No CORS grant is added.

## Verification

Cached Node 22 and read-only web dependencies were used; no packages were installed or changed. The temporary ignored dependency symlink was used only for local tooling and removed after checks. To repeat the command, provide the same cached dependencies in this worktree. Vitest used `--configLoader runner --no-cache` to avoid writing a config bundle/test cache into the dependency cache.

Commands:

```sh
/opt/homebrew/opt/node@22/bin/node node_modules/vitest/vitest.mjs run --config vitest.rewards.config.ts --configLoader runner --no-cache tests/rewards-boundary/partner-performance-report.test.ts tests/rewards-boundary/partner-performance-report-ui.test.ts tests/rewards-boundary/business-analytics.test.ts tests/rewards-boundary/renter-club-partner.test.ts
```

- Final combined scoped run: all 98 tests across the four files above passed, with no skips.
- Report boundary tests: 70 passed. Authorized readonly business, default-off, foreign/revoked/suspended/closed access, expired session, reader outage, authoritative zeros, cross-business responses, source periods/bounds/count coherence, redacted failure states, per-export reauthorization, body/origin/field controls, formula/quote escaping and UTF-8 export byte limits are covered.
- Existing analytics and Club partner regressions: 18 passed.
- UI checks: 10 passed in the final combined run. Actual React SSR/hydration, 320/390/768/1440px shell layout with no horizontal page overflow, 44px download target, separate linked labels, keyboard focus, reduced motion and scoped print layout/official asset path all passed. Requests are intercepted/blocked; next/link is replaced by a local anchor in this fixture. This is not hosted Next navigation or login acceptance.
- Scoped TypeScript compiler program covering all four changed TS/TSX source files and both test files (plus transitive imports), with existing project compiler settings and `incremental:false/noEmit:true`: passed.
- Scoped ESLint on those same six files: passed.
- Installed Next `getSortedRoutes` confirms report/download precedence over the optional catch-all.
- Whitespace checks for the new files: passed.

Initial Chromium launch failed at the sandbox's Mach-port restriction; scoped local launch permission allowed the same synthetic checks to run. A fixture whitespace assertion was corrected to match validated trimming. Browser checks found and fixed ambiguous select labels. Hydration checks use `renderToString`; `renderToStaticMarkup` is used only for non-hydrated assertions. No skipped browser check is counted as proof. No full suite was run. No actual local PostgreSQL or hosted test was run; synthetic transport/browser proof is distinct from both.

## Genuine remaining gates

Parent must integrate the files, add the shared navigation seam and accept the combined source/routes under the existing launch controls. Activation remains off.

Hosted acceptance must verify the real GCP session/private ingress, exact active business roles/status, two-business isolation, revocation after page load, genuine native-form Origin forwarding and CSV download, disabled/unavailable behavior, source date semantics and rollback on approved runtimes. No current hosted state, login repair or active member/partner data was inspected here.

Existing readers provide aggregate reporting, not an approved arbitrary historical Club date range or a source-generated snapshot timestamp. Those are specific future API seams if the parent requires them. No unbounded history, freshness guarantee, customer acquisition classification, verified spend, sales, revenue, savings, funding or commercial thresholds are invented. Existing merchant terms/publication/funding and broader policy/hosted launch gates remain independently owned; this read-only increment neither changes them nor supplies approval.
