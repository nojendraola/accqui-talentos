# Full Website Audit — Accqui

_Deep, minute-level audit across security, accessibility, SEO/config, and correctness/data/perf.
Four parallel specialist passes over the whole codebase (~88k LOC, 66 routes, ~90 components,
migrations 0009–0038, Netlify + Cloud Run services). Read-only; nothing changed. Every finding
carries `file:line`. Deliberate `AGENTS.md` invariants were treated as correct-by-design, not
flagged._

Severity: 🔴 Critical/High · 🟠 Medium · 🟡 Low.
This audit is **additive** to the earlier `code-quality-review.md` (architecture/duplication) —
it hunts anomalies that review didn't cover. Known items from that review are not re-litigated.

---

## Severity dashboard

| # | Sev | Area | Finding | Evidence |
|---|-----|------|---------|----------|
| **SEO1** | 🔴 | SEO | `/join`→`/careers` is a **307 temporary**, not `permanentRedirect` 308 — old URL stays indexed, defeats the consolidation | `src/app/join/page.tsx:10` |
| **SEO2** | 🔴 | SEO | 8 private auth/portal pages are **indexable with self-canonicals, no `noindex`** (no `portal`/`auth` layout) | `portal/*`, `auth/{signin,signup,forgot,reset}` |
| **A1** | 🔴 | a11y | Join-flow inputs (select/date/textarea/text) render with **no programmatic label** | `components/join/flow/ScreenRenderer.tsx:211,237,254,303` |
| **A2** | 🔴 | a11y | Radiogroups have **no accessible name**; ARIA radios aren't arrow-navigable | `ScreenRenderer.tsx:330,348,704` |
| **A3** | 🔴 | a11y | Join wizard **doesn't move focus on step change** — keyboard/AT users lose their place | `components/join/flow/FlowEngine.tsx:461-500` |
| **A4** | 🔴 | resilience | **No `error.tsx` / `global-error.tsx` / `loading.tsx` anywhere** (only `not-found.tsx`) across 66 routes | `src/app/**` |
| **D1** | 🔴 | data | `reviews.submission_id` is a **cascade FK with no index** → seq-scan on every submission delete (GDPR erasure, abuse cleanup) | `supabase/migrations/0022_renting_reviews.sql:45` |
| **A5** | 🟠 | a11y | Site root `/` (highest traffic) missing `<nav>`/`<main>`/skip-link; brand is a non-link div | `components/waitlist/WaitlistLanding.tsx:20-25` |
| **SEO3** | 🟠 | SEO | `/heard` is public+indexable but **absent from the sitemap** | `src/app/sitemap.ts` |
| **S1** | 🟠 | security | `submitStory` is an **email-bomb**: anonymous, no rate limit, re-sends to any victim address every call | `src/app/story/actions.ts:131` |
| **S2** | 🟠 | security | `joinWaitlistAction` has **no rate limit** (row flood + welcome-email fan-out) | `src/app/waitlist-actions.ts:14-62` |
| **S3** | 🟠 | security | `submitFeatureRequest`/`upvote` unthrottled; votes deduped **client-side only** | `src/app/feedback/actions.ts:25-104` |
| **S4** | 🟠 | security | OTP send throttles per-email but has **no per-IP cap** (victim email-bomb) | `src/app/join/apply/otp-actions.ts:85-145` |
| **S5** | 🟠 | security | `.or()` filter **string-interpolates the session email on the service-role client** — PII-exfil shape if a comma-bearing email is ever confirmable | `src/app/portal/data/actions.ts:60,234` |
| **A6** | 🟠 | a11y | Coral (#ff4d6d, 2.97:1) used as **warning text** — the exact misuse the token forbids | `components/join/RoleSelector.tsx:57` |
| **A7** | 🟠 | a11y | `--muted-2` (#918c82, ~3.1:1) as text on **non-`.wl` surfaces**; the fix exists but is `.wl`-scoped | `src/app/feedback/page.tsx:262`; `play-base.css:19` |
| **A8** | 🟠 | a11y | Photo-upload failure surfaced only via `title=` tooltip, **not announced** in the live region | `components/waitlist/ReviewPhotoUploader.tsx:179` |
| **C1** | 🟠 | correctness | A paused email template turns queued outbox rows **terminally `failed`** with no re-queue path | `src/app/api/internal/outbox-dispatch/route.ts:231-237` |
| **D2/D3** | 🟠 | perf | `review*.created_at` un-indexed under hot `ORDER BY DESC`; `/api/review-stats` reads **50k rows/request** (public) | `api/review-stats/route.ts:36-41` |
| **SEO4–7** | 🟠 | SEO | `lastModified:now` always; `/` & `/home` both priority 1.0; `articleLD` dead / `/story` no structured data; `/heard` `force-dynamic` needlessly | see §4 |
| **A9** | 🟡 | a11y | Sub-44px touch targets (bell 36px, timeline num, thumbnail ×) | `NotificationBell.tsx:233`; `play-base.css:356` |
| **S6/S7** | 🟡 | security | In-memory voice limiter useless on serverless; recovery token transits URL hash, self-heals globally | `api/voice/transcribe/route.ts:25`; `layout.tsx:151` |
| **C2/C3** | 🟡 | correctness | Outbox double-send window (log-only mitigation); reaper burns 10 identical failing batches on storage outage | `outbox-dispatch/route.ts:82`; `reap-property-media/route.ts:74` |
| **Cfg1–4** | 🟡 | config | `/join` cached as marketing (now a redirect); stale "Next 15" refs; no `typecheck`/`test:integration`; OG image hardcodes prod origin | see §5 |

---

## 1. Security & privacy

The **v1 API, property/media/AI/callback, and auth-token domains are exceptionally hardened** —
verified clean, no new anomalies (withActor, resolveActor, safeNext applied at every `next=`,
per-run capability tokens, server-pinned derivative paths, finding/AI authority checks). The
`dangerouslySetInnerHTML` in `auth/callback/page.tsx` is `JSON.stringify` of a URL-encoded string
(safe); all others are escaped `jsonLd()`. Write-op IDOR sweep across every `.update`/`.delete`
came back consistently session-scoped.

Real findings cluster on **legacy anonymous surfaces**:

- 🟠 **S1 — `submitStory` email-bomb.** `story/actions.ts:131` sends `sendStoryThanks(email)` on
  *every* submission, anonymous, unthrottled, honeypot-only. Unlike waitlist/OTP it re-sends, so
  one victim address can be flooded → inbox spam + Resend reputation burn. Fix: the per-IP
  `rate_limit_hit` RPC the review action already uses, plus per-email dedup.
- 🟠 **S2 — `joinWaitlistAction` unthrottled** (`waitlist-actions.ts:14-62`). Its sibling
  `submitRentingReview` is per-IP throttled; this one was missed. Enumerable welcome-email fan-out
  + free row inflation. Same RPC fix.
- 🟠 **S3 — feature board** (`feedback/actions.ts:25-104`): unthrottled anonymous submit; votes
  deduped only in LocalStorage. Content is React-escaped (no stored XSS). Add per-IP throttle.
- 🟠 **S4 — OTP per-IP gap** (`otp-actions.ts:85-145`): 60s cooldown is keyed on email only;
  rotating victim addresses bypasses it. Add a per-IP ceiling.
- 🟠 **S5 — `.or()` email interpolation on service role** (`portal/data/actions.ts:60,234`):
  `` `user_id.eq.${user.id},email.eq.${email}` `` runs on `supabaseAdmin()` (RLS-bypassed). The
  app's `EMAIL_RE` permits PostgREST metacharacters (`,()*`); GoTrue's stricter parser is the only
  thing preventing a comma-bearing email from injecting `email.like.*` and returning **every
  applicant's PII** through the GDPR export. Defense-in-depth today, but the fix is cheap and
  worth it: split into two `.eq()` reads and union in code (the `page.tsx` and `candidate/feedback`
  variants are safe — they run on the session client).
- 🟡 **S6/S7** — voice limiter is per-instance `Map` (useless across warm serverless instances);
  recovery magic-link tokens land in the URL fragment and `HashSessionHandler` self-heals on every
  route — confirm recovery uses PKCE (`?code`) not implicit (`#access_token`).

_Still standing from the prior review: no CSP/security headers; `review/ip.ts:18` service-key-as-
HMAC-salt; duplicate `generate_link` fetch in `auth/actions.ts`; `capabilities/route.ts`
re-implements `withActor`._

## 2. Accessibility & frontend

The design system is unusually self-aware (many prior axe fixes documented inline). The real gaps
are on the **primary recruiting funnel** and the **root landing**:

- 🔴 **A1/A2/A3 — the join wizard is the weakest AT surface.** Inputs render with no
  `<label>`/`aria-label` (`ScreenRenderer.tsx:211,237,254,303`); radiogroups have no accessible
  name and no roving-tabindex arrow nav (`:330,348,704`); focus never moves to the new step
  (`FlowEngine.tsx:461-500`). **StoryFlow does all three correctly** (`StoryFlow.tsx:250-251,
  288-290`) — port its pattern. This is the highest-impact a11y cluster: every applicant using a
  screen reader hits it.
- 🔴 **A4 — zero error/loading boundaries** (see cross-cutting §6.1).
- 🟠 **A5 — root `/` missing landmarks** (`WaitlistLanding.tsx:20-25`): `<div class="nav">` not
  `<nav>`; no `<main>`; no skip link; brand is a div, not a home link. Every *other* Play page has
  these — the highest-traffic page is the exception.
- 🟠 **A6/A7 — contrast token drift** (see §6.3).
- 🟠 **A8 — upload errors not announced** (`ReviewPhotoUploader.tsx:179`) — error is a `title=`
  tooltip, not in the `aria-live` region.
- 🟡 **A9** — sub-44px targets (`NotificationBell.tsx:233` 36px; `play-base.css:356`).

**Verified strong (coverage evidence):** viewport/lang correct; 25+ forms guard double-submit;
`ConsentModal` and `NotificationBell` dialogs are exemplary (focus trap, `inert`, Escape, restore);
`prefers-reduced-motion` honored everywhere (Lenis disabled, motion gated); skip-links + `<main>`
on ~25 non-landing pages; multiple-h1 cases are all mutually-exclusive render branches (not
violations); `dev/ai-preview` is `notFound()` in prod; `designs/play/` is CSS-only (unreachable);
no dead `href="#"` anchors.

## 3. SEO, metadata & routing

- 🔴 **SEO1 — `/join` is a 307, not 308.** `join/page.tsx:10` uses `redirect()`; the file comment
  claims "permanent." Google keeps `/join` indexed and passes no link equity to `/careers` —
  defeating last turn's consolidation. Fix: `permanentRedirect("/careers")`. _(This is a
  regression from the careers consolidation; one-line fix.)_
- 🔴 **SEO2 — private pages indexable.** 8 pages call `buildMetadata()` without `noindex`, so each
  emits a self-referential canonical (a *positive* index signal) and no robots meta: `portal/`,
  `portal/{data,feedback,settings}`, `auth/{signin,signup,forgot,reset}`. There is no
  `portal/layout.tsx` or `auth/layout.tsx` (unlike `admin/layout.tsx:22`, which correctly blankets
  `noindex`). robots.txt `Disallow` does **not** deindex — a disallowed URL can't be crawled to
  see a noindex. Fix: add `portal/layout.tsx` + `auth/layout.tsx` with `robots:{index:false}`.
- 🟠 **SEO3** — `/heard` public but missing from `sitemap.ts`.
- 🟠 **SEO4** — `sitemap.ts:17,32` stamps `lastModified: new Date()` on every URL every render →
  crawlers distrust the freshness signal. Use real/build dates.
- 🟠 **SEO5** — `/` and `/home` both `priority 1.0` → split authority. Demote `/home` to 0.8.
- 🟠 **SEO6** — `articleLD()` (`seo.ts:136-169`) is dead code; `/story` emits no structured data.
  Either wire it into `/story` or delete it. (JobPosting correctly `/careers`-only — no leakage.)
- 🟠 **SEO7** — `/heard` is `force-dynamic` (`heard/page.tsx:26`) despite reading only published
  service-role data. Switch to `revalidate` so it's CDN-cacheable like `/story`.

**Verified clean:** all dynamic `params`/`searchParams` are `Promise<>` + awaited (Next 16
compliant, 24 sites); `metadataBase` set; title template correct; `en-GB` consistent; cookie
consent SSR-safe with no trackers loaded; legal "last updated" versioned.

## 4. Correctness, data integrity & performance

- 🔴 **D1 — un-indexed cascade FK.** `reviews.submission_id` (`0022:45`, `ON DELETE CASCADE`) has
  no index → sequential scan of `reviews` on every `review_submissions` delete (GDPR erasure, abuse
  cleanup per 0025). One-line fix: `create index reviews_submission_idx on public.reviews
  (submission_id);`
- 🟠 **D2/D3 — review reads don't scale.** `review*.created_at` un-indexed under hot
  `ORDER BY created_at DESC LIMIT N`; `/api/review-stats` (`route.ts:36-41`) is **public,
  force-dynamic**, and pulls up to **50k rows into JS per cache-miss** — a cheap DoS amplifier atop
  the missing index. Add `created_at desc` indexes; back counts with a SQL aggregate / summary
  table.
- 🟠 **C1 — outbox drops batches on pause.** `outbox-dispatch/route.ts:231-237`: a `skipped`
  result (admin pauses a template) sets rows terminally `failed` with no `attempts` bump and no
  re-queue. Un-pausing does not resend — a transient pause silently drops a queued batch. Treat
  `skipped` as retryable, or ship an admin "re-queue failed batch" action.
- 🟡 **C2/C3** — documented outbox double-send window (log-only mitigation, no provider-side
  idempotency key); `reap-property-media` re-reads and re-fails the same batch up to 10× during a
  storage outage (bounded but wasteful).

**Verified safe (won't-fix / don't-reflag):** `Number()` coercions honor the `Number(null)=0`
invariant (proximity rejects `NaN` before use); all 31 `.single()` sites are on inserts (no
throw-on-empty bug); media-processing callback idempotency is solid; review aggregates guard
division-by-zero; no floating promises in property/internal paths.

## 5. Config & deploy drift (🟡)

- **Cfg1** — `netlify.toml:78-82` caches `/join` as marketing-static, but `/join` is now a redirect.
- **Cfg2** — "Next.js 15" in `netlify.toml:5,17`, `DEPLOY.md:3,13`, and comments; actual is 16.2.7.
- **Cfg3** — no `typecheck` or `test:integration` npm script; `noUncheckedIndexedAccess` off
  (`tsconfig.json`) — e.g. `careers/page.tsx:83` indexes `ROLES[i]` unchecked. No CI type gate.
- **Cfg4** — `opengraph-image.tsx:36` hardcodes `https://accqui.com`, so deploy-preview OG cards
  show production branding. Derive from `siteOrigin()`.

---

## 6. Cross-cutting themes (fix once, help everywhere)

1. **No error/loading resilience (A4 / SEO-M5).** 66 routes, zero `error.tsx`/`global-error.tsx`/
   `loading.tsx`. Any thrown Server/Client Component error → framework default (unbranded, no
   recovery, potential stack-trace leak in a misconfig); slow async Server Components (admin,
   portal, community, book) show *nothing* during the server wait. Add a root branded
   `error.tsx` + `global-error.tsx` (with `reset`) and `loading.tsx` under `admin/`, `portal/`,
   `community/`, `book/`. **Highest-leverage single fix.**
2. **Anonymous write surfaces lack server-side rate limiting (S1–S4, S6).** The property domain has
   an atomic `rate_limit_hit` RPC; the legacy public actions (story, waitlist, feedback, OTP,
   voice) don't use it consistently. One shared helper closes all of them.
3. **Contrast token drift (A6/A7).** Fix at the token, not per-site: promote `--muted-2` to the
   AA-passing `#726e66` (already proven inside `.wl`) in `play-base.css`, and switch coral→`--error`
   in `RoleSelector.tsx:57`. The tokens' own comments concede the fix belongs on the token.
4. **Missing DB indexes on hot/cascade columns (D1–D3).** Three indexes in one migration remove a
   seq-scan-on-delete and two full-table sorts.
5. **Index-hygiene for private/consolidated routes (SEO1/SEO2).** A permanent redirect + a
   `noindex` layout for portal/auth are the two changes that make the site's indexing match its
   intent.

---

## 7. Prioritized remediation plan

**Quick wins — hours, high value, behaviour-safe:**
1. **SEO1** — `permanentRedirect("/careers")` in `join/page.tsx` (1 line; fixes my own regression).
2. **D1 + D2** — one migration adding `reviews_submission_idx` and `*_created_idx` indexes.
3. **SEO2** — add `portal/layout.tsx` + `auth/layout.tsx` with `robots:{index:false}` (mirror admin).
4. **SEO3** — add `/heard` to the sitemap; **SEO5** — demote `/home` to 0.8.
5. **A6/A7** — coral→`--error`; promote `--muted-2` base token.
6. **A4** — add `error.tsx` / `global-error.tsx` / `loading.tsx`.

**Near-term — a day each:**
7. Rate-limit the anonymous actions (S1, S2, S3, S4) via one shared `rate_limit_hit` helper.
8. **A1/A2/A3** — port StoryFlow's label + radiogroup + focus-on-step pattern into the join wizard.
9. **A5** — landmarks + skip-link on the `/` landing.
10. **S5** — de-interpolate the `.or()` email filter (two `.eq()` + union).
11. **C1** — make outbox `skipped` retryable (or add a re-queue action).

**Backlog / hardening:** D3 (aggregate-backed review-stats), C2 (provider idempotency key),
Cfg1–4, S6/S7, the earlier review's items (CSP headers, `ip.ts` pepper, `authorizeAdmin()`
substitution, `templates.ts` split).

---

## 8. What's genuinely strong (so a refactor doesn't regress it)

The v1 API + property/media/AI/callback/auth-token security; the actor/envelope boundaries;
fail-closed feature flags; generated types with no shim drift; logging discipline (no
coordinates/PII/bytes/tokens in 337 `console.*` sites); the email outbox's CAS-claim design; the
`ConsentModal`/`NotificationBell` dialog a11y; `prefers-reduced-motion` coverage; Next-16 async-
params compliance. The anomalies above are almost all in the **older legacy surfaces and
cross-cutting gaps**, not the newer property core.

_Prepared as a read-only audit. Nothing here has been applied. The §7 quick wins are low-risk and
I can implement any subset on request — starting with SEO1, which is a one-line fix to a regression
from the careers consolidation._
