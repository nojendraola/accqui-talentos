# CI stabilisation — 2026-08-13

Branch `property-ai-move-in` (PR #1). Goal: make the existing test suite
accurately reflect the shipped product. No AI work, no homepage redesign, no new
features.

---

## The fact that decided almost every classification

`src/app/page.tsx` renders `<WaitlistLanding />`. Its own comment says it:

> The site root is the renting-reviews waitlist landing. The full editorial
> marketing homepage moved to `/home`.

`src/app/home/page.tsx` renders `DesignPlay`. Every selector the failing tests
were reaching for — `header.play-hero`, `.play-skip`, `#hero-content`,
`.play-nav`, `.cm-footer`, "Sign in to your portal" — exists there and only
there. So those tests were describing the marketing homepage while pointing at
a route that no longer hosts it: **stale tests, not application defects.**

Per requirement 3, they were retargeted at `/home`. No removed UI was put back.

Nine of the eleven failures were of this kind, and they were failing on `main`
before this branch existed — the last three CI runs on `main` (`4b342c1`,
`c56e639`, `682887b`) all failed.

---

## Baseline: 12 failing Playwright tests (11 local, 1 CI-only)

Measured locally after installing the Chromium binaries (the earlier run in this
session produced `browserType.launch: Executable doesn't exist` for every test,
so it was not usable evidence). The 12th failure appears only under CI's env and
is covered in §3 below — a local run cannot see it, which is exactly why it had
survived.

| # | Test | Diagnosis |
|---|---|---|
| 1 | `accessibility.spec.ts:106` homepage axe | **Application defect** (contrast) |
| 2 | `auth-flow.spec.ts:13` homepage loads | Stale test |
| 3 | `auth-flow.spec.ts:20` Sign-in link in nav | Stale test (×2 reasons) |
| 4 | `auth-flow.spec.ts:32` clicking Sign in | Stale test (×2 reasons) |
| 5 | `auth-flow.spec.ts:79` skip-link → `#hero-content` | Stale test |
| 6 | `brand-consistency.spec.ts:169` `.cm-footer__copy` | Stale test |
| 7 | `navigation-and-footer.spec.ts:17` brand link | Stale test |
| 8 | `navigation-and-footer.spec.ts:26` "Help build Accqui" | Stale test (UI removed) |
| 9 | `navigation-and-footer.spec.ts:36` hash anchors | Stale test (anchor removed) |
| 10 | `navigation-and-footer.spec.ts:49` footer Contact | Stale test |
| 11 | `navigation-and-footer.spec.ts:102` `/beta` sign-in href | Stale test |
| 12 | `error-states.spec.ts:45` forgot-password enumeration safety | **CI environment defect** (§3) |

---

## 1. Application defect fixed — `src/app/designs/play/waitlist.css`

axe reported three `color-contrast` nodes at `serious`, all on the waitlist
landing. All three are genuine: the text is below WCAG AA in the settled,
reduced-motion state, which is what a user actually sees.

| Element | Before | After |
|---|---|---|
| `.hero-note` ("Anonymous · 2 minutes") | `#918c82` on `#f6f6f8` — **3.09:1** | `#726e66` — **4.79:1** |
| footer `© 2026 Accqui · Listening first.` | `#918c82` on `#f6f6f8` — **3.09:1** | `#726e66` — **4.79:1** |
| `.flow-step.ticket` ("🎫 8% to your entry") | `#f5a623` on `#ffffff` — **2.02:1** | `#8a5a00` — **5.93:1** |

Two changes, both scoped inside `.wl`:

- **`--muted-2` overridden to `#726e66` within `.wl`.** The two grey findings
  share one token, and so do seven more captions and hints on the flow's later
  screens that axe never reached. Fixing the token fixes the cause; patching two
  rules would have left the same defect waiting downstream. Scoping it to `.wl`
  means `/home` keeps Play's original scale — a global token edit would have
  been a homepage redesign, which was out of bounds.
- **New `--gold-ink: #8a5a00`, applied only to `.flow-step.ticket`.** `--gold`
  stays `#f5a623` because it is also the star fill and the progress-bar
  gradient; those are graphics, not text, and darkening them would be a
  redesign rather than an accessibility fix.

No axe rule was disabled, no severity threshold was lowered, and no node was
excluded. The audit is unchanged; the page is.

`/home` was deliberately **not** added to the axe route list. It is a real
coverage gap now that the marketing homepage lives at its own URL, but the
editorial hero shares the design language that produced these findings, so
auditing it would almost certainly mean changing marketing-homepage colours.
That is the redesign this milestone was told not to do. Flagged, not silently
decided.

## 2. Stale tests updated

### `tests/e2e/auth-flow.spec.ts`

| Test | Change | Why |
|---|---|---|
| "marketing homepage loads" | `/` → `/home` | `header.play-hero` belongs to `DesignPlay`, which is at `/home`. |
| `"Sign in" link exists in the marketing homepage nav` | `/` → `/home`; expected href `/auth/signin` → `/join#signin` | Two independent drifts. The link is on `/home`; and `NAV.signIn.href` became `/join#signin` in commit `6b54182` ("Turn /join into a Careers hub") — the hub is the site's front door now. The test's original point, that this is not the legacy bare `/portal` bounce, still holds. |
| "a returning applicant can reach /auth/signin from the marketing homepage" (was "clicking the homepage Sign in goes to /auth/signin") | `/` → `/home`; now walks two hops | The shipped journey is `/home` → `/join#signin` → "Sign in to check your application" → `/auth/signin`. Asserting a direct jump would assert a product that no longer exists; asserting only the first hop would stop short of proving the sign-in form is reachable. |
| "marketing homepage skip-link targets the hero" | `/` → `/home` | `DesignPlay` owns the `.play-skip` element and the `#hero-content` target. |

The two `/auth/signin` tests in this file (`aria-invalid` on invalid email, and
`noValidate` on the form) were untouched — they never referenced the homepage
and they passed throughout.

### `tests/e2e/navigation-and-footer.spec.ts`

| Test | Change | Why |
|---|---|---|
| "brand link reads as Accqui and returns to the site root" | `/` → `/home` | The `aria-label="Accqui home"` brand lives in `HeroPlay`'s sticky nav. `href="/"` is unchanged and still asserted. |
| `primary nav CTA "Open roles" links to /join` (was `"Help build Accqui"`) | `/` → `/home`; label `Help build Accqui` → `Open roles`; scoped to `.play-nav` | **Referenced UI that no longer exists.** `BUILD` in `landingContent.ts` — the section that carried "Help build Accqui" — is exported but never rendered: `ClosingMovement` composes Manifesto, Owe, Founder and Footer only. Rather than reintroduce the section to satisfy the test, the assertion now pins what ships: `NAV.cta` = "Open roles" → `/join`, the same contributor destination. The dead `BUILD` export is flagged separately as a content decision. |
| "hash anchors target existing DOM ids" | `/` → `/home`; ids `philosophy, product, how, join` → `why, product, how` | `#join` does not exist anywhere in `src/` — the contributor door is the `/join` **route** now, not an on-page section. The anchors `NAV.links` and the footer Explore column actually ship are `#why`, `#product`, `#how`; `philosophy` still exists as an id but nothing links to it, so asserting it proved nothing. |
| "Company column Contact = mailto:hello@accqui.com" | `/` → `/home` | The `FOOTER.columns` footer is `ClosingMovement`'s. |
| "Company column Privacy → /privacy" | `/` → `/home` | Was **passing by accident** against the waitlist landing's own small footer, which happens to have a Privacy link. Moved with its describe block so the coverage is honest about which footer it checks. |
| "Privacy link actually lands on /privacy" | `/` → `/home` | Same as above. |
| `/beta` signed-out PublicNav sign-in href | expected `/auth/signin` → `/join#signin` | `PublicNav`'s `signInHref` default changed in commit `6b54182`, and `landingContent.ts` agrees. The contract this test exists to hold — a signed-out visitor is offered **Sign in**, not **Portal** — is unchanged and still asserted. |

### `tests/e2e/brand-consistency.spec.ts`

| Test | Change | Why |
|---|---|---|
| `.cm-footer__copy` uses `rgba(247, 246, 243, 0.55)` | `/` → `/home` | `.cm-footer` is rendered by `ClosingMovement`. On `/` the selector matched nothing, so `getComputedStyle` returned `null`. |

**No application code was changed to satisfy any of these.** The only source
change in this milestone is the contrast fix above.

Also carried in from earlier in this milestone: commit `b7f0284` fixed a
**critical** axe violation on the waitlist chips — `aria-checked` on plain
`<button>` elements is invalid ARIA. Both chip groups now use
`role="radio"` inside `role="radiogroup"`, matching the star-rating pattern
already in that file. That was an application defect, and the fix is in the
application.

---

## 3. Local pipeline results

| Step | Command | Result |
|---|---|---|
| ESLint | `npm run lint` | **PASS** — 0 errors, 175 pre-existing warnings |
| Banned lexicon | `bash scripts/banned-lexicon.sh` | **PASS** (exit 0, verified) |
| Typecheck (app) | `npx tsc --noEmit` | **PASS** |
| Typecheck (e2e) | `npx tsc --noEmit -p tests/e2e/tsconfig.json` | **PASS** |
| Build | `npm run build` | **PASS** |
| Unit | `npm run test:unit` | **PASS** — 634 passed, 23 files, 0 skipped |
| Playwright + axe | `npx playwright test` | **PASS** — 104 passed, 2 skipped, 0 failed |
| Playwright under CI env | same, with the workflow's env vars | **PASS** — 104 passed, 2 skipped, 0 failed |
| Integration | `npx vitest run --config vitest.integration.config.ts` | **PARTIAL** — 99 passed, 17 failed, 9 skipped (see below) |

CI (`.github/workflows/playwright.yml`) gates on the first seven of these. It
does **not** run vitest at all — neither unit nor integration.

### The 12th failure: a CI placeholder that was a DNS hole

`error-states.spec.ts:45` ("any email returns the same enumeration-safe
success") failed in CI on every run and passed on every local run. Neither the
test nor the application was wrong — the CI environment could not reach the code
path the test describes.

`requestPasswordResetAction` (`src/app/auth/actions.ts`) is enumeration-safe
because a **non-OK HTTP response** from Supabase becomes the generic reply:

```ts
if (!resp.ok) {                                   // Supabase 404s an unknown address
  return { ok: true, message: "If that email is registered, …" };
}
…
} catch (err) {                                   // transport died; nothing was attempted
  return { ok: false, message: "Something went wrong. Please try again." };
}
```

Both branches are correct. An unknown address must look identical to a known
one; a network failure must not be dressed up as success, because no email was
sent. Locally the server log shows the intended path exactly:
`[auth] recovery generate failed: 404 user_not_found`.

CI set `NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co"`, which is
**NXDOMAIN** — verified: `curl` returns `Could not resolve host`, `nslookup`
returns `NXDOMAIN`. So in CI the `fetch` threw before any HTTP status existed,
the `catch` branch ran, and the success card the test waits for was never
rendered. The workflow's own comment — "None of the test routes touch real
Supabase" — was false for this route.

**Fix: the placeholder, not the test.** `NEXT_PUBLIC_SUPABASE_URL` is now
`https://example.com` — IANA-operated, reserved by RFC 2606, and it 404s every
unknown path. The action therefore takes the `!resp.ok` branch, which is the
same branch a genuinely unknown address takes in production, and the test
exercises the security property it was written for.

Deliberately **not** done: rewriting the assertion to accept the error state.
That would have reported green on a code path the test never entered — the same
mistake as widening the axe severity threshold, and worse for being a security
test.

Verified by reproducing CI locally with the workflow's exact env vars:

| `NEXT_PUBLIC_SUPABASE_URL` | Result |
|---|---|
| `https://example.supabase.co` (before) | 1 failed, 103 passed, 2 skipped — the exact CI failure |
| `https://example.com` (after) | **0 failed, 104 passed, 2 skipped** |

### Skipped tests, and the documented reason for each

| Test | Reason (all pre-existing, all documented in-code) |
|---|---|
| `community-signin.spec.ts:25` `/community/[postId]` `?next=` | Needs a seeded community post fixture or a test-mode preview route. The static-route sibling test covers the `?next=` contract. |
| `wizard-resilience.spec.ts:57` SingleSelectField chip click | The field first appears at wizard Step 4; reaching it needs Steps 1–3 filled with valid data. The CSS-rule test above it is a tighter regression for the actual bug (a missing selector, not an ARIA fault). |
| `gemini-provider.test.ts` (9 tests) | `describe.skipIf(!RUN)` — live Vertex calls that cost real money. Opt-in by design. |

### The 17 integration failures — environment, not code

All 17 are in `tests/integration/media-processing-callback.test.ts` and all
cascade from one root cause:

```
Command failed: gcloud auth print-identity-token
  --impersonate-service-account=accqui-media-dispatcher@theta-ember-502723-q0.iam.gserviceaccount.com
ERROR: Reauthentication failed. cannot prompt during non-interactive execution.
```

That file dispatches through the **real** private Cloud Run media worker using a
developer's own gcloud identity token (the 0033 dev-dispatch path). The local
gcloud session needs interactive reauthentication, which cannot happen in a
non-interactive run. With no worker call, no derivatives are uploaded, so
`posterFacts` is `undefined` and every downstream assertion in the file fails.

- It is a **credential prerequisite**, not a defect: `gcloud auth login`, then
  re-run, and the file exercises the live worker as designed.
- It is **unrelated to this branch**: the only source change here is
  `waitlist.css`. Media processing (0033) is untouched.
- It is **not a merge gate**: CI does not run integration tests.

The other five integration files pass in full against live Supabase and Storage:
`property-ai` (29), `video-storage` (30), `findings`, `ai-remote-execution`,
`derivative-access`. These create real database rows and real Storage objects
and clean up in `finally` — a `[cleanup]` line at the end of each file confirms
zero rows and zero objects remaining.

---

## 4. Merge

All three gates met before merging:

| Gate | Evidence |
|---|---|
| CI green | run `31698757607` at `0bc3a64` — **success** (was `failure` at `171c1e1` and on the three runs before that) |
| Netlify preview green | `netlify/accqui/deploy-preview` **pass** — `https://deploy-preview-1--accqui.netlify.app`, "Deploy Preview ready!" |
| No regression | preview smoke: `/` `/home` `/auth/forgot` `/join` all **200**; `POST /api/internal/property-ai-dispatch/pull` without a secret → **401** (fails closed) |

PR #1 merged into `main` at 2026-08-13T12:16:43Z as merge commit `63bf862`.
CI on `main` at `63bf862`: run `31699280671` — **success**. `main`'s previous
three runs (`4b342c1`, `c56e639`, `682887b`) were all failures, so this is the
first green `main` in four runs.

---

## 5. Production verification

Production is `https://accqui.com` (Netlify project `accqui`).

| # | Check | Result |
|---|---|---|
| 1 | Production deploy | **VERIFIED** — Netlify production deploy of `63bf8625` in state `ready` (2026-08-13T12:16:45Z) |
| 2 | Pull endpoint exists | **VERIFIED** — see below |
| 3 | Dispatcher reaches production | **NOT VERIFIED** — blocked, see below |
| 4 | Scheduler succeeds | **NOT VERIFIED** — blocked, see below |

### Endpoints verified on production

| Endpoint | Method | Result | What it proves |
|---|---|---|---|
| `/api/internal/property-ai-dispatch/pull` | POST, no secret | **401** | Route is deployed (a missing route is 404) and rejects an unauthenticated caller — fails closed |
| `/api/internal/property-ai-dispatch/failure` | POST, no secret | **401** | Same, for the failure-report half of the pull contract |
| `https://accqui-ai-dispatcher-…run.app/health` | GET, no identity | **403** | The Cloud Run dispatcher is deployed and **still private** — no Google identity, no entry |
| `/` | GET | 200 | |
| `/home` | GET | 200 | |
| `/join` | GET | 200 | |
| `/auth/forgot` | GET | 200 | |
| `/community` | GET | 200 | |
| `/story` | GET | 200 | |

The contrast fix is confirmed live, not merely merged. Production CSS chunk
`3czoys-us95hq.css` carries `--gold-ink:#8a5a00` and the `.wl`-scoped
`--muted-2:#726e66`, while chunk `2hz8hp41k8ers.css` still carries Play's base
`--muted-2:#918c82` — which is the containment the fix was designed for:
the waitlist landing changed, `/home` did not.

And axe was re-run **against production**, not just the dev server:

```
PLAYWRIGHT_BASE_URL=https://accqui.com npx playwright test tests/e2e/accessibility.spec.ts
  5 passed
```

### What could not be verified, and why

Checks 3 and 4 both need a Google identity, and the local gcloud session has
expired:

```
ERROR: (gcloud.run.services.list) There was a problem refreshing your current
auth tokens: Reauthentication failed. cannot prompt during non-interactive
execution.  Please run: $ gcloud auth login
```

`gcloud auth login` is an interactive browser flow. It cannot be completed from
a non-interactive session, and it is a credential step that belongs to the
account holder rather than to an agent. The same expiry is what fails the 17
media-processing integration tests in §3.

What IS established without it: the dispatcher exists, is private (403), and the
endpoint it pulls from is live and correctly refusing unauthenticated callers.
What is NOT established: that a real scheduler tick completed the round trip
today.

To finish checks 3 and 4, run:

```bash
gcloud auth login
```

then:

```bash
gcloud scheduler jobs describe accqui-ai-dispatch --location=europe-west2 --format="value(status,lastAttemptTime)"
```

```bash
curl -X POST -H "Authorization: Bearer $(gcloud auth print-identity-token --audiences=https://accqui-ai-dispatcher-471321927400.europe-west2.run.app)" https://accqui-ai-dispatcher-471321927400.europe-west2.run.app/tick
```

A healthy tick returns `{"ok":true,"pulled":0,"dispatched":0}` on an empty queue
and **502 with a `pullStatus`** if it cannot reach Accqui — that distinction is
the whole point of the change in `services/ai-dispatcher/src/index.js`, and it
is what makes check 3 answerable at all.

---

## Verdict

| Requirement | Result |
|---|---|
| 1 — investigate every failing test | **PASS** — 12 failures, each classified from its actual failure text |
| 2 — fix one of app OR test, never both | **PASS** — 11 stale tests retargeted, 1 app defect fixed in CSS, 1 CI placeholder fixed; no failure was "fixed" on both sides |
| 3 — removed UI is not reintroduced | **PASS** — `BUILD` / "Help build Accqui" and the `#join` anchor stayed removed; the tests moved to what ships |
| 4 — fix genuine a11y, validate with Playwright + axe | **PASS** — 3 serious contrast nodes fixed at the token; axe green locally, under CI env, and against production |
| 5 — full pipeline locally | **PARTIAL** — lint, banned-lexicon, tsc ×2, build, Playwright+axe and unit all PASS. **Integration is 99 passed / 17 failed / 9 skipped**: the 17 need an expired gcloud session (see §3), and CI runs no vitest, so they gate nothing |
| 6 — merge only after CI green, preview green, no regression | **PASS** — all three gates evidenced in §4 before merging |
| 7 — production verification | **PARTIAL** — deploy and pull endpoint VERIFIED; dispatcher and scheduler blocked on the same expired gcloud session |

Stated plainly: **PASS on 1, 2, 3, 4 and 6. PARTIAL on 5 and 7**, both for the
same single cause — `gcloud auth login` has expired and cannot be refreshed
non-interactively. Neither partial is a merge gate, and neither is caused by
anything in this branch.
