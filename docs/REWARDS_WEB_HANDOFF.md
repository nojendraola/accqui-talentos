# Rewards web implementation handoff

## Dependency remediation — 12 September 2026

Base: `feat/rewards-web-v1` at `a811c6a`, reviewed alongside draft PR #23.
Task branch: `fix/rewards-web-dependency-vulnerabilities`.
Review PR: [#24](https://github.com/nojendraola/accqui-talentos/pull/24).
Integrated the subsequent team-context commit `14e4933` without altering its
decisions. This branch name predates that commit's naming convention.

### Boundaries preserved

Users remain free. Cloud SQL Rewards ledger remains the financial source of
truth. AI does not determine balances, eligibility or settlement. Production
financial writes remain disabled pending explicit approval. Every privileged
operation must remain server-authorized and auditable. No database migrations,
production configuration changes, financial writes or deployment were performed.

### Changes

- Next.js and eslint-config-next: 16.2.7 → 16.3.5.
- Sharp: 0.35.0 → 0.35.4; Next now shares the patched copy. Removed obsolete
  handwritten type shims in photo processing and PDF generation because Sharp
  now exports its declarations. Processing behavior is unchanged.
- Vitest: 3.2.7 → 4.1.11 in both application and property AI worker lockfiles.
- Property AI image: install the worker's own build dependencies explicitly.
  Its esbuild import previously relied on Vitest's transitive dependency at the
  root, which the upgrade removes. Both image stages now use the worker lockfile.
- Updated vulnerable transitive PostCSS, Nano ID, Browserslist,
  baseline-browser-mapping, brace-expansion and js-yaml dependencies.
- Dispatcher: scoped `uuid@<11.1.1` override to `^11.1.1`. Its three consumers
  (gaxios, google-gax and teeny-request) only call zero-argument CommonJS `v4()`.
  UUID 11 retains that API. Avoided Google client major upgrades that change
  authentication header handling. Added a lockfile and made its Docker build
  use `npm ci`; reassess the override when upgrading those Google clients.
- CI now audits all three dependency trees, bundles the property AI worker,
  and runs dispatcher dependency regression tests. ESLint ignores generated
  worker bundles and Playwright reports, while continuing to lint source/tests.
- Added Rewards signed-out route and image optimizer Playwright coverage.

### Audit evidence

`npm audit` includes development dependencies; nothing is suppressed.

| Dependency tree | Before | After |
| --- | --- | --- |
| Application | 10 (3 moderate, 6 high, 1 critical) | 0 |
| Property AI worker | 2 moderate | 0 |
| AI dispatcher, freshly resolved | 5 moderate | 0 |

The media processor has no npm dependencies. These are advisory results for the
resolved dependencies on this date, not a claim that all application security
issues have been eliminated.

Primary advisories: [Next.js image optimization](https://github.com/advisories/GHSA-2xp9-vwfh-vxw4),
[Vitest mock redirect traversal](https://github.com/advisories/GHSA-82fw-gwwq-j7x9),
[Sharp codecs](https://github.com/advisories/GHSA-rgj7-g3m4-5g8c),
[UUID buffer bounds](https://github.com/advisories/GHSA-w5hq-g745-h8pq).

### Verification

[CI run 34707900582](https://github.com/nojendraola/accqui-talentos/actions/runs/34707900582)
passed on implementation commit `c321541`: all audits, lint, both TypeScript
checks, 899 unit tests, six dispatcher tests, production build and Playwright
(121 passed, one existing wizard click-through skip). This final handoff update
changes documentation only.

Local runtime: Node 24.11.1 / npm 11.6.2. CI uses Node 20.

Initial CI exposed optional `@emnapi/core` / `@emnapi/runtime` entries missing
from the npm 11-generated lockfile. Refreshed the lock in an empty directory
with CI's npm 10.8.2 and checked clean-install resolution with that version.

- Clean `npm ci` for the application and both workers: passed.
- `npm audit` at root and with `--prefix services/property-ai-worker` and
  `--prefix services/ai-dispatcher`: zero vulnerabilities.
- `npm run lint`: no errors; 19 existing warnings.
- `npx tsc --noEmit` and `npx tsc --noEmit -p tests/e2e/tsconfig.json`: passed.
- `npm run test:unit`: 899 tests across 44 files passed.
- `npm test --prefix services/ai-dispatcher`: six tests passed. They verify
  each consumer's actual UUID resolution, valid v4 generation, and rejection
  of undersized buffers/negative offsets for v3/v5/v6. The original UUID 9.0.1
  silently accepted the tested invalid v3/v5 buffers; the patched copy rejects them.
- `npm run build`: production compilation and generation of 65 static pages
  passed, with existing Edge runtime deprecation/static generation notices.
- `npm run build --prefix services/property-ai-worker`: passed.
- Synthetic Sharp JPEG/WebP/AVIF encode/decode/resize and malformed-input
  rejection: passed. Local dispatcher `GET /health`: passed without credentials.
- `bash scripts/banned-lexicon.sh`: passed.
- Production Playwright selection: 23 request tests passed, seven browser
  tests could not launch Chromium because macOS sandbox Mach port registration
  was denied. The selection was `rewards-security.spec.ts`,
  `auth-redirects.spec.ts`, and `accessibility.spec.ts`.

The production server ran on localhost:3100 with the repository CI placeholder
Supabase values, `REWARDS_FINANCIAL_WRITES_ENABLED=false`, and intentionally
`ACCQUI_REWARDS_DESIGN_PREVIEW=true`. Rewards renter, partner, settlement and
admin redirects still passed, showing the development preview flag cannot open
those routes in production. The local AVIF optimizer check also passed.

An earlier dev-server attempt hit the local watcher limit. Its incomplete
generated route types were moved out of `.next/dev` before the final typecheck.
No source/type checking was disabled. `graphify update .` was attempted but
the CLI is unavailable and no local graph exists.

### Remaining checks and next implementation work

- Browser confirmation is complete on Linux CI, including the new Rewards
  regression spec. The existing unconditional wizard click-through skip remains
  unchanged; it is not coverage provided by this fix.
- Live Supabase/RLS/storage integration tests were not run: they require real
  credentials and create rows/objects. This change does not modify their policies.
- Docker is installed but its daemon is unavailable. The worker image's copy,
  clean-install and bundle sequence was reproduced in an isolated directory;
  the actual Linux image and live Google authentication were not exercised.
- Staging identity bridge, gateway, reconciliation and write approvals remain
  the separate next phase described in `architecture/rewards-web-v1.md`.

### Rollback

Revert this PR through a reviewed follow-up if an upgrade regression is found;
restore manifests and lockfiles together, including worker Docker install steps.
That would reintroduce the recorded vulnerable dependencies, so prefer a patched
forward fix and withhold deployment until verified. Keep financial writes off.
