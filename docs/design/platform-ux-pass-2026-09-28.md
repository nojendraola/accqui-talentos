# Platform UX pass — 2026-09-28

This pass improves the approved Accqui experience without introducing a new visual direction. Archivo, the ink/paper/mint palette, the official logo, the editorial layout and the purposeful homepage motion remain the system of record.

## Journey findings and decisions

| Journey | Friction found | Implemented response |
| --- | --- | --- |
| Public navigation | Small-screen navigation hid a primary action and relied on a horizontally scrolling link row. | One shared, keyboard-operable mobile menu now exposes Rent Rewards, Events, For businesses, Sign in and Join free. Desktop rhythm is unchanged. |
| Homepage to rewards | One local-rewards CTA interrupted public discovery with an account gate. | Public discovery links now land on the live rewards catalogue. Member-only terms and points costs stay behind sign-in. |
| Rewards discovery | Category and availability controls were presented as one undifferentiated set, with no persistent reset action. | Search, category and availability are separated; search has an explicit clear control; active filters expose Clear all; empty results are announced. |
| Events with no inventory | The closing CTA linked back to the same empty list. | Honest empty-state copy remains, while the next action leads to live Rent Rewards. The event CTA returns automatically when events are on sale. |
| Authentication | Sign-in and sign-up did not explain why the account gate appeared. Passwords could not be checked before submission. | Recognised destinations show a compact continuation note; password visibility controls and native field validation reduce avoidable errors; forgot-password preserves the return destination. |
| Partner portal | Some public links relied on a later redirect and lost the product context. Decorative interface content was noisy to assistive technology. | Portal CTAs explicitly enter destination-aware sign-in; the decorative preview is hidden from the accessibility tree; CTA icons are decorative. |

## Guardrails retained

- Public reward pages show real approved offers, but not member points cost or complete protected terms.
- Empty and unavailable states remain honest; no events, reach, prices or launch dates are fabricated.
- The Accqui booking fee is stated as £0 while the underlying ticket price is still explicit.
- Rent evidence remains private from participating businesses.
- Reduced-motion and existing accessibility behaviour remain intact.

## Follow-up UX work

The next evidence-led pass should use production analytics and support feedback to prioritise: search terms yielding no rewards, mobile menu usage, sign-in completion by destination, event checkout abandonment and partner enquiry completion. This document does not invent baselines or success claims before those measurements exist.

## Production release

- Source: `c77df36`
- Build: `780916b5-b8ad-472b-a195-7a7ffa771fc8`
- Image: `sha256:433d32a6a27cb5a51dcbcb2a7f44bad57e6f8286f825789abf75a1e02052e4c6`
- Cloud Run revision: `accqui-web-production-ux0928`
- Traffic: 100% after candidate and public-route acceptance
- Rollback: previous `accqui-web-production-expiry142` revision retained
