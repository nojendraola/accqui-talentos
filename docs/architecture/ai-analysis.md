# Multimodal AI + agentic property analysis — architecture (Prompt 7)

**Status: DESIGN ONLY.** Nothing here is implemented. No migration applied, no Gemini call made,
no Google AI resource created, no flag enabled.

Every Google technical claim below is marked **[DOC]** (read on an official Google page during
this design pass), **[INF]** (inference — must be tested before code depends on it), or
**[MEASURED]** (measured in this repository). Anything unmarked is a product/architecture
decision, not a claim about Google.

---

## A. AI PRODUCT SCOPE

AI produces **candidate observations about visible condition**. Nothing else.

```
MEDIA → MODEL OBSERVATION → RENTER REVIEW → RENTER DECISION → PROPERTY FINDING
                                              ↑
                                   the only place truth is created
```

**In scope:** "possible moisture-related marking near the upper-left wall."
**Out of scope, permanently:** confirmed diagnoses, legal conclusions, habitability, deposit
entitlement, repair liability, safety certification, landlord accusation, identity recognition.

The invariant that governs this is **designed but not yet built** (see L and AG):
`property_findings` is to record a **first-hand human assertion**, with `CONFIRMED` system-set
meaning "first-hand" and the documenter excluded from `supported`. AI cannot be a documenter
without breaking that sentence. *Correction: an earlier draft of this line said the table was
"already in the codebase" — it is not. It does not exist in the live schema, in any migration, or
in any code. Verified live 2026-08-12.*

---

## B. WOW USER JOURNEY (release 1, deliberately narrow)

1. Renter records the kitchen walkthrough. **Evidence commits immediately** — READY, hashed.
2. "Walkthrough saved." Then, quietly: *"Accqui is reviewing this room."*
3. Deterministic processing produces POSTER + ANALYSIS_VIDEO (Prompt 6).
4. Supervisor enqueues **one AI run for the room**.
5. *"Accqui noticed 2 things you may want to check."*
6. Each candidate shows the poster/frame it came from, plus plain wording:
   > Possible moisture-related marking near the ceiling, upper-left corner.
   > `[ Looks right ]  [ Not correct ]  [ Edit ]  [ Show me where ]`
7. Accepted → renter edits wording if they want → **becomes their finding**.

That is the entire first release. Not ten capabilities. One loop, done well.

Room coverage guidance (§68) and the follow-up photo request (§38) are **release 2** — both are
designed here so release 1 doesn't foreclose them, and neither is built first.

---

## C. DETERMINISTIC SUPERVISOR

`PropertyAnalysisSupervisor` — **plain TypeScript. Not an LLM. No model call in it, ever.**

It is a pure function from event to job decision, plus a thin enqueuer:

| Event | Decision |
|---|---|
| `MEDIA_PROCESSING_SUCCEEDED` | if room now has ≥1 analysable derivative and flags allow → enqueue `ROOM_ANALYSIS` |
| `PHOTO_READY` | mark room analysis stale; debounce, do not enqueue per photo |
| `ROOM_CAPTURE_COMPLETED` | enqueue `ROOM_ANALYSIS` if stale and none in flight |
| `RENTER_ACCEPTED_OBSERVATION` | (findings prerequisite) materialize finding |
| `RENTER_REJECTED_OBSERVATION` | close candidate, record suppression key |
| `FOLLOWUP_MEDIA_READY` | at most one bounded refinement run — release 2 |
| `INSPECTION_REOPENED` | nothing automatic; a reopen is not a re-spend trigger |

The supervisor is the **only** thing that enqueues AI work. No specialist calls another specialist.
No model output is ever an input to routing.

---

## D. AI SPECIALIST CAPABILITIES

| Specialist | Release | Input | Output |
|---|---|---|---|
| `RoomObservationAnalyzer` | 1 | one room's analysis media | candidate observations |
| `RoomCoverageAnalyzer` | 2 | same context | coverage hints, never findings |
| `ObservationDeduplicator` | 1 | candidates within one run | grouped candidates (deterministic) |
| `EvidenceRequestEngine` | 2 | one candidate + quality | at most one follow-up request |
| `FindingMaterializer` | 1 | accepted observation | a finding authored by the renter |

Deduplication and materialization are **deterministic code, not model calls**.

---

## E. GEMINI / PROVIDER ABSTRACTION

```
src/lib/property/ai/
  types.ts        provider-neutral contracts, zero SDK imports
  index.ts        capability resolver, reads flags, returns an adapter
  safety.ts       deterministic language layer (see I)
  taxonomy.ts     the controlled category vocabulary
  providers/
    gemini.ts     the ONLY file allowed to import the Google SDK
    mock.ts       deterministic, for tests; refused in production
```

**The lesson is already in this repo.** `src/lib/ai/review.ts` imports `Anthropic` directly and
constructs `Anthropic.Tool` types in domain code — the V1 talent product has no provider boundary.
That is exactly what not to repeat. Enforce with an ESLint `no-restricted-imports` rule: the Google
SDK is importable only from `src/lib/property/ai/providers/`.

Capabilities are separate methods with separate contracts — `analyzeRoom()`, `assessCoverage()` —
never one `analyzeEverything()`.

---

## F. AI INPUT PRIVACY MODEL

The model receives the **minimum** needed to interpret pixels:

**Sent:** the analysis media bytes; `room_type` (`kitchen`/`bathroom`/…); the controlled taxonomy;
the prompt contract version; opaque refs.

**Never sent:** renter name, email, phone, full address, postcode, coordinates, UPRN, landlord
identity, tenancy terms, occupancy IDs, other occupants, private-room grants, any database UUID.

`room_scope` is **not** sent. It changes who may see an observation, never how a stain looks.
Sending it would leak that a room is someone's private bedroom for no interpretive gain.

### Opaque references (§10)

Input uses `m1`, `m2`, `z1`. Output referencing anything outside the exact input set is **rejected,
not resolved**. A model that returns `m7` when three media were sent gets its whole response
discarded. This is what stops model output — or text injected via a photographed note — from
naming arbitrary rows.

---

## G. STRUCTURED OUTPUT CONTRACT

Critiqued against §12, keeping only fields with a real consumer in release 1:

| Field | Keep? | Why |
|---|---|---|
| `candidate_ref` | **yes** | dedupe + follow-up correlation |
| `source_media_refs[]` | **yes** | "Show me where" |
| `category` | **yes** | enum, taxonomy-validated |
| `description` | **yes** | renter-facing after the safety layer |
| `location_description` | **yes** | the thing that makes it feel like Accqui looked |
| `confidence_band` | **yes**, internal | ordering + suppression. **Never shown as a number** |
| `severity_hint` | **yes**, clamped | LOW / MEDIUM / NEEDS_ATTENTION only |
| `visual_basis` | **yes** | the sentence that justifies review; cheap and high value |
| `evidence_quality` | release 2 | first consumer is the follow-up engine — don't store it yet |
| `recommended_followup` | release 2 | same |
| `safety_escalation_flag` | **no** | drop it. A model boolean that changes UI urgency is exactly the wrong place for that decision — derive escalation deterministically from category + severity |
| `room_ref` | **no** | one run = one room; the room is already known |

**Enforcement is ours, not Google's.** [DOC] The Dev API states structured output is syntactic and
tells callers to validate values themselves; Vertex claims stronger adherence but no page states
whether value-level constraints are honoured. **[DOC]** Vertex v1 marks `responseMimeType`,
`responseSchema` and `responseJsonSchema` deprecated in favour of `responseFormat`, while the
narrative guides still teach the deprecated fields, and unsupported keywords are **silently
ignored** rather than erroring. Assume the weakest guarantee; re-validate everything server-side.

**[DOC]** The two products' schema dialects are **not portable** (Dev API: `additionalProperties`,
`$ref`, numeric enums; Vertex: `nullable`, `propertyOrdering`, string enums only). The provider
adapter owns schema translation — the domain contract never moves.

---

## H. CONTROLLED TAXONOMY

Adopt §13's list with these changes:

**Renamed for caution:** `ELECTRICAL_VISUAL_CONCERN` → `ELECTRICAL_FITTING_VISIBLE_CONDITION`;
`PLUMBING_VISUAL_CONCERN` → `PLUMBING_FITTING_VISIBLE_CONDITION`;
`FIRE_SAFETY_VISUAL_CONCERN` → `SMOKE_ALARM_VISIBLE_CONDITION` (narrow to what is actually
visible — an alarm's presence/mounting — rather than implying a fire-safety assessment).

**Dropped:** `PEST_EVIDENCE_LIKE`. Infestation cannot be established from imagery, the word
"evidence" is legally loaded in a deposit dispute, and a false positive is distressing and
insulting. Fold genuine cases into `OTHER_VISIBLE_CONCERN`.

**Kept as-is:** the mould/moisture/water-stain trio (`MOULD_LIKE_MARKING`,
`MOISTURE_OR_DAMP_LIKE_MARKING`, `WATER_STAIN_LIKE`) — the `_LIKE` suffix is load-bearing and must
survive into renter-facing copy.

`TAXONOMY_VERSION` is pinned per run. Adding a category is a new version, never an edit.

---

## I. CAUTIOUS LANGUAGE / SAFETY — DETERMINISTIC

Three layers, and **the prompt is the weakest of them**:

1. **Prompt** — asks for cautious phrasing. Necessary, insufficient.
2. **Deterministic validator** (`ai/safety.ts`) — runs on every string before persistence:
   - forbidden-phrase patterns: `confirmed mould`, `toxic`, `black mould`, `unsafe`, `hazard`,
     `illegal`, `negligen*`, `uninhabitable`, `structural`, `must be repaired`, `landlord failed`
   - a hit **fails the observation closed** — it is dropped, not rewritten. Silent rewriting would
     mean shipping text no layer actually authored.
   - severity clamp; category must be in the pinned taxonomy; length caps; strip HTML/URLs/UUIDs
3. **Human confirmation** — nothing reaches a finding without a renter accepting it.

This mirrors the pattern already proven in `src/lib/ai/feedback-safety.ts`: deterministic scan
first, model second, and a result is only clean when both layers ran.

---

## J. AI RUN DATA MODEL — `property_ai_runs`

Durable, per §16. **Not** `audit_logs` — an execution record with cost and retry semantics is not
an audit line.

Fields: `id`, `inspection_room_id` (the subject; one run = one room), `analyzer`, `provider`,
`model`, `model_version`, `prompt_contract_version`, `taxonomy_version`,
`processing_contract_version`, `input_fingerprint`, `status`, `attempt_count`, `max_attempts`,
`started_at`, `finished_at`, `error_code`, `input_tokens`, `output_tokens`, `provider_request_id`,
`created_at`.

**Status (6, per §18):** `QUEUED → RUNNING → SUCCEEDED | FAILED_TRANSIENT | FAILED_DETERMINISTIC |
CANCELLED`. Same guard-trigger shape as 0033's job graph, which is already proven.

### Input fingerprint (§17)

```
sha256(
  sorted(analysis_derivative_sha256[]) ‖ analyzer ‖ prompt_contract_version ‖
  taxonomy_version ‖ provider ‖ model_version ‖ media_resolution_setting
)
```

Unique index on `(inspection_room_id, analyzer, input_fingerprint)`. Same evidence + same contract
= **the same logical run, at most once**. A model upgrade changes the fingerprint, so it becomes a
genuinely new run rather than silently reinterpreting old evidence (§16 / Q16).

---

## K. CANDIDATE OBSERVATION MODEL — `property_ai_observations`

`id`, `ai_run_id`, `inspection_id`, `inspection_room_id`, `subject_occupancy_id` (**the privacy
anchor**), `category`, `description_ai`, `location_description`, `severity_hint`,
`confidence_band`, `visual_basis`, `status`, `dedupe_group_ref`, `created_at`.

**Lifecycle:** `PENDING_REVIEW → ACCEPTED | REJECTED | SUPERSEDED | EXPIRED`.
There is deliberately no `CONFIRMED` — that word already means "first-hand human assertion" in this
codebase and must not acquire a second meaning.

Plus `property_ai_observation_media` (`observation_id`, `media_id`, `derivative_id`) so "Show me
where" has real provenance and dedupe never erases sources.

---

## L. HUMAN CONFIRMATION MODEL

On accept: create the finding with `documented_by = the renter's occupancy`,
`source = AI_ASSISTED`, `origin_ai_observation_id` set, and **the renter-approved text** as the
finding's text. Store `description_ai` unchanged on the observation, so the delta is recoverable
without ever presenting AI wording as the renter's assertion.

**AI is never `documented_by`.** (§65)

**Hard prerequisite, and the biggest sequencing finding in this document:** `property_findings`
**does not exist yet** — 0 references in the generated types. The accept path cannot be built until
the findings foundation ships. See AG.

---

## M. PRIVATE / SHARED ROOM PRIVACY

Observations inherit the **media's** privacy, pinned at insert via `subject_occupancy_id` — exactly
how `property_media` pins `room_scope_snapshot` and `subject_occupancy_id` today.

- **Private room:** visible only to the subject occupancy. An AI aggregation layer must never
  become the side channel that announces a bedroom observation to the household — the same reason
  a private finding can never link to an issue.
- **Shared room:** visible to the documenting participant until accepted; sharing then follows
  normal finding rules.
- RLS: observations reuse `owns_capture_session(...)` on the parent media. No new predicate, no
  second access path.

**AI observations are not votes (§34/§36).** Five AI detections of one stain are one stain seen
five times. Only human responses populate "supported by N".

---

## N. DEDUPLICATION

Deterministic, within a single run, never across humans:
same room + same category + overlapping `source_media_refs` + compatible location → one group.

Grouping is presentational; every source observation row is retained. **Human findings are never
merged.**

---

## O. FOLLOW-UP EVIDENCE REQUEST MODEL (release 2)

Model *proposes*; deterministic code *renders and records*; renter *chooses*. The request is a
suggestion in the capture UI, never a blocking task, never a notification chase.

> "I noticed a possible mark near the bathroom ceiling. Could you take one closer photo of that area?"

---

## P. LOOP LIMITS

- **One** follow-up request per candidate observation. Ever.
- **One** refinement run per observation, and it may not itself request a follow-up.
- Per-room AI runs capped (proposed 3) across the whole inspection.
- Every bound enforced in the database (`attempt_count`/`max_attempts` + unique fingerprint), not
  only in code — the 0033 pattern.

There is no state in which the system asks, analyses, and asks again.

---

## Q. PHOTO ANALYSIS FLOW

Photos have **no analysis derivative today** — 0033 produces POSTER and ANALYSIS_VIDEO only, both
video-only. Options: extend the processing contract to v2 with `ANALYSIS_IMAGE` for photos, or send
a bounded re-encode. **Recommendation: contract v2 adds `ANALYSIS_IMAGE`**, so photos and video
share one lineage story and the original is never the model's input.

Release 1 is video-only, so this is not on the critical path.

---

## R. VIDEO ANALYSIS FLOW

Uses the normalized ANALYSIS_VIDEO. The original evidence video is **never** sent.

This is precisely why Prompt 6 existed, and one measured detail now validates it beyond the
original argument: **[DOC] there is no API parameter to exclude audio from video analysis on either
product** — the only control is the mux step. Our analysis video is already `-an`. Had we planned to
send originals, occupant speech inside someone's home — plausibly special-category data — would
have entered the pipeline with no way to turn it off.

**[DOC]** Default sampling is 1 fps, 258 tokens/frame (66 at low media resolution), plus 32
tokens/sec of audio. With audio already stripped: **60 s ≈ 15,500 tokens default, ≈ 4,000 at low
resolution.**

---

## S. GEMINI TRANSPORT / GCS STAGING DECISION

### Decision: **inline bytes. No GCS staging bucket.**

The blocking input was the normalized MP4's real size envelope. **[MEASURED]** — 60 s worst case,
through the worker's exact FFmpeg settings (1280 max edge, CRF 26, `-an`):

| Source (60 s, 1080p30) | Original | ANALYSIS_VIDEO |
|---|---|---|
| Synthetic maximum-entropy (`testsrc2`) — far busier than any real room | 55 MB | **5.9 MB** |
| Noisy pan (realistic worst case) | 705 MB | **0.95 MB** |
| Near-static room | 5.1 MB | **0.12 MB** |

A real walkthrough sits near the middle row. **p99 is ~1 MB; the absolute ceiling is ~6 MB.**

Against that: **[DOC]** Vertex fetches media from an HTTP URL up to 15 MB; **[DOC]** the Dev API
allows inline up to 100 MB by its table (20 MB by its own prose). Our video clears every documented
threshold with room to spare.

So GCS staging would buy nothing on size. It would cost: a new bucket, a new IAM surface, a new
lifecycle policy, a new deletion-propagation obligation, and a second place renter footage exists.
**[DOC]** It would also collide with VPC Service Controls, under which media `fileUri` is
documented as unsupported.

Retention argues the same way. **[DOC]** Files API uploads persist 48 h and cannot be downloaded;
gs:// staging puts a copy of renter home video in a bucket we then have to prove we deleted.
**Inline creates no object at all** — the strongest retention posture available.

**Revisit only if** measurement changes (longer videos, higher resolution, multi-video room
context pushing a request past ~10 MB), or if an empirical Vertex inline ceiling turns out to be
lower than our p99. Both are testable in an afternoon (AF).

---

## T. GEMINI MODEL SELECTION CRITERIA

Do not pick the newest. Rank by, in order:

1. **UK/EU processing** for the exact model — non-negotiable for England-only renter home video.
2. **Video input + structured output + required context, simultaneously, on the chosen endpoint.**
3. **Lifecycle length.** **[DOC]** Vertex places the newest GA flagship in the *shorter* bucket —
   retired 45 days after a replacement ships. Pinning the newest model buys the **weakest**
   guarantee. Prefer a stable model with the 12-month window.
4. Cost per 60 s clip, measured on real footage.
5. Safety-filter behaviour on genuine domestic interiors.

**[DOC/unverified]** europe-west2 (London) exists and appears to carry `gemini-3.5-flash` and
`gemini-2.5-flash`; the residency table lists Gemini 3.5 Flash and "Gemini 2.5 Flash, 128k". Those
availability marks were read from rendered CSS, and one row's "128k" label hints residency
commitments may be **scoped to a context configuration** — which matters, because video consumes
context aggressively. **Treat as believed-unverified and confirm with a live call.**

**[OBSERVED]** The London endpoint hostname `https://europe-west2-aiplatform.googleapis.com/`
resolves — `gcloud ai endpoints list --region=europe-west2` uses it. That confirms the *endpoint*
exists; it says nothing about which Gemini models are served there, which still needs a live call.

**[OBSERVED]** `aiplatform.googleapis.com` is **already enabled** on project
`theta-ember-502723-q0`. It was not enabled by this design pass — it predates it, like
`iamcredentials`. Worth knowing before anyone reads an enabled API as an approval to spend.

**[DOC]** The `eu` jurisdictional endpoint **excludes the United Kingdom**. There is no UK
jurisdictional endpoint. So the choice is a *locational* europe-west2 endpoint, and the newest
flagship (`gemini-3.6-flash`) has **no European single-region availability at all** — model choice
and region choice are one decision.

---

## U. AGENTIC ORCHESTRATION PLACEMENT

### Decision: a **dedicated Google-side AI worker on Cloud Run**. Your instinct was right, and here is why on the merits.

| | Netlify → Vertex | Cloud Run AI worker |
|---|---|---|
| Google identity | **the unresolved blocker** — org policy forbids SA keys, Netlify OIDC unverified | **native ADC**, no credential to hold |
| Region | Netlify egress, unpinned | pinned europe-west2 |
| Timeout | Netlify function limits vs multi-second video inference | up to 60 min |
| Video bytes | egress from Supabase → Netlify → Google | one hop, already in Google's network |

The decisive point is not preference — it is that **Netlify→Vertex reintroduces the exact blocker
Prompt 6C could not solve**, while Cloud Run dissolves it: a Cloud Run service authenticates to
Vertex with its own service account and no key exists anywhere.

**Handoff is Supabase state, never service-to-service (§77):**

```
processing succeeds → callback commits ANALYSIS_VIDEO
    → supervisor enqueues an AI job row
    → AI dispatcher claims it → Google-side AI worker → Vertex
    → job-scoped callback → observations committed
```

The media processor **never** calls the AI worker. The AI worker holds **no Supabase admin key** —
it receives signed capabilities and a job-scoped callback token, exactly as the media worker does.
This is the 0033 pattern reused wholesale, which is the point: it is already proven.

---

## V. AI JOB / RETRY / IDEMPOTENCY MODEL

Mirror 0033 exactly. Unique fingerprint = at-most-once billable run. Retries reuse the run row and
increment `attempt_count`; they never create a second row.

**Transient** (retry, bounded): `TIMEOUT`, `RATE_LIMIT`, `PROVIDER_UNAVAILABLE`.
**Deterministic** (never retry): `INVALID_REQUEST`, `CONTENT_REJECTED`, `OUTPUT_INVALID`, `AUTH`.

Retrying a safety refusal or a schema violation spends money to obtain a conclusion we already have.

---

## W. COST CONTROLS

Duration already capped at 60 s. **[MEASURED]** ~15.5k input tokens per clip at default resolution,
~4k at low. One run per fingerprint. Bounded retries. Pinned model. Flags default off. Per-property
and per-day caps as a later dial. Token usage recorded per run so cost is measurable before it is
optimised — no billing UI.

---

## X. FAILURE MODES

AI is enhancement. **[DOC]** A safety refusal is an ordinary outcome of home media and must never
delete evidence, quarantine an original, or imply the renter did something wrong — the run simply
ends `FAILED_DETERMINISTIC` and the UI says nothing rather than something alarming.

If Vertex is down, the flag is off, or the worker is unreachable: capture works, originals commit,
hashes hold, the inspection completes, and any later report is unaffected.

---

## Y. AI AUDIT / VERSIONING

`AI_ANALYSIS_CONTRACT_VERSION` + `prompt_contract_version` + `taxonomy_version` + `model_version`,
all pinned per run and all inside the fingerprint. Old observations are never reinterpreted under a
new prompt — a changed contract produces a *new* run, or nothing.

Audit records trigger, subject, provider, model, contract versions, status, timings, token counts.
**Never** signed URLs, credentials, coordinates, or a prompt embedding sensitive context.

---

## Z. FUTURE EVALUATION / TRAINING DATA MODEL

Capture the trail (category, AI text, confidence, accept/reject, edit delta, model + prompt
version) because it is the honest basis for future evaluation.

**This is not a training dataset and must never be treated as one.** A renter photographing their
home to protect their deposit has not consented to train a model. Training requires a separate
lawful basis, dataset governance, de-identification, and deletion propagation. Storing the trail
and *using* it are different decisions; only the first is designed here.

---

## AA. PROPOSED MIGRATIONS

**0034 — `derivative_access_narrowing.sql`** (small, independent, ship first — see AB)
**0035 — `ai_analysis_foundation.sql`**: `property_ai_runs`, `property_ai_observations`,
`property_ai_observation_media`, status guards, fingerprint unique index, RLS (runs = deny-all like
processing jobs; observations = subject-scoped).

**Deferred, per A18 — no first consumer yet:** `property_ai_followup_requests` (release 2),
`ANALYSIS_IMAGE` contract v2 (photo analysis).

I propose swapping the expected order: **the narrowing migration is independent of AI, closes a
live exposure, and should not wait behind the AI foundation.**

---

## AB. ANALYSIS_VIDEO ACCESS-NARROWING MIGRATION (0034)

0033 shipped `uploader reads own media derivatives` with **no `derivative_type` predicate** —
verified live. ANALYSIS_VIDEO metadata is therefore uploader-readable exactly like POSTER. Per your
§72 decision, narrow it:

```
drop policy "uploader reads own media derivatives" on public.property_media_derivatives;
create policy "uploader reads own media posters"
  on public.property_media_derivatives for select to authenticated
  using (derivative_type = 'POSTER' and exists (...owns_capture_session...));
```

ANALYSIS_VIDEO becomes service-role only. **0033 is not modified** — this is a forward migration.
Safe to ship now: no derivative rows exist, and nothing in the UI reads them yet.

---

## AC. FILE MAP

```
src/lib/property/ai/{types,index,safety,taxonomy,fingerprint,context}.ts
src/lib/property/ai/providers/{gemini,mock}.ts
src/lib/property/ai/observations.ts        candidate persistence + lifecycle
src/lib/property/ai/supervisor.ts          deterministic routing
src/app/api/internal/ai-analysis-callback/route.ts
src/app/api/internal/process-ai-queue/route.ts
services/ai-analyzer/                      Cloud Run worker (Vertex-side)
scripts/verify-0035-rls.sql
tests/unit/ai-{taxonomy,safety,fingerprint,output-validation}.test.ts
tests/integration/ai-analysis.test.ts      mock provider only
```

---

## AD. FEATURE FLAGS

`PROPERTY_AI_ENABLED`, `PROPERTY_AI_IMAGE_ENABLED`, `PROPERTY_AI_VIDEO_ENABLED`,
`PROPERTY_AI_IMAGE_PROVIDER`, `PROPERTY_AI_VIDEO_PROVIDER`. All default **off**; only the exact
string `"true"` enables, matching `isMediaProcessingEnabled`. Production **refuses** the mock
provider. No accidental spend on deploy.

---

## AE. SECURITY THREAT MODEL

| Threat | Control |
|---|---|
| Prompt injection via photographed text/QR/screens | Text in media is **content, never instruction**, stated in the prompt; model holds **no tools**, so there is nothing for injected text to invoke; opaque refs mean injected text cannot name a row |
| Model output naming arbitrary rows | Refs resolved **only** against the exact input set; unknown ref ⇒ discard the whole response |
| Cross-property media substitution | Context builder selects by `inspection_room_id`; server-side, never client-supplied |
| Private-room observation leak | `subject_occupancy_id` pinned at insert; RLS via `owns_capture_session`; no aggregation path bypasses it |
| Signed AI media URL leak | Short TTL, minted per run, never returned to a browser, never logged |
| Hallucinated legal claims | Deterministic forbidden-phrase layer fails closed; taxonomy has no legal categories |
| Duplicate spend | Fingerprint unique index |
| Callback replay | 0033's proven pattern: job-scoped hashed token, expiry, terminal states |
| AI worker overprivilege | No Supabase key; signed capabilities only; own SA; `roles/aiplatform.user` on one project |
| Training without consent | Vertex contractual Training Restriction; paid tier only; **[DOC]** the unpaid Dev API tier is disqualified outright |
| Provider outage | Enhancement-only; evidence path untouched |
| Analysis derivative browser exposure | 0034 (AB) |
| **Identity recognition** | Prompt forbids identifying people; no face/person capability; incidental people ignored |
| **Personal documents in frame** | Prompt instructs to ignore documents/screens/mail; no OCR pipeline built |

---

## AF. PRODUCTION AI GATES

Every one must be green before renter media reaches Google:

1. **Data-processing terms understood** — Vertex Training Restriction, CDPA, abuse-log retention and opt-out, and **[DOC]** whether the chosen model carries the "Advanced AI" designation (all prompts/responses logged 30 days, opt-out possibly unavailable).
2. **Retention defaults disabled and verified** — **[DOC]** Vertex in-memory caching is on by default (24 h TTL); the Interactions API `store` defaults to true. Both must be explicitly off.
3. **DPIA extended** to multimodal AI, temporary Google processing, candidate inference, retention, human confirmation. The location DPIA does not cover this.
4. **Consent/privacy UX decided** with counsel — core processing vs optional toggle. Architecture supports per-inspection/user disable either way.
5. **Empirical verification** (the critic's list, none of it inferable): exact model callable at europe-west2; video + structured output in one request; whether `responseFormat` or the deprecated fields work today and whether unsupported keywords are silently ignored; **safety-filter behaviour on real domestic interiors including bedrooms and bathrooms**, and the wire shape of a block; H.264-in-MP4 codec acceptance; whether `videoMetadata.fps` takes effect on the current surface.
6. **Evaluation harness green** (§59/§60) — synthetic/staged media, false-positive suite (condensation, shadows, old paint, decorative patterns), category-level golden expectations, never exact prose. **No real renter media in the repository.**
7. **Findings foundation exists** — otherwise the loop cannot close.
8. **Processing enabled**, which still depends on the Netlify→Cloud Run identity blocker (§73) — untouched here.

---

## AG. IMPLEMENTATION ORDER

1. **0034 derivative access narrowing** — independent, closes a live exposure.
2. **Findings foundation** — hard prerequisite for acceptance. *Currently missing.*
3. `ai/types.ts`, `taxonomy.ts`, `safety.ts`, `fingerprint.ts` + unit tests — **zero provider, zero spend**.
4. `mock.ts` + supervisor + 0035 + full orchestration proven end-to-end on the mock.
5. Empirical Vertex spike (AF.5) in a scratch project — **no renter media**.
6. `gemini.ts` behind flags, default off.
7. Evaluation harness + false-positive suite.
8. Gates AF.1–AF.8, then enable for a small cohort.

Steps 1–4 deliver a fully testable AI pipeline **before a single model call is made**.

---

## AH. WHAT NOT TO BUILD YET

Follow-up engine · coverage analyzer · photo `ANALYSIS_IMAGE` · GCS staging · OCR/redaction ·
cross-tenancy comparison · model training · numeric confidence in the UI · autonomous agent loops ·
multi-agent chat · legal reasoning · a findings clustering engine · billing UI.
