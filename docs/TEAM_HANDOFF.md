# Accqui team handoff

Last updated: 12 September 2026

This file is the durable starting point for developers and coding agents on any computer. GitHub synchronises code; these checked-in documents synchronise context. A chat transcript is useful history, but it is not the source of truth for architecture, ownership or release state.

## Repositories

| Product | Repository | Purpose |
| --- | --- | --- |
| Website and web portals | `nojendraola/accqui-talentos` | `accqui.com`, Supabase web identity, renter web experience, partner portal and admin |
| Mobile and Rewards service | `nojendraola/accqui-mobile` | Expo iOS/Android app and governed Rewards API backed by Cloud SQL |

The web Rewards work is on `feat/rewards-web-v1`, commit `a811c6a`, with draft PR #23. Its Netlify deploy preview is `https://deploy-preview-23--accqui.netlify.app`. Production is unchanged.

## Current state

- Events ticketing v1 is in **design review only**, owned by Codex on isolated
  `dev/codex/events-ticketing-v1`, draft PR #31, based on `14e4933` / WEB-01. Read
  [Events architecture](architecture/events-ticketing-v1.md) before implementation.
  Figma: https://www.figma.com/design/Kyyi4Cv7gAQWO12UHozJEI . No application code,
  migration, deployment or financial enablement is authorized by this increment.
  Explicit design approval is required before application implementation.
  Fresh fetch on 14 September found open identity/partner PRs #25–30; their shared
  identity contracts must be coordinated before overlapping code changes.
  [Design review and verification record](EVENTS_TICKETING_DESIGN_REVIEW.md)
  contains prototype entry points, limitations and the remaining approval decisions.
  Latest Figma feedback applied: official logo assets and Partners-scoped My tickets
  navigation. No application code changed; explicit design approval is still pending.

- Responsive renter, public partner, partner portal and Rewards admin interfaces are implemented.
- Netlify preview, CI build, lint, type checks, 899 unit tests and 114 Playwright tests passed for PR #23.
- Financial actions remain disabled until staging identity, API and reconciliation checks pass.
- `supabase/migrations/0040_rewards_partner_access.sql` is written but not applied.
- The website uses Supabase Auth; the first mobile Rewards API uses Firebase identity. The identity bridge is the next critical integration boundary.
- Cloud SQL remains authoritative for points, offers, journeys, rent awards, redemptions and settlement.

## Start-of-task checklist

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
