# Accqui homepage experience

23 September 2026 · HOME-01 · PR #104

## Current revision: typography and editorial hierarchy

The founder liked the dimensional artwork, subtle motion, interactive pricing and
£0 booking-fee message, but rejected the generic appearance—specifically the
Outfit / italic-serif type pairing. The decisions below supersede that pairing
and the first revision's repeated illustrated feature-card layout.

- **One family:** Archivo, variable-weight, self-hosted through Next Font and scoped
  to the homepage. Headings, navigation, body copy, artwork and ticket pricing use
  the same family. No italic serif emphasis or arbitrary display-font switching.
- **Hierarchy:** restrained 500–560 display weights, tighter headline spacing,
  readable 16px body text, short purposeful labels, consistent section alignment.
  Large type is reserved for the opening proposition and the £0 benefit.
- **Positioning:** “Rent paid. Plans made.” connects an existing expense to a
  tangible experience. Eligibility and points—not an invented cashback rate—are
  explained immediately beneath the headline.
- **Art direction:** real licensed nightlife photography leads with the outcome.
  The retained floating card/coins/ticket now sits beside the actual three-step
  explanation. Removed the CSS house/coffee illustrations, ornamental orbits,
  oversized footer slogan and repeated generic benefit panels.
- **Narrative:** emotional outcome → payment/evidence/points process → fee-free
  booking and illustrative price → local rewards → privacy → practical questions.
- **Owner-requested fee copy:** “£1.20 or £2. Just to book a ticket?” leads into
  “Why pay a booking fee?” and “With Accqui, it’s £0.” The numbers are rhetorical
  examples supplied by the owner, not a researched competitor comparison or a
  guaranteed per-order saving. The ticket itself is not advertised as free.
- **Preserved:** official logo; ink, green, cream and mint identity; exact existing
  product/auth routes; interactive example; motion pause/reduced-motion handling;
  native FAQs; live-only catalogue; unrouted old homepage; no backend changes.

Photo provenance and restrictions: `homepage-photography.md`. The photo is
atmosphere, not an Accqui customer testimonial or an event being sold.
The existing social sharing image is intentionally unchanged in this revision.

Current verification: production build passed; 20 targeted browser checks passed
against development and production, including the new Archivo-family check,
photograph loading/positioning and the £1.20/£2 copy. All 1,573 unit tests passed;
application/test type checks, banned-lexicon and diff checks passed. Full lint has
0 errors and the same 24 existing warnings. No new third-party dependency, live
catalogue fixture, production configuration or financial behavior was introduced.

## Earlier revision record

The remainder records the first dimensional-artwork pass and its verification,
before the founder's typography feedback above.

## Direction

The founder requested a premium, established-company presentation with dimensional
artwork and motion. Brick and Bilt inform the clear value proposition and editorial
rhythm; this implementation uses original composition, copy and CSS artwork, not
their logos, assets or product claims.

- Use the supplied Accqui SVG unchanged. The dark identity colour is #0F111E.
- Supporting palette: warm cream #F8F5EE, deep green #26765F, mint #D9F0E7,
  and restrained amber illustration accents. These supporting colours are a design
  choice, not a claim about a separately verified brand guide.
- Pair the existing Outfit and DM Serif Display fonts; do not add font requests.
- Lead with “Your rent. More possibilities.” and explain eligible rent rewards
  immediately. Make “Why pay a booking fee? With Accqui, it’s £0.” the Events hook.
- Give the page a clear sequence: proposition, two benefits, Events, how it works,
  trust, FAQs, join, business partners, legal/footer.

## Interaction and rendering

`HomeExperience.tsx` contains small client islands for the mobile menu, motion
controls, mouse-driven perspective and illustrative ticket switch. The surrounding
page and live Events content remain server rendered.

The card, coins, house, coffee cup and ticket are HTML/CSS perspective artwork.
There is no WebGL canvas, 3D model, autoplay video or new animation dependency.
Pointer updates are frame-scheduled. Offscreen hero animation is paused. Native
Web Animations provide short section reveals, with no hidden-content dependency.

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

- 19 targeted Chromium checks pass: homepage journey and footer, live-only inventory,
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

Review and release remain separate gates. This work does not publish to accqui.com.
