# Accqui homepage experience

23 September 2026 · HOME-01 · PR #104

## Direction

The founder requested a premium, established-company presentation with dimensional
artwork and motion. Brick and Bilt inform the clear value proposition and editorial
rhythm; this implementation uses original composition, copy and CSS artwork, not
their logos, assets or product claims.

- Use the supplied Accqui SVG unchanged. The dark identity colour is #0F111E.
- Supporting palette: warm cream #F8F5EE, deep green #26765F, mint #D9F0E7,
  and restrained amber illustration accents. These supporting colours are a design
  choice, not a claim about a separately verified brand guide.
- Use Archivo for the public Rewards and Events system, with the existing font
  families retained only where an unreworked legacy surface still requires them.
- Lead with “Your rent. More possibilities.” and explain eligible rent rewards
  immediately. Make “Why pay a booking fee? With Accqui, it’s £0.” the Events hook.
- Give the page a clear sequence: proposition, two benefits, Events, how it works,
  trust, FAQs, join, business partners, legal/footer.

## Interaction and rendering

`HomeExperience.tsx` contains the mobile menu, motion controls, short section
reveals and illustrative ticket switch. `RentWorld.tsx` progressively loads the
Three.js renderer from `rent-world-engine.ts`; the surrounding page and live Events
content remain server rendered.

The recovered Rent World scene transforms a dimensional rent card into nine points
coins and then an illustrative event ticket across three scroll chapters. Pointer,
scroll and render updates are frame-scheduled, GPU work stops after the scene fades,
and rendering pauses when the page is hidden. The fallback remains complete when
WebGL is unavailable or the context is lost.

Reduced motion disables the decorative effects; a persistent pause button also
lets visitors stop motion. Keyboard users can open/close navigation, restore
focus with Escape, toggle the ticket illustration and use native FAQ disclosures.
Core content, join links and FAQs remain usable without JavaScript.

## Product truth and preservation

The £24 ticket, 1,000-point / £5 deduction and £19 total are explicitly illustrative,
not an event for sale or a promise of a rent earning rate. Turning points off returns
the example to £24, while the Accqui booking fee remains £0. Real event minimum
cash prices and accepted points are determined by the existing Events journey.

Real homepage event cards continue to come only from the configured Events service;
an absent or unavailable catalogue cannot fall back to preview fixtures. No
financial logic, identity, database, payment, backend or deployment configuration
is changed. `DesignPlay.tsx` remains preserved and unrouted; see
`../architecture/legacy-homepage-2026-09-22.md` for rollback.

The social image uses this release's official local SVG, rather than fetching the
production site's asset (which can still belong to the old release).

## Verification

- 9 focused Rent World Chromium checks pass: scroll chapters, renderer pause,
  reduced motion, WebGL failure and context-loss fallbacks, keyboard pricing,
  mobile navigation and no-JavaScript content. Earlier broader verification covered
  homepage journey and footer, live-only inventory,
  legacy route preservation, FAQs, pricing switch, motion pause, reduced motion,
  mobile keyboard navigation, no-JavaScript content, and axe critical/serious checks.
- Horizontal overflow checks pass at 320, 360, 390, 768, 1024 and 1440 pixels.
- All 1,573 unit tests pass with two workers. An earlier highly parallel run during
  concurrent browser checks timed out in four unchanged tests; the bounded rerun
  passed without changing code or test timeouts.
- Application and E2E TypeScript checks and banned-lexicon scan pass. Full ESLint
  passes with 0 errors and 24 existing warnings, excluding the temporary production
  build directory from source linting.
- Production build passes using the repository's non-secret CI placeholders. The
  initial environment-free build exposed the existing `/record` configuration
  requirement; no production credentials or backend changes were needed.
- All 19 browser checks also pass against the production build. Desktop/mobile
  screenshots and the generated social image were visually inspected; no browser
  page errors were recorded during the capture.

The founder explicitly approved publication to accqui.com on 23 September 2026.
The release preserves all Supabase authority defaults and does not activate live
Events payments, financial writes or unfinished Events inventory.

## Production release

- Cloud Build: `b3cade20-44bf-4e5f-bdd0-4678eac1f17d` (successful).
- Immutable image digest: `sha256:316c61dfed8c34632b229ad9bee96d9a12150334880e4e081fe772b00f86ab8d`.
- Candidate passed health, homepage, Rent Rewards and sign-in smoke checks.
- Production revision: `accqui-web-production-00008-628`, serving 100% of traffic.
- Public checks passed through `https://accqui.com`; `www` continues to redirect
  to the apex domain.
