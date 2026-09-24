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

## Rewards and Events discovery release

- Cloud Build: `18d184ae-f3b8-4575-ba59-223c14c196c8` (successful).
- Immutable image digest: `sha256:45aee26a0ab3520e258aa147aa24a9a6e5f9ade23d6ae79ca4a14b4c453d910a`.
- Candidate revision: `accqui-web-production-candidate-00009-px2`.
- Production revision: `accqui-web-production-00009-q58`, serving 100% of traffic.
- Candidate and public checks passed for `/`, `/rent-rewards`, `/events`, homepage
  discovery links and the event-specific sign-in return path.
- The Rewards service still requires authentication for its catalogue. The public
  page therefore does not invent partner data; a separately reviewed sanitised
  public catalogue endpoint is the next dependency for signed-out partner teasers.

## Searchable marketplace release

- The sanitised public Rewards dependency is now live. It excludes exact business
  coordinates and addresses, opening hours, points costs and earning rates,
  numeric benefit fields, complete terms and voucher validity.
- Rent Rewards now starts with public partner/offer discovery and search by name,
  category or broad location area. Events can be searched and filtered by city
  and date, and each event has a public detail route before sign-in.
- Rewards API: build `7c10cc43-3ac8-415b-bae3-9081fd7e8421`, revision
  `accqui-rewards-api-production-00008-zux`.
- Web: build `92f96b18-034d-4064-b413-5f75a3b4071b`, revision
  `accqui-web-production-00010-6t8`.
- Candidate and production HTTPS checks passed. At release, production contained
  no published partners/offers and no on-sale events, so both pages render their
  real empty states until operations publishes content.

## Launch operations release

- The partner administration surface now presents the real publication pipeline:
  live, ready and blocked businesses, one publication queue, and an explicit path
  into private business setup. Existing audited API commands remain the only way
  to publish or hide a business.
- Event administration now presents live and draft counts plus remaining Accqui
  ticket allocation, with direct links to create a private draft and inspect the
  public listing. Existing event lifecycle actions remain authoritative.
- No offer terms, points costs, balances or redemption data moved to the public
  pages. No synthetic partner or event content was added.
- Web build `55290ffc-27e5-4cb0-8e3f-5a23b5fb3683`, candidate revision
  `accqui-web-production-candidate-00011-v67` and production revision
  `accqui-web-production-00011-4gp` passed acceptance on 23 September 2026.

## Mobile 3D composition release

- Phones no longer receive a scaled desktop stage. The copy is constrained to
  the upper viewport and the animated reward card, points and ticket occupy a
  deliberate lower portrait stage with a faster fade from copy to object.
- The mobile renderer uses simplified bevels, lower radial geometry, six rather
  than nine coins, a capped pixel ratio and 30fps motion. Desktop quality remains
  unchanged.
- The no-WebGL fallback now uses the same lower mobile stage, safe-area offsets
  and Accqui brand treatment instead of appearing underneath the copy.
- Exact 390×844 browser acceptance confirmed zero horizontal overflow, an
  in-bounds headline and menu, an active canvas and all three scene transitions.
- Web build `ff0658a8-d376-4656-84a3-fec99863d498`, candidate revision
  `accqui-web-production-candidate-00012-b5l` and production revision
  `accqui-web-production-00012-426` passed acceptance on 23 September 2026.

## Mobile discovery release

- The Rent Rewards and Events pages now preserve the signed-in entry point on
  narrow screens, use full-width intent CTAs and provide larger touch targets
  across filters, cards, event details and the footer.
- Rent Rewards sign-in now returns members to discovery and sign-up continues
  directly to rent evidence. Public cards show only the approved offer headline;
  points cost and complete terms remain inside the authenticated member area.
- Events now exposes an immediate route to the member's tickets alongside the
  public catalogue. Its £0 booking-fee comparison remains visible on mobile.
- Exact source `80c19f5` produced Cloud Build
  `40079211-ae2a-4d52-ad79-a0fc3e83ada6` and immutable image
  `sha256:145564b187ac2d2da324915de263ffc7359c0ab8b51472d3cdcdf34e7db898e1`.
  Candidate revision `accqui-web-production-candidate-00013-b7r` and production
  revision `accqui-web-production-00013-5wv` passed `/`, `/rent-rewards`,
  `/events` and `/auth/signin` HTTPS checks on 23 September 2026.

## Approved design restoration — 25 September 2026

- The approved frontend was rebuilt from integration source `6e04257`, which
  contains both current merged backend `8365ec6` and approved design source
  `80c19f5`.
- Cloud Build `67207db0-655a-4b8f-b5fc-3affbc147033` produced immutable image
  `sha256:ddb3a4274bbff592dddb09a9c3c638ad46d4a625908403811b3522e03d9d1f02`.
- Candidate revision `accqui-web-production-candidate-00014-v96` passed the
  public homepage, Rent Rewards, Events, sign-in, sign-up, business and partner
  portal route checks.
- Tagged production revision `accqui-web-production-approved-0925b` passed the
  same direct checks and now receives 100% of Cloud Run production traffic.
  The previous Events revisions remain tagged for rollback and receive no
  untagged production traffic.

## Navigation and homepage contrast release — 25 September 2026

- The approved design remains unchanged. Dark-surface navigation and secondary
  homepage copy now use opaque Accqui foreground tokens instead of translucent
  white, so legibility no longer depends on the active 3D frame.
- The homepage header and mobile drawer use a stable ink surface with stronger
  separators. Public marketplace, Events, business, renter and partner portal
  navigation received matching hover, focus and inactive-state contrast fixes.
- Browser acceptance passed at desktop and `390×844`; the homepage navigation,
  body copy, assurance copy, chapter metadata and mobile drawer all resolved to
  the expected high-contrast colours.
- Source `103bb4f` produced Cloud Build
  `0c90cea2-33ed-4b4d-ae1e-59643fb038fb` and immutable image
  `sha256:8b4b79c14dc38cf718ca8746355cf39f8c299ac7665630c9a4e0e6c676176701`.
  Candidate revision `accqui-web-production-candidate-00015-2ns` and tagged
  production revision `accqui-web-production-contrast-0925` passed public route
  checks. Production now directs 100% of traffic to the contrast revision.
