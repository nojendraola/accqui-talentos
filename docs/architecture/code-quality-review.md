# Senior Engineering Review — Accqui (Talentos + Move-In)

_Reverse-engineered from a cold read of the repo. Read-only analysis; no functionality
changed. Findings carry `file:line` evidence and behaviour-preserving refactors that respect
the invariants in `AGENTS.md`._

---

## 0. TL;DR

This is **two applications in one Next.js 16 deployment**, sharing infrastructure:

- **Legacy "Talentos"** — recruiting / waitlist / reviews / email (migrations 0009–0026).
  Older, thinner lib seam, **zero automated tests**, business logic leaking up into
  1000+ line pages. This is where the real debt is.
- **Property "Move-In"** — evidence capture → media → processing → AI → findings
  (migrations 0027–0038, `src/lib/property/**`, `services/**`). Newer, exceptionally
  disciplined: fail-closed flags, generated types, an actor/authority boundary, SSRF
  allowlists, at-most-once model spend. Debt here is **consistency and duplication**, not
  correctness.

The single most valuable thing the team can do is **give the legacy domain the seam and the
tests the property domain already has**. The extractions in §3 are the prerequisite; they
unlock the coverage that is currently impossible to write.

Severity legend: 🔴 high · 🟠 medium · 🟡 low.

| # | Sev | Domain | Finding |
|---|-----|--------|---------|
| L1 | 🔴 | Legacy | No automated tests exist for the entire recruiting/reviews/email domain |
| L2 | 🔴 | Legacy | `admin/reviews/page.tsx` — 1194-line god-page fetching ~25k rows and aggregating in JS per load |
| L3 | 🟠 | Legacy | `select("*")` on wide tables violates the codebase's own stated rule (`applications/[id]`, feedback safety-check) |
| L4 | 🟠 | Legacy | Admin authz re-implemented inline instead of `authorizeAdmin()` (`api/ai-review`, +others) |
| L5 | 🟠 | Legacy | `email/templates.ts` — 1811 lines of inline HTML strings in one module |
| X1 | 🟠 | Cross | No security headers (no CSP / HSTS / Permissions-Policy) on a live-camera product |
| X2 | 🟠 | Cross | Service-role `generate_link` fetch duplicated across two auth actions |
| X3 | 🟠 | Cross | `review/ip.ts` reuses the rotate-on-leak service key as a stable HMAC salt |
| X4 | 🟡 | Cross | `capabilities/route.ts` re-implements the `withActor` boundary |
| X5 | 🟡 | Cross | No `test:integration` / `typecheck` npm scripts; integration + typecheck not one-command |
| P1 | 🟠 | Property | Photo finalize duplicates `video-service.ts` orchestration; only evidence type not in a `-service.ts` module |
| P2 | 🟠 | Property | Photo path hardcodes Supabase storage, ignoring per-row `storage_provider` |
| P3 | 🟠 | Property | `inspection-actions.ts` — 34k / ~14 actions mixing 5 concerns |
| P4 | 🟡 | Property | `buildRoomAiView` signs thumbnail URLs sequentially in a nested loop |
| P5 | 🟡 | Property | Observation-persist tail + `failRun` duplicated across local/remote AI exec |

---

## 1. Clean architecture breakdown & complete data flow

### 1.1 The shared substrate (both eras)

```
Browser ──▶ Next.js 16 App Router (Netlify) ──▶ Supabase (Postgres + Storage + GoTrue)
                    │                                     ▲
                    ├─ Server Components (read)           │ RLS (SELECT-only policies on
                    ├─ Server Actions   (write)           │ property tables; is_admin() on legacy)
                    └─ Route Handlers   (/api, /v1)       │
                                                          └─ Cloud Run workers (media, AI) — OFF
```

**Three Supabase clients, cleanly separated and consistently used** (grep for stray
`createClient` / `SUPABASE_SERVICE_ROLE_KEY` outside these came back clean in app runtime):

- `supabaseServer()` — SSR cookie client, anon key, memoised with `React.cache`
  (`src/lib/supabase/server.ts:18`). RLS applies.
- `supabaseAdmin()` — service-role, **bypasses RLS**, throws if key absent
  (`src/lib/supabase/admin.ts:7`).
- `supabaseClient()` — browser anon (`src/lib/supabase/client.ts`).

**The security posture is identical across both eras** and is the codebase's central idea:
_every write goes through a server action / route that performs an **in-code authority check**
before touching the service role_, because the service role bypasses RLS (a missing check is a
missing boundary). Legacy uses `authorizeAdmin()` (`src/lib/admin/guards.ts:48`); property uses
`getPropertyAuthority()` (`src/lib/property/access.ts:56`) and `resolveActor()`
(`src/lib/auth/actor.ts:123`). The weaknesses below are about *where logic lives* and
*consistency*, not a broken model.

### 1.2 Legacy "Talentos" data flow

```
/join wizard ─▶ applicants + candidate_answers + uploads
      │              │
      │              ├─▶ AI scoring (src/lib/ai/run-review.ts) ─▶ candidate_scores
      │              │      ▲ auto (post-submit) + manual (POST /api/ai-review)
      ▼              ▼
admin/applications (triage) ─▶ interviews (Cal.com webhooks) ─▶ scorecards
      │                                    │
      │                                    ▼
      │                    candidate_feedback_reports ─▶ approve ▶ safety-check ▶ send
      ▼
Email: resend.ts (transactional, per-send logged) + email_outbox (bulk, atomic batch, undo)
Reviews: ReviewFlow ─▶ review_submissions + reviews ─▶ admin/reviews dashboard (aggregate in JS)
```

Subsystems: candidate pipeline, interviews, gamified renting-reviews, email outbox,
voice/transcripts, restart-London CSV campaign, community/stories/heard editorial. The email
**outbox** (`src/lib/email/outbox.ts`) is the best-designed legacy module — atomic batch insert,
compare-and-set claim, cancellable undo window — and matches the property domain's ethos.

### 1.3 Property "Move-In" evidence pipeline (the crown jewel)

```
proximity gate (server-authoritative; accuracy BEFORE distance)   proximity.ts:230
   │  pass ⇒ capture_sessions row IS the record the gate passed
   ▼
media write (photo OR video) — one property_media row per item
   authorize: resolveInspectionActor ▶ room ▶ session   media-authorization.ts:72
   privacy PINNED at insert (room_scope_snapshot, subject_occupancy_id)
   server-side SHA-256 over STORED bytes; original bytes IMMUTABLE
   ▼
processing dispatch (fire-and-forget, never blocks commit)   media-processing/dispatch.ts:33
   Cloud Run gets ONLY signed capabilities + job-scoped callback token
   ▼  derivatives (thumbnail/poster browser-readable; analysis internal-only)
AI run (the run IS the job — no separate jobs table)   ai-service.ts:201
   local exec (mock/dev) OR remote (Cloud Run) — chosen by provider.name
   frozen property_ai_run_media map ⇒ callback resolves refs ONLY via that map
   ▼
candidate observations (model never creates truth) ─▶ renter ACCEPTS ─▶ finding (authored by renter)
```

This chain is guarded end-to-end: fail-closed feature flags checked in the **server** path
(`=== "true"` only), immutable originals, per-run capability tokens (never the shared
`CRON_SECRET`), separated SSRF allowlists (`ALLOWED_DOWNLOAD_HOSTS` vs `ALLOWED_CALLBACK_HOSTS`),
and `dispatched_at` encoding the at-most-once-spend story. The pipeline is currently **OFF**
pending an unresolved Netlify→private-Cloud-Run identity problem (X-domain, documented).

### 1.4 The `/v1` API (native-client surface)

`withActor` (`src/lib/api/v1/route.ts:56`) is the single authenticated-handler boundary:
resolves the caller, maps EXPIRED→401-refresh vs UNAUTHENTICATED→401-signout,
verification-unavailable→503, everything-else→500-with-generic-message. The envelope
(`response.ts`) is import-free by design, has a closed error-code union, an exhaustive `switch`
with **no `default`** (a new refusal fails compilation until mapped), and sets
`Cache-Control: private, no-store` once so no route can forget it. This layer is production-grade.

---

## 2. Critical problem areas

### 🔴 L1 — The legacy domain has zero automated tests
All 30+ vitest/integration/e2e files target the **property/AI/media** domain. Nothing covers
reviews aggregation, the email outbox, AI review scoring, interview feedback safety,
restart-London CSV parsing, or voice transcription. The transforms most in need of tests are
also the ones with no extractable seam (L2). This is the highest-leverage gap; the §3
extractions are its prerequisite.

### 🔴 L2 — `admin/reviews/page.tsx` is a 1194-line god-page
`src/app/admin/reviews/page.tsx:276-1194`. One async component reads up to **5000 submissions +
20000 review rows on every render** (`:295-308`, `force-dynamic`), then computes headline counts,
frustration breakdown, per-dimension histograms, and area aggregation **inline in the render
body** (`:365-499`), followed by ~600 lines of JSX. Every analytic is untestable, the file is
unreviewable, and it is a full-table scan + large payload + per-request CPU for numbers that
change slowly.

### 🟠 L3 — `select("*")` violates the codebase's own rule
`applications/[id]/page.tsx:103,173,226,233` and `api/admin/feedback/[id]/safety-check/route.ts:59`
select `*` on wide, sensitive rows (`candidate_feedback_reports` carries a dozen text columns).
The property domain **never** does this, and `src/lib/account/profile.ts:27` explicitly forbids it.
This is the clearest drift from the codebase's stated conventions.

### 🟠 L4 — Admin authorization re-implemented inline
`api/ai-review/route.ts:40-59` hand-rolls `auth.getUser()` + `profiles.select("role")` + role
comparison, despite `authorizeAdmin()` (`src/lib/admin/guards.ts:48`) existing for exactly this
and being used by every `api/admin/**` route. A second copy of the boundary can drift (miss
`super_admin`, change the 401/403 split). Same inline pattern recurs at
`applications/[id]/page.tsx:210` and in feedback send.

### 🟠 L5 — `email/templates.ts` is 1811 lines of inline HTML
~30 templates each inline 100–300 lines of raw HTML strings in one module
(`src/lib/email/templates.ts`), so every template edit risks the whole file.

### 🟠 X1 — No security headers on a live-camera product
`netlify.toml` sets only `Cache-Control`; `next.config.ts` and `src/proxy.ts` set none. No CSP,
HSTS, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, or
`Permissions-Policy: camera=(self)` — notable for a product mounting a live `getUserMedia`
surface.

### 🟠 X2 — Service-role `generate_link` fetch duplicated
`src/app/portal/signin-actions.ts:67` and `src/app/auth/actions.ts:132` each read
`SUPABASE_SERVICE_ROLE_KEY` and raw-`fetch` `/auth/v1/admin/generate_link` (justified — the SDK
drops `redirect_to`), but as two drifting copies. The key should touch raw `fetch` in exactly
one helper.

### 🟠 X3 — `review/ip.ts` reuses the service key as an HMAC salt
`src/lib/review/ip.ts:18`: `process.env.SUPABASE_SERVICE_ROLE_KEY ?? "review-abuse-key"`.
**Not the reachable fail-open it first looks like** — both callers
(`review-actions.ts:105`, `review-photo-actions.ts:58`) call `supabaseAdmin()` (which throws on a
missing key) *before* `clientIpHash`, so the `??` fallback can't execute in the write path. The
real defects are on their own terms: (a) coupling a rotate-on-leak credential to a stable salt
means **rotating the service key silently invalidates every stored IP hash**; (b) anyone with
service-key read access can reverse the hashes across the small IPv4 space — the exact
brute-force the file claims to prevent. Give it a dedicated `REVIEW_IP_PEPPER` that fails closed,
mirroring `OTP_PEPPER`.

### 🟡 X4 — `capabilities/route.ts` re-implements `withActor`
`src/app/api/v1/capabilities/route.ts:73-137` hand-rolls the actor dance the wrapper centralizes;
`route.ts:6-8` even names this file as the copy it was extracted from. It does one extra thing
(`resolveCohort`) that doesn't need the bypass.

### 🟡 X5 — Missing npm scripts
`package.json:5-14` has no `test:integration` (despite `vitest.integration.config.ts` + 6
integration tests) and no `typecheck`. Neither is one-command reproducible.

### 🟠 P1 — Photo finalize duplicates `video-service.ts`
`finalizePropertyPhoto` (`src/app/property/media-actions.ts:358-525`) and `finalizeVideo`
(`src/lib/property/video-service.ts:332-524`) share near-identical orchestration (authorize-first,
finalisation grace window, PENDING→UPLOADED→FINALISING walk, download, size check, byte
validation, quarantine-on-reject, server SHA-256, commit guarded on `.eq("status","FINALISING")`,
race re-read). Photo is the **only evidence type whose logic lives in a `"use server"` action
file** rather than a `-service.ts` module — the exact split the codebase documents as the
pattern, which photo (the older path) never received. Two finalize paths that must stay in
lockstep is where drift starts, and it also makes photo the one path that can't be integration-tested.

### 🟠 P2 — Photo path ignores per-row `storage_provider`
`finalizeVideo` routes through `evidenceStorageFor(row.storage_provider)`
(`video-service.ts:385`); photo hardcodes `db.storage.from(PROPERTY_EVIDENCE_BUCKET)`
(`media-actions.ts:427,590`) and never stamps `storage_provider` on insert. Inert today (only
Supabase exists), but when `GoogleCloudEvidenceStorage` arrives, video routes correctly and photo
silently keeps reading/writing Supabase. Fix rides along with P1.

### 🟠 P3 — `inspection-actions.ts` mixes five concerns
34k / ~14 exported actions covering creation, participants, room claim/heartbeat/release, status
transitions, and the read model (`src/app/property/inspection-actions.ts:220-805`). Creation was
already extracted to `inspection-service.ts` for the web+/v1 dual-caller reason; the room-claim
and status-transition clusters are the next candidates for the same treatment.

### 🟡 P4 / P5 — Sequential signing loop; duplicated persist tail
`buildRoomAiView` (`src/lib/property/ai-room-view.ts:197-214`) signs thumbnail URLs one-at-a-time
inside a per-observation loop — all independent, `Promise.all`-able. The observation-persist tail
and `failRun` are duplicated across local (`ai-service.ts:487-556`) and remote
(`ai-remote.ts:284,428-462`) execution.

**Explicitly NOT defects** (verified deliberate, do not "fix"): the pure/`-service`/`"use server"`
three-way split (a function taking an already-resolved actor must not be exported from a
`"use server"` file); the two derivative systems (0034); the JS media-processor re-declaring the
contract (separate plain-JS Cloud Run service); the `sendXxx` wrappers in `resend.ts` (thin typed
adapters, not copy-paste); per-domain `isEnabled()` flags (identical fail-closed pattern).

---

## 3. Refactoring strategy

Sequenced so each step unlocks the next, lowest-risk first, **no behaviour change**:

1. **Add the missing scripts (X5)** — `typecheck` + `test:integration`. One-line, immediately
   makes the safety net runnable in CI. _15 min._
2. **Substitute `authorizeAdmin()` (L4)** — pure replacement at the inline-auth call sites. See
   §4.1. _1 hr._
3. **Kill `select("*")` (L3)** — name the columns each consumer actually uses; the interview
   select at `applications/[id]/page.tsx:183` already models the pattern. _2 hr._
4. **Extract legacy pure transforms into a lib seam (L2 → L1)** — move the reviews analytics into
   `src/lib/review/aggregate.ts` and the applications reads into
   `src/lib/review/applicantWorkspace.ts`; push heavy aggregation to a Postgres view/RPC so the
   page reads a small view-model instead of 25k rows. This is what finally makes the legacy domain
   testable. See §4.2. _1–2 days._
5. **Split `templates.ts` (L5)** — one `renderX(vars)` file per template under
   `src/lib/email/templates/`, keep `EMAIL_TEMPLATES` as a thin registry. Mechanical. _half day._
6. **Extract `media-service.ts` (P1/P2)** — mirror `video-service.ts`; a shared finalize skeleton
   parameterized by byte-validator (sharp vs `probeVideo`) and commit column set, routing photo
   through the storage seam and stamping `storage_provider`. Preserve the load-bearing
   authorize-first ordering. Highest-value property refactor; do it behind the existing
   integration harness. _1–2 days._
7. **De-dup the seams (X2, X4, P5)** — one `mintMagicLink()` helper; convert `capabilities` to
   `withActor`; one `persistObservations()` helper. _half day each._
8. **Hardening (X1, X3)** — add a static security-headers block; introduce `REVIEW_IP_PEPPER`
   that fails closed.

Do **not** attempt property-domain "consolidations" that collapse the deliberate splits — they
encode invariants, and merging them is how the weaker path wins.

---

## 4. Improved production-grade code (before / after)

### 4.1 — L4: route inline admin authz through the existing guard

`src/app/api/ai-review/route.ts:39-59` — **before:**

```ts
// --- 2. Authenticate + verify admin role --------------------------------
const s = await supabaseServer();
const { data: { user } } = await s.auth.getUser();
if (!user) return json({ error: "Not authenticated." }, 401);

const { data: profile, error: profileError } = await s
  .from("profiles")
  .select("role, email")
  .eq("id", user.id)
  .single();

if (profileError || !profile) return json({ error: "Could not resolve your profile." }, 403);
if (profile.role !== "admin" && profile.role !== "super_admin") {
  return json({ error: "Admin access required." }, 403);
}
```

**After** — single source of truth, identical behaviour (`authorizeAdmin` already returns the
right 401/403 split and accepts both roles, `guards.ts:48`):

```ts
// --- 2. Authenticate + verify admin role --------------------------------
const auth = await authorizeAdmin();
if (!auth.ok) return json({ error: auth.error }, auth.status);
// auth.ctx.{ userId, email, role } available if needed downstream
```

Removes a drift-prone second copy of the security boundary; nets ~15 lines. The same
substitution applies to the inline profile-role reads in `applications/[id]/page.tsx:210` and
the feedback send route.

### 4.2 — L2/L1: lift reviews aggregation into a testable seam

The god-page's inline analytics become pure functions that take rows and return a view-model —
the page shrinks to _fetch → transform → render_, and the transforms get unit tests they cannot
have today.

New `src/lib/review/aggregate.ts` (pure, no I/O — vitest-coverable):

```ts
import type { Database } from "@/lib/supabase/types";

type ReviewRow = Database["public"]["Tables"]["reviews"]["Row"];
type SubmissionRow = Database["public"]["Tables"]["review_submissions"]["Row"];

export interface DimensionStat { dimension: string; count: number; mean: number; histogram: number[]; }
export interface ReviewsViewModel {
  headline: { submissions: number; reviews: number; frustrated: number };
  dimensions: DimensionStat[];
  areas: Array<{ area: string; count: number; mean: number }>;
}

/** Pure: identical inputs → identical view-model. The 25k-row aggregation, testable. */
export function buildReviewsViewModel(
  submissions: SubmissionRow[],
  reviews: ReviewRow[],
): ReviewsViewModel {
  // …the logic currently inlined at admin/reviews/page.tsx:365-499, verbatim…
}
```

The page (`admin/reviews/page.tsx`) then reads a **capped** submission list for the table and
lets Postgres do the heavy counting (a `review_dimension_stats` view or `rpc`) instead of pulling
20k rows into Node on every load:

```ts
const vm = buildReviewsViewModel(submissions, reviews); // pure, unit-tested
return <ReviewsDashboard vm={vm} rows={pagedSubmissions} />; // JSX extracted to a component
```

First test becomes trivial and previously impossible:

```ts
import { buildReviewsViewModel } from "@/lib/review/aggregate";
it("counts frustrated submissions and per-dimension means", () => {
  const vm = buildReviewsViewModel(FIXTURE_SUBMISSIONS, FIXTURE_REVIEWS);
  expect(vm.headline.frustrated).toBe(3);
  expect(vm.dimensions.find(d => d.dimension === "landlord")?.mean).toBeCloseTo(2.4);
});
```

### 4.3 — X3: fail-closed pepper for review IP hashing

`src/lib/review/ip.ts:18` — **before:** `const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "review-abuse-key";`

**After** — a dedicated secret, fail-closed like `OTP_PEPPER`, decoupled from credential rotation:

```ts
const pepper = process.env.REVIEW_IP_PEPPER;
if (!pepper) {
  // Fail closed: an absent pepper must not degrade to a guessable salt.
  throw new Error("REVIEW_IP_PEPPER is not set");
}
return createHmac("sha256", pepper).update(`review:${raw}`).digest("hex");
```

_(Operational note: this rotates the hash namespace once on cutover — a throttle-window reset,
which the current comment already accepts. Seed `REVIEW_IP_PEPPER` in Netlify before deploy.)_

### 4.4 — P1/P2: extract `media-service.ts` (skeleton)

Mirror `video-service.ts` so photo stops being the odd path out. A shared finalize skeleton,
parameterized — the branch points are the byte-validator and the commit column set; everything
else (authorize-first ordering, status walk, SHA-256, quarantine, race re-read) is shared:

```ts
// src/lib/property/media-service.ts  (NOT "use server" — importable by tests + /v1)
async function finalizeEvidence(input: FinalizeInput, kind: EvidenceKind) {
  const ctx = await authorizeForFinalize(input);            // authorize FIRST — load-bearing
  const storage = evidenceStorageFor(row.storage_provider); // P2: honour per-row provider
  await markStatus(db, row.id, "FINALISING");
  const bytes = await storage.download(row.object_path);
  const probe = kind === "VIDEO" ? await probeVideo(bytes) : await sharpMeta(bytes); // branch
  if (!probe.ok) return quarantine(db, row.id, probe.reason);
  const sha = sha256(bytes);                                 // server-computed over STORED bytes
  return commitReady(db, row.id, { ...probe.columns, sha }); // guarded on status = FINALISING
}
```

`media-actions.ts` keeps only the `"use server"` entry point that resolves the user and delegates
to `finalizeEvidence(…, "PHOTO")` — matching `video-actions.ts` / `property-ai-actions.ts`, which
are already exemplary thin wrappers.

---

## 5. What to keep (so a refactor doesn't regress it)

- The **actor boundary** (`src/lib/auth/actor.ts`) — verifies tokens via GoTrue, never decodes
  for identity, splits "token bad" from "couldn't check". Do not "simplify" it.
- The **`/v1` envelope** — closed union, `default`-less exhaustive switch, headers set once.
- **Fail-closed flags** everywhere (`=== "true"`, checked in the server path).
- **Generated types** as the single schema source — no hand-written row shims (the pending-schema
  shim AGENTS.md warned about is gone; verified).
- **Logging discipline** — no coordinates/PII/bytes/tokens in any of 337 `console.*` sites.
- The **email outbox** — atomic batch, compare-and-set claim, undo window.

---

_Prepared as an architecture review. The refactors above are behaviour-preserving and
invariant-safe; none has been applied. Say the word and I'll implement any subset — I'd start with
§3 steps 1–3 (scripts, `authorizeAdmin()`, `select("*")`), which are low-risk and immediately
reduce drift._
