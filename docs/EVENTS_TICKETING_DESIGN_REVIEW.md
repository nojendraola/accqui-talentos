# Events ticketing v1 — design review

Status: **Figma design APPROVED by the Accqui product owner on 14 September 2026.** Approval
covers the visual design recorded in `docs/design/events-ticketing-v1-figma.json`
and nothing else: no deployment, migration, live payment, production financial
write or merge is authorized by it, and the O1/O2/O3 offline operating policies
below remain pending separate confirmation. Figma stays editable, so a later
design edit is outside this approval.

Application implementation has begun under separately authorized, bounded
increments. The first is the pure pricing core (see "Implementation progress").

## Review revision — official logo and navigation scope

User feedback applied: use the official Accqui logo and show the My tickets
shortcut only inside Partners and its Events/booking/ticket journey. It must not
appear on the homepage or unrelated pages, even after a prior visit to Partners.
This is route/context scope, not a persistent browser-wide "has visited Partners" flag.

- Replaced text approximations on every screen with the original
  `public/logo-lockup-ink.png` / `public/logo-lockup-paper.png` assets used by
  `src/components/ui/Logo.tsx`, preserving the 965:268 aspect ratio.
- Made the Partners header shortcut a distinct 44px clickable prototype target.
- Removed the shortcut from general sign-in and email headers; staff/scanner
  headers remain scoped to their own workspaces.
- Added a [global navigation reference](https://www.figma.com/proto/Kyyi4Cv7gAQWO12UHozJEI?node-id=33-465&starting-point-node-id=33%3A465).
  Enter Partners to reveal My tickets; click the official logo to return to the
  global reference without that shortcut. This reference is not a homepage redesign.
- Verified 65 official logo placements, 65 review frames and 227 navigation
  actions. No missing image fills, invalid destinations or ticket shortcuts in
  excluded headers. Partners and global navigation were visually inspected.

The counts below describe the initial review; the checked-in Figma inventory
now reflects this revision. Application implementation remains gated.

[Draft PR #31](https://github.com/nojendraola/accqui-talentos/pull/31) targets
`feat/rewards-web-v1`. Initial design/contract commit: `850bbc0`.

- [Figma designs](https://www.figma.com/design/Kyyi4Cv7gAQWO12UHozJEI)
- [Clickable prototype: start here](https://www.figma.com/proto/Kyyi4Cv7gAQWO12UHozJEI?node-id=3-2&starting-point-node-id=3%3A2)
- [Customer phone flow](https://www.figma.com/proto/Kyyi4Cv7gAQWO12UHozJEI?node-id=4-2&starting-point-node-id=4%3A2)
- [Customer desktop flow](https://www.figma.com/proto/Kyyi4Cv7gAQWO12UHozJEI?node-id=9-284&starting-point-node-id=9%3A284)
- [Staff desktop flow](https://www.figma.com/proto/Kyyi4Cv7gAQWO12UHozJEI?node-id=10-324&starting-point-node-id=10%3A324)
- [Scanner phone flow](https://www.figma.com/proto/Kyyi4Cv7gAQWO12UHozJEI?node-id=12-573&starting-point-node-id=12%3A573)

Created in the Accqui owner's private Figma team. Use the connected Figma account to view the private draft; no public access or extra collaborators were added.

## Review scope

54 phone screen/state frames, 9 desktop layouts and one review cover. 131 linked navigation actions, 3 reusable components and shared Accqui colors. Outfit matches the Rewards stylesheet. Mobile frames are 390 × 844 with vertical scrolling; desktop frames are 1440 wide.

Customer: Partners, Events, event facts/entry terms, quantity choices 1/2/3, maximum and reduced points, test checkout, payment pending, confirmation, individual/grouped QR tickets and email. Staff: event metadata/prices/allocation/sales window, saved/audit state, order lookup, delivery retry, refund/recovery, scanner preparation and authorization/validation errors. Scanner: staff sign-in, installation/preparation, offline-ready, scan/admit/repeat/reject, manual lookup, storage failure, reconnect conflicts and controlled handover. Grouped error-state boards summarize several exceptional outcomes for this first review.

This is a scripted Figma prototype, not running application code. Buttons navigate fixed examples; fields and Stripe areas are design representations. QR images encode distinct demo references and explicitly say NOT VALID FOR ENTRY; they are not signed production credentials. Actual scanning, authentication, storage, payment, email and service integrations are not implemented or tested here.

## Decisions needed

1. ~~Explicit approval of the Figma designs.~~ **RESOLVED 14 September 2026 —
   approved.** Approval did not authorize deployment or merging to main.
2. O1: close sales and resolve outstanding payments before offline preparation; proposed maximum pack age 24 hours and expiry event end + 2 hours (requires event end input).
3. O2: after preparation, refund/cancellation revocations wait for scanner refresh/acknowledgement, or admission is stopped operationally for urgent changes. An unreachable phone cannot learn revocations.
4. O3: handover requires old-device synchronization, surrender and physical removal from the door. An unreachable old device blocks a replacement offline authority.
5. Review the proposed Identity Platform transition with ID-01, preserving existing Supabase account/session flows. Rewards hold lifetime/API and keyless service ingress require contract agreement before code changes.

## Verification for this increment

- Read required repository guidance and architecture; fetched all branches with pruning.
- Verified open PR #23 and inspected newer PR #25–30 branches before choosing WEB-01 base at 14e4933.
- Created isolated dev/codex/events-ticketing-v1 worktree; original checkout preserved.
- Figma structural audit: 64 top-level frames, 735 text nodes, 131 navigation actions; no invalid destinations, font mismatches, zero-sized text or horizontal text overflow.
- Visually inspected the review cover, phone price calculation, ticket QR, scanner ready screen and desktop event details. Fixed Figma text resize behavior and invalid self-navigation.
- Browser prototype URL reaches Figma's sign-in screen in the unauthenticated in-app browser. End-to-end browser click-through is therefore NOT claimed; native Figma reactions and entry points were inspected successfully.
- git diff --check passes. Only documentation/design metadata is changed.
- Lint, application/test TypeScript, unit tests, production build, Playwright, real-phone tests and dependency audits are deferred until the approved implementation increments. They were not run for this documentation-only change and no inherited results are presented as current evidence.
- No application code, migration, deployment, real payment, email send, production financial write or merge performed.

## Clickable artifact approval — 15 September 2026

The Accqui product owner reviewed a clickable walkthrough of the customer journey and
**approved the customer visuals and interactions**, describing them as simple and
intuitive.

- Artifact: <https://claude.ai/artifact/X3tGjXLG7NnC5zfQVxHF5s> ("Accqui Events Walkthrough")
- Scope approved: the Partners area entry point, Events listing, event detail, quantity
  and points selection, the checkout summary with no booking fee, the sample confirmation
  and My tickets — at desktop and phone widths.
- Recorded by role, not by a name inferred from a connected account.

**Explicitly NOT approved by it:** simulated financial behaviour, production deployment,
data or user migration, and merging. The artifact is a **design reference**. The
repository remains the source of application code, and `tests/e2e/events-journey.spec.ts`
is what holds the running application to the approved behaviour.

## Implementation progress

**Increment 1a — pure pricing core (this change).** `src/lib/events/pricing.ts`
implements the deterministic money/points arithmetic from the architecture
contract: the discount formula, the 2-points-per-penny floor rule, the
by-ordinal remainder distribution, safe-integer validation without coercion, and
`reconcileQuote()`, which re-derives every total from the lines and refuses a
quote that does not add up.

It performs NO I/O. It reads no environment, opens no connection and calls no
Rewards or Stripe API. It is not authority for a balance: `availablePoints` is a
figure the caller must have obtained from the authoritative Rewards ledger. The
quote it returns is a proposal that must be re-validated server-side against
inventory and the live balance before any money moves. (There is no per-account limit
since 16 September 2026.)

Verified in an isolated worktree at Events commit `19f68ce`:
`npm run lint`, `npx tsc --noEmit`, `npm run test:unit`, `npm run build`. The new
suite is 103 tests. Test strength was checked by mutation rather than asserted:
replacing `Math.floor` with `Math.round`, moving the remainder penny to the last
tickets, removing the price-floor cap, and stubbing `reconcileQuote()` to return
no problems each produced failures (7, 3, 10 and 10 tests respectively), and the
module was restored byte-identical afterwards.

NOT covered by unit tests, and not claimed: database concurrency, allocation and
member-limit enforcement, authorization, Stripe or Rewards behaviour, and every
offline scanner property. Those need a real PostgreSQL, staging providers and
physical devices.

Still not built: schema, state machines, routes, gateway, UI, identity bridge,
Stripe, email, scanner.

## Next implementation and rollback

Command record for this increment:

| Command / action | Result |
| --- | --- |
| `git fetch --all --prune` | Passed after granting network access; latest branches inspected. |
| GitHub connector search for open PRs | #23–30 open; WEB-01 remains the documented base. |
| `gh pr list ...` | CLI not authenticated; used the connected GitHub tool instead. |
| `git worktree add -b dev/codex/events-ticketing-v1 <isolated path> origin/feat/rewards-web-v1` | Passed; base `14e4933`. |
| `git diff --check` | Passed. |
| `python3 -m json.tool docs/design/events-ticketing-v1-figma.json` | Passed. |
| `git commit` and `git push -u origin dev/codex/events-ticketing-v1` | Passed; `850bbc0` pushed. |
| GitHub connector create draft PR | Passed; #31, target `feat/rewards-web-v1`. |

The temporary design QR generator used qrcode 8.2 in a separate work-directory
virtual environment. No application dependency manifest or lockfile was modified.

See [architecture and contracts](architecture/events-ticketing-v1.md) for states, proposed APIs, failure handling, identity migration/rollback and verification matrix. Coordinate shared boundaries with ID-01 before edits. Keep all production gates closed. This review increment rolls back by reverting its documentation commit; Figma remains an editable review artifact. Future booking rollback must continue reconciliation/refund processing for existing commitments.
