# Findings foundation + AI substrate — implementation design (Prompt 7.1)

**Status: 0034 and 0035 are APPLIED and verified live. 0036 is WRITTEN and dry-run, NOT APPLIED.**

0036 ships the AI substrate with a MOCK provider only: no Gemini, no Vertex, no GCS, no model
spend, and all AI flags default off. Everything from §12 (provider architecture) onward beyond the
mock remains DESIGN ONLY.

**A bug the 0036 dry run caught, and the fix.** The first draft's observation SELECT policy reached
through `property_ai_runs` via `EXISTS`. Runs are deny-all, and a policy body is evaluated with the
QUERYING role's RLS in force — so the subquery was unsatisfiable and every observation was hidden
from the very person who requested it (41/43, R1 and R2 FAIL). The fix denormalises
`requested_by_occupancy_id` onto the observation and reads it off the row, exactly as
`property_media` and `property_findings` do. Drift is prevented structurally by a composite FK to
`property_ai_runs (id, requested_by_occupancy_id)` plus the guard freezing the column. The comment
that caused it — "reached through the run, so the rule cannot drift" — was the reasoning error: it
optimised for one risk and created a worse one. No Gemini call. No Google AI resource.
No flag enabled. Every schema below is a specification for a later coding prompt.

Facts marked **[LIVE]** were verified by direct read-only introspection of
`kslhjgbvivxtgbeikpsr` during this pass. Facts marked **[REPO]** were verified by reading files.

---

## 0. Ground truth established by this pass

| Question | Answer |
|---|---|
| Does any findings/issues concept exist as a live object? | **No.** [LIVE] Not `property_findings`, `property_issues`, `finding_media`, `finding_participants`, or any variant. |
| Do 0034/0035/0036 exist? | **No.** [REPO] Highest on disk is `0033_media_processing.sql`; ledger head `20260812190902`. |
| Does V1 `move_in_*` contain a findings concept? | **No.** [LIVE] Three V1 tables exist, RLS on, **0 rows**. Condition is unstructured free text only (`notes`, `note`). Nothing to re-parent, no collision. |
| Does any code read `property_media_derivatives`? | **No read anywhere.** [REPO] One reference, and it is the callback's *write*. |
| Is the derivative SELECT policy type-blind? | **Yes.** [LIVE] `uploader reads own media derivatives` has no `derivative_type` predicate. |

### Two corrections made to existing docs during this pass

1. `docs/architecture/ai-analysis.md` stated `property_findings` was "already in the codebase". **That was my error in the Prompt 7 document.** It is false and now corrected in place.
2. `docs/DB_BASELINE.md` claimed the V1 `move_in_*` tables do not exist. [LIVE] They do — empty, but present. Corrected in place.

### The finding that changes the migration scope

**There are two derivative systems, not one.**

| Media | Mechanism | Governed by |
|---|---|---|
| VIDEO | `property_media_derivatives` rows (0033) — POSTER, ANALYSIS_VIDEO | the derivatives SELECT policy |
| PHOTO | **columns on `property_media`** (0031) — `thumbnail_object_path`, `analysis_object_path`, `derivative_status` | the `property_media` SELECT policy |

[REPO] Photo derivatives are generated in-process by `sharp` at
`src/app/property/media-actions.ts:764-815`: a 400 px WebP thumbnail and a **1600 px JPEG analysis
image**. So the Prompt 7 claim "photos have no analysis derivative today" was wrong — they have one,
it just lives somewhere else.

**Consequence: a migration scoped only to `property_media_derivatives` leaves a full-resolution
image of the inside of someone's home uncovered.** 0034 must address both.

[REPO] `toPhotoView` (`media-actions.ts:860`) mints a signed read for `thumbnail_object_path` only —
never for `analysis_object_path`. That is correct today **by convention, not by construction**, and
it bypasses the `evidenceStorage()` seam by calling `createSignedUrl` directly. It is the only
place in the repo that mints a derivative read of any kind.

---

## 1. Migration numbering — FINAL

| # | Name | Depends on |
|---|---|---|
| **0034** | `derivative_access_narrowing.sql` | nothing — independent |
| **0035** | `property_findings.sql` | 0029, 0031 |
| **0036** | `property_ai_foundation.sql` | 0031, 0033, 0035 |

All three numbers are free. [REPO] Note that `docs/DB_BASELINE.md:565` and
`docs/architecture/move-in-phase-1.md:418` both reserve *different, already-consumed* numbers for
findings — both are stale and neither should be followed.

---

## 2. 0034 — derivative access narrowing

**Objects:** drop the type-blind policy; create a POSTER-only replacement. No table changes.

```sql
drop policy "uploader reads own media derivatives" on public.property_media_derivatives;

create policy "uploader reads own media posters"
  on public.property_media_derivatives for select to authenticated
  using (
    derivative_type = 'POSTER'
    and status = 'READY'
    and exists (
      select 1 from public.property_media m
      where m.id = property_media_derivatives.media_id
        and public.owns_capture_session(m.property_occupancy_id)
    )
  );
```

`status = 'READY'` is added deliberately: a SUPERSEDED or PURGED poster must not remain readable
just because its row survives.

### The photo half — three options, and the recommendation

`analysis_object_path` is a column on `property_media`, which the uploader **can** SELECT. There is
no column-level RLS in Postgres, so a policy cannot hide one column.

- **(a) Drop the column, move photo derivatives into `property_media_derivatives`** under processing
  contract v2. Converges the two systems permanently. Correct end state, largest change.
- **(b) Keep the column; enforce POSTER/THUMBNAIL-only minting in the storage seam.** Cheap, but the
  path string stays readable and the rule lives only in code.
- **(c) Null the column and stop writing it**, regenerating photo analysis on demand. Loses caching.

**Recommendation: (b) in 0034, (a) in a later contract-v2 migration.** (b) closes the byte access
immediately — which is what matters, since a path without a signed URL is inert — while (a) is
sequenced with the photo-analysis work it belongs to. Shipping (a) now would mean rewriting the
photo pipeline for a privacy fix that (b) already achieves.

**Paired code change, mandatory with 0034:** move signed-read minting for derivatives behind one
seam function that accepts only `THUMBNAIL | POSTER`, and make `toPhotoView` use it instead of
calling `createSignedUrl` directly.

**First consumer:** the AI dispatcher (which must read ANALYSIS_VIDEO via service role) and the
future poster UI. Safe to ship now — [REPO] nothing reads derivatives, so there is no behaviour to
break.

---

## 3. 0035 — `property_findings`

### The structural decision: composite FKs

[LIVE] `property_media` exposes **only** `PRIMARY KEY (id)` — it has no `(id, X)` unique, so a
composite FK from findings to media **is not currently possible**. But [LIVE]
`inspection_rooms` *does* have `inspection_rooms_id_scope_uq (id, room_scope)`.

**Therefore:** the finding's privacy snapshot binds to the room by composite FK
`(inspection_room_id, room_scope_snapshot) → inspection_rooms (id, room_scope)`, which makes "a
finding claiming a scope its room does not have" **structurally unrepresentable** — the same
technique 0031 used. Media linkage reaches lineage through `media_id` alone, exactly as
`property_media_derivatives` does. No new uniques are added to `property_media`; that would be
schema churn for a property the join table does not need.

All composite FKs are `NO ACTION` — `ON DELETE SET NULL` on a composite FK nulls every key column.

### `property_findings`

| Column | Type | Notes |
|---|---|---|
| `id` | uuid pk | |
| `property_id` | uuid not null | |
| `inspection_id` | uuid not null | composite FK `(inspection_id, property_id)` |
| `inspection_room_id` | uuid not null | |
| `room_scope_snapshot` | text not null | `SHARED`/`PRIVATE` — **[LIVE] UPPERCASE**; composite FK to `inspection_rooms (id, room_scope)` |
| `documented_by_occupancy_id` | uuid not null | **the author. An occupancy, never a user id, never AI** |
| `documented_by_participant_id` | uuid not null | composite FK `(id, inspection_id)` |
| `subject_occupancy_id` | uuid null | CHECK: non-null iff PRIVATE — mirrors `media_privacy_coherent` |
| `category` | text not null | controlled vocabulary (§7) |
| `description` | text not null | **renter-approved text**, ≤ 2000 |
| `location_description` | text null | ≤ 300 |
| `source` | text not null default `MANUAL` | `MANUAL` \| `AI_ASSISTED` |
| `source_ai_observation_id` | uuid null | **no FK in 0035** — 0036 adds it (§5) |
| `status` | text not null default `DOCUMENTED` | `DOCUMENTED` \| `WITHDRAWN` |
| `documented_at`, `created_at`, `updated_at`, `withdrawn_at` | timestamptz | |

**CHECKs:** privacy coherence; `source = 'AI_ASSISTED'` iff `source_ai_observation_id is not null`;
`status='WITHDRAWN'` iff `withdrawn_at is not null`.

### `property_finding_media` (join)

`id`, `finding_id`, `media_id` → **`property_media`, the immutable original**, `role`
(`PRIMARY`/`SUPPORTING`), `created_at`. Unique `(finding_id, media_id)`.

**A derivative is never the evidentiary source.** A poster may be *rendered* for a card; the row
points at the original.

### Status vocabulary — resolving the `CONFIRMED` collision

[REPO] `docs/architecture/move-in-phase-1.md:235-252` reserves `CONFIRMED` to mean *first-hand
assertion*, system-set. Reusing it as a finding lifecycle state would give one word two meanings.
**Decision: `DOCUMENTED | WITHDRAWN` only.** "First-hand" is already implied — every finding is
authored by its documenter. If the response model later needs `CONFIRMED`, it arrives as a derived
projection, not a status value.

### Deferred, per "no table without a first consumer"

- **`property_finding_responses`** (`AGREE/DISAGREE/NOT_SURE/NOT_REVIEWED`) — **defer to 0037.**
  The AI acceptance UI needs only the documenter's own findings. Shipping the response table now
  means shipping the substance-freeze trigger that only exists to serve it.
- **`property_issues` / contributions** — **defer indefinitely.** AI release 1 does not cluster.
- **Report-inclusion booleans** — defer to the report milestone.

### Substance immutability, designed but not enforced yet (§18)

The columns that must freeze once a peer responds are `category`, `description`,
`location_description`, `inspection_room_id`, and the media linkage. **0035 adds no freeze trigger**
— there is nothing to respond yet, and a trigger guarding an empty table is untested weight. 0037
adds `property_finding_guard()` alongside the response table. This is recorded here so 0037 cannot
forget it.

### RLS

SELECT only, `authenticated`:

```
PRIVATE : subject_occupancy_id is the reader's occupancy
SHARED  : documented_by_occupancy_id is the reader's occupancy   (V1 — author-only)
```

Both via `owns_capture_session(...)`, the predicate `property_media` already uses. No INSERT/UPDATE/
DELETE policy — every write is a server action on the service role after an in-code authority check.

**Explicit V1 narrowing:** shared findings are author-only until the response model ships. [LIVE]
there is no household-shared-evidence predicate in the database today, and inventing one inside the
findings migration would create the project's first shared-evidence access path as a side effect of
an AI prerequisite. That decision deserves its own prompt.

---

## 4. 0036 — AI substrate

### `property_ai_runs` — the run **is** the job (§61)

A separate `property_ai_jobs` table would duplicate state and create two places a retry could be
recorded. 0033 already proved a single row can carry queue + retry + result.

`id`, `property_id`, `inspection_id`, `inspection_room_id`, `subject_occupancy_id` (null for
SHARED), `analyzer` (`ROOM_OBSERVATION`), `provider`, `model`, `model_version`,
`prompt_contract_version`, `taxonomy_version`, `processing_contract_version`, `input_fingerprint`,
`status`, `error_class`, `error_code`, `attempt_count`, `max_attempts` (3), `next_attempt_at`,
`callback_token_hash`, `callback_expires_at`, `provider_request_id`, `input_tokens`,
`output_tokens`, `queued_at`, `started_at`, `finished_at`, `created_at`.

**No signed URLs, ever.**

### Status vs error class (§28) — resolved

Prompt 7 proposed six states. **Use four, plus an orthogonal error class:**

```
status      : QUEUED | RUNNING | SUCCEEDED | FAILED | CANCELLED
error_class : TRANSIENT | DETERMINISTIC        (null unless FAILED)
```

`FAILED_TRANSIENT` and `FAILED_DETERMINISTIC` as *states* force every transition rule to be written
twice and make "is this retryable" a property of the state machine rather than of the error. The
retry predicate becomes one clause: `status='FAILED' and error_class='TRANSIENT' and attempt_count <
max_attempts`. Unambiguous.

### `property_ai_observations`

`id`, `ai_run_id`, `inspection_id`, `inspection_room_id`, `subject_occupancy_id` (null for SHARED),
`category`, `description_ai` (≤ 300, **never mutated**), `location_description` (≤ 160),
`confidence_band`, `evidence_quality`, `review_status`, `reviewed_at`,
`reviewed_by_occupancy_id`, `materialized_finding_id`, `created_at`.

**Review status:** `PENDING_REVIEW | ACCEPTED | REJECTED | SUPERSEDED`. No `CONFIRMED`, `VERIFIED`
or `PROVEN` — those words must never appear on a machine output.

**Dropped from Prompt 7's field list:** `severity_hint` (derive urgency deterministically from
category + evidence quality; a model-authored urgency dial is the wrong place for that decision) and
`safety_escalation_flag`.

### `property_ai_observation_media`

`observation_id`, `media_id` → **`property_media` original**, `role` (`PRIMARY`/`SUPPORTING`).
An observation always traces to immutable evidence, never only to a derivative.

### Direction of the observation ↔ finding link (§45)

**`observation.materialized_finding_id`**, unique-where-not-null. One accepted observation yields at
most one finding, enforced by the index. `finding.source_ai_observation_id` also exists (0035) but
carries **no FK until 0036** and is *descriptive*; the uniqueness lives on the observation side.
Writing both in one transaction is fine — the constraint that matters sits on one side only, so
there is no circular enforcement.

---

## 5. Room analysis boundary — the decision you asked me not to accept blindly

**PRIVATE:** the run belongs to the subject occupancy. Only that occupancy's media enters the
context. `subject_occupancy_id` pinned on run and observations. Uncontroversial.

**SHARED:** you preferred *per-participant* media only. **I agree, and the deciding reason is not
simplicity — it is authorship.**

Option B (combine all occupants' shared-room media into one run) produces observations derived from
Ola's footage that Sarah is then invited to accept as *her* assertion. The finding would read
"Documented by Sarah" while its visual basis is someone else's recording. That silently violates
the first-hand rule the whole findings model rests on, and no amount of provenance UI repairs it.

The genuine cost is real and should be stated: two occupants filming one kitchen produce two runs,
two sets of candidates, and duplicated spend on the same stain. That is acceptable — it is the same
cost the product already accepts by refusing majority truth, and §36 already says repeated
detections are not votes.

**Aggregate shared-room analysis is a separate, separately-consented feature.** Not V1.

---

## 6. Input fingerprint, context limits, triggering

```
sha256(join('|', [
  'v1',
  analyzer, prompt_contract_version, taxonomy_version,
  provider, model_version, media_resolution_setting,
  room_context_version,
  sorted(photo_analysis_sha256[]),      // from property_media.sha256 of contributing originals
  sorted(video_analysis_derivative_sha256[]),
  subject_scope_key                      // occupancy id for PRIVATE, participant id for SHARED
]))
```

**Excluded on purpose:** signed URLs, timestamps, run ids, attempt counts — anything that changes
without the semantics changing.

Unique index: `(inspection_room_id, analyzer, subject_scope_key, input_fingerprint)`.
Same evidence + same contract + same subject = one logical run. A browser refresh cannot buy a
second transcode-equivalent spend.

**V1 context limit:** **up to 5 photos + 1 video.** Selection when more exist is deterministic:
**most recent eligible by `server_received_at`, tie-broken by `id`.** No model chooses the input.

**Trigger (§54): explicit renter action — "Review this room".** Not per-photo, not automatic.
Reasons: it produces coherent room-level output; it makes spend visible and intentional rather than
hidden; and it gives a natural place to check AI consent. Automatic post-processing triggering is a
later optimisation, not a V1 default.

**Stale results (§55):** when the fingerprint would change, mark the room's AI review
`OUTDATED` (a projection, not a new column — derived by comparing the stored fingerprint to a
recomputed one). One controlled rerun on renter request. Never an automatic re-charge.

---

## 7. Taxonomy V1 — 12 categories

Trimmed from Prompt 7's brainstorm. Each has a code, a renter-facing label, what qualifies, and what
must never be inferred.

| Code | Renter label | Qualifies | Must NOT infer |
|---|---|---|---|
| `MOULD_LIKE_MARKING` | Possible mould-like marking | dark/green/black spotting or patching resembling surface growth | species, toxicity, health effect, cause |
| `MOISTURE_OR_DAMP_LIKE_MARKING` | Possible damp-like marking | discolouration/tide marks/blistering consistent with moisture | rising damp vs penetrating, cause, severity of structure |
| `WATER_STAIN_LIKE` | Possible water staining | bounded brown/yellow staining typical of past water | active leak, source, ongoing ingress |
| `PAINT_OR_PLASTER_DAMAGE` | Paint or plaster damage | flaking, peeling, blown plaster, patch repair | cause, structural meaning |
| `CRACK_OR_SURFACE_DAMAGE` | Crack-like line or surface damage | visible linear crack or chipped surface | **structural failure, subsidence, safety** |
| `CEILING_DAMAGE` | Ceiling damage | sagging, holes, detached sections | collapse risk |
| `FLOOR_DAMAGE` | Floor damage | lifted//scratched/stained/damaged covering | trip hazard classification |
| `WINDOW_DAMAGE` | Window condition | cracked pane, damaged frame, failed seal, visible condensation between panes | thermal performance, compliance |
| `DOOR_DAMAGE` | Door condition | damage, poor fit, damaged furniture | fire-door compliance, security rating |
| `SEALANT_DAMAGE` | Sealant condition | missing/blackened/lifting sealant at bath, shower, sink, worktop | water ingress behind the surface |
| `FIXTURE_OR_APPLIANCE_CONDITION` | Fixture or appliance condition | visible damage, corrosion, missing parts, detached fitting | electrical/gas safety, function, compliance |
| `OTHER_VISIBLE_CONCERN` | Something else worth noting | anything visible not covered above | anything at all beyond "worth a look" |

**Excluded and staying excluded:** `PEST_EVIDENCE_LIKE` (not establishable from imagery, "evidence"
is loaded in a deposit dispute, false positives are distressing); `ELECTRICAL_VISUAL_CONCERN`,
`PLUMBING_VISUAL_CONCERN`, `FIRE_SAFETY_VISUAL_CONCERN` (folded into
`FIXTURE_OR_APPLIANCE_CONDITION` — a visible detached socket is a fixture observation, not an
electrical-safety assessment); and every legal category.

**Human findings may use `OTHER_VISIBLE_CONCERN` plus free text.** The finding taxonomy is the same
vocabulary but the human is never constrained to what the model can see.

`PROPERTY_CONDITION_TAXONOMY_VERSION = 1`.

---

## 8. Provider output contract V1

```ts
const CandidateV1 = z.object({
  candidate_ref:        z.string().regex(/^c[1-9][0-9]?$/),
  source_media_refs:    z.array(z.string().regex(/^m[1-9][0-9]?$/)).min(1).max(6),
  category:             z.enum(TAXONOMY_V1),
  description:          z.string().min(8).max(300),
  location_description: z.string().max(160),
  confidence_band:      z.enum(["LOW", "MEDIUM", "HIGH"]),
  evidence_quality:     z.enum(["LIMITED", "USABLE", "CLEAR"]),
}).strict();

const ResponseV1 = z.object({
  observations: z.array(CandidateV1).max(5),
}).strict();
```

**`followup_recommended` / `followup_instruction`: dropped from V1** (§36). Release 1 does not
surface follow-ups, and a field with no consumer is a field that drifts. They return with the
evidence-request engine.

**`severity_hint`: dropped.** Urgency is derived deterministically.

`.strict()` everywhere — an unexpected key fails the response. No URLs, no HTML, no markdown, no
UUIDs. Refs resolve **only** against the exact input set; any unknown ref rejects the whole response.

---

## 9. Safety — fail closed

```ts
validateObservationCategory(c)  // in taxonomy v1, else reject
validateObservationLanguage(t)  // forbidden patterns → reject the observation, never rewrite
sanitizeObservationText(t)      // strip control chars, collapse whitespace, enforce length
deriveObservationUrgency(cat, evidenceQuality)  // deterministic, model plays no part
```

**Fail closed, not rewrite.** A regex substitution that turns "confirmed black mould" into "possible
mould-like marking" ships text no layer authored and launders a hallucination into house style.
Reject the observation instead.

**Forbidden-output list lives outside banned-lexicon-scanned product paths** (§38) — the file
necessarily *contains* the forbidden strings. Proposed location: `src/lib/property/ai/policy/`
with an explicit exclusion in `scripts/banned-lexicon.sh`, mirroring how
`src/lib/ai/feedback-safety.ts` already holds its rule table.

Whole-response atomicity (§64/§65): if any candidate fails validation, the **run** fails
`OUTPUT_INVALID` / DETERMINISTIC and **zero** observations persist. No half-valid result.

---

## 10. Human review transactions

**`acceptAiObservation(observationId, approvedText?, approvedCategory?)`** — one transaction:

1. authenticate; resolve the observation
2. `resolveInspectionActor()` — the exact participant/occupancy, the existing helper
3. authorise: observation is `PENDING_REVIEW`; reader is the subject occupancy (PRIVATE) or the
   documenting participant (SHARED); inspection still open
4. insert `property_findings` — `source='AI_ASSISTED'`, `documented_by_occupancy_id` = **the
   renter's occupancy**, `description` = approved text (defaults to `description_ai`)
5. insert `property_finding_media` from the observation's media links
6. update the observation: `ACCEPTED`, `reviewed_at`, `reviewed_by_occupancy_id`,
   `materialized_finding_id`

Any step fails → nothing persists. The unique index on `materialized_finding_id` makes a
double-accept impossible even under a double-submit.

**`rejectAiObservation(observationId, reason?)`** — sets `REJECTED` + reviewer + timestamp. Never
deletes. Never triggers a rerun. The rejected `(fingerprint, category, location)` becomes a
suppression key so the identical candidate is not re-surfaced under the same contract.

**Edit before accept:** `description_ai` is **never mutated**. The finding stores the renter's text.
Both are recoverable; only the human's version is ever presented as the assertion.

**Manual findings (§46):** identical schema, `source='MANUAL'`, `source_ai_observation_id` null.
AI is not a required path into findings, and the manual path ships in 0035 **before** any AI exists.

---

## 11. Video-vs-photo conflict (§56)

There is no disagreement resolution, because there is no disagreement to resolve. One room = one
run = one model call over the whole context. If the model raises a candidate citing the video ref
and not the photo refs, that is simply its source list. **Absence of a candidate is never stored as
a negative finding.** Nothing records "the photo showed nothing".

---

## 12. Provider architecture

**Execution: a second Cloud Run service, `accqui-property-ai`,** distinct from
`accqui-media-processor`. Different dependencies (Vertex SDK vs FFmpeg), different failure modes,
different scaling. Combining them would put a model SDK in the container that touches evidence bytes.

**Auth:** the worker's own service account via ADC. **No downloadable key** — the org policy
`constraints/iam.managed.disableServiceAccountKeyCreation` stays intact. Role: `roles/aiplatform.user`,
verified against current docs at implementation time.

**Media transport: inline.** [MEASURED, Prompt 7] normalized 60 s analysis videos measured
0.12–5.9 MB, realistic ~1 MB. Config `PROPERTY_AI_MAX_INPUT_BYTES` (proposed 12 MB); a derivative
exceeding it fails DETERMINISTIC as `UNSUPPORTED_MEDIA`. **It must never silently switch transport
or storage architecture** — that is how a staging bucket appears without a decision.

**GCS: NO.** Not for V1.

**Callback:** mirrors 0033 exactly — job-scoped high-entropy token, hash-only at rest, expiry,
terminal states, server-side revalidation of the whole payload before persistence. **The AI worker
holds no Supabase credential.**

**Supervisor:** no table. [REPO] Explicit handlers, the same shape as
`process-media-queue`. `PROCESSING_SUCCEEDED(ANALYSIS_VIDEO)` marks the room analysable; the renter's
"Review this room" enqueues.

---

## 13. Feature flags

`PROPERTY_AI_ENABLED`, `PROPERTY_AI_IMAGE_ENABLED`, `PROPERTY_AI_VIDEO_ENABLED`,
`PROPERTY_AI_PROVIDER` (`mock` | `gemini`; production refuses `mock`). All default off; only the
exact string `"true"` enables.

**Model ID is NOT an env var.** [DECISION, §74] It is pinned in versioned code
(`PROPERTY_AI_MODEL_V1`) alongside the prompt contract, because a production env edit that silently
changes model semantics would change what every subsequent run means while the contract version —
and therefore the fingerprint — stayed the same. The env chooses the *provider*; code chooses the
*model*. The effective model returned by the API is recorded per run.

`PROPERTY_AI_ANALYSIS_CONTRACT_VERSION = 1`, `PROPERTY_CONDITION_TAXONOMY_VERSION = 1`.

---

## 14. RLS summary

| Table | Browser policy |
|---|---|
| `property_ai_runs` | **none — deny-all**, like `property_media_processing_jobs` |
| `property_ai_observations` | SELECT: PRIVATE → subject occupancy; SHARED → documenting participant's occupancy. Nothing else. |
| `property_ai_observation_media` | SELECT: via the parent observation |
| `property_findings` | SELECT: PRIVATE → subject; SHARED → author (V1) |
| `property_finding_media` | SELECT: via the parent finding |

No INSERT/UPDATE/DELETE policy on any of them.

---

## 15. Dependency graph

```
0034 ─────────────────────────────► (independent, ship first)

0031, 0029 ──► 0035 findings ──► manual finding UI
                    │
0033 ───────────────┴──► 0036 AI substrate ──► mock provider ──► review UI
                                                     │
                                        Vertex spike (synthetic media)
                                                     │
                                              Gemini adapter
                                                     │
                                          Cloud Run AI worker
                                                     │
                     processing enabled + evaluation + data-handling gates
                                                     │
                                          AI production activation
```

---

## 16. Implementation phases

| Phase | Scope | Model spend |
|---|---|---|
| **A** | 0034 + storage-seam guard | none |
| **B** | 0035 + manual findings (server actions, RLS script, UI) | none |
| **C** | 0036 + mock provider + full orchestration | none |
| **D** | Renter AI review UI on the mock | none |
| **E** | Vertex spike, synthetic/internal fixtures only | tiny, no renter media |
| **F** | Gemini adapter behind flags | gated |
| **G** | Cloud Run AI worker | gated |
| **H** | Evaluation + data-handling gates → activation | gated |

Phases A–D deliver a complete, testable AI pipeline **before a single model call**.

---

## 17. Model/region spike questions (Phase E)

Synthetic fixtures only. No renter media. Answer each with a recorded result, not a doc citation:
exact model ID callable at europe-west2; H.264-in-MP4 acceptance; inline video ceiling (binary
search); structured output **and** video in one request; whether `responseFormat` or the deprecated
`responseSchema` works today and whether unsupported keywords are silently ignored; safety-filter
behaviour on ordinary bedrooms and bathrooms plus the wire shape of a block; whether
`videoMetadata.fps` takes effect; latency and token cost on realistic clips; and the retention
controls (`store`, caching TTL, abuse-log posture, "Advanced AI" designation).

---

## 18. What this prompt did NOT do

No migration written. No Gemini call. No Vertex enablement. No GCS. No Cloud Run AI service. No AI
flag. No model spend. `PROPERTY_MEDIA_PROCESSING_ENABLED` remains `false`.
