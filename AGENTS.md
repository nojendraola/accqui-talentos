<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Team coordination

Before planning or changing Accqui, read these checked-in sources of truth:

- `docs/TEAM_HANDOFF.md` — current repositories, release state and start/finish checklist.
- `docs/DECISIONS.md` — accepted commercial and technical decisions; do not silently reverse them.
- `docs/WORKSTREAMS.md` — ownership, branch boundaries, dependencies and integration order.
- `docs/architecture/rewards-web-v1.md` — Rewards web architecture and launch controls.

Use one branch and one pull request per workstream. Never share an uncommitted working tree,
push directly to `main`, or use a conversation transcript as the only record of a decision.

# Accqui Move-In (property-first) — invariants

Scope note: migrations 0027 (property/occupancy), 0029 (inspections), 0030 (proximity
gate + capture sessions), 0031 (photo evidence), 0032 (room walkthrough video), 0033
(media processing jobs + derivatives), 0034 (derivative access narrowing), 0035 (human findings)
and 0036 (AI runs + candidate observations) are all APPLIED and runtime-verified. AI, findings,
property issues and reports do not exist yet — do not build them ahead of their prompt.
Poster and analysis derivatives now EXIST as schema and as a verified dark pipeline, but
processing is OFF: `PROPERTY_MEDIA_PROCESSING_ENABLED=false`, and Netlify has no working
Google credential (see below).
Full design: `docs/architecture/move-in-phase-1.md`.

## Jurisdiction
Accqui Move-In Phase 1 supports England properties only. Jurisdiction is persisted on the
property and must never be inferred ad hoc inside downstream features.
Scotland, Wales and Northern Ireland are OUT OF SCOPE for Phase 1 — do not build fallback
logic, jurisdiction-specific branches, or Northern Ireland anchor handling for them.
`country_code` ('GB') and `jurisdiction` ('ENGLAND') are different things — all four UK
nations are 'GB'. Resolve jurisdiction once, at property creation, from provider metadata,
and fail closed when it cannot be established. Never infer it from an address string.

## Collaboration boundary
`property_id` is the collaboration boundary. `tenancy_id` is legal lineage and must NEVER be
an access input. A room-by-room HMO is one property, several concurrent tenancies, and ONE
household — so no predicate may assume "same tenancy = same household" or "different tenancy
= no access". There is no `getTenancyHousehold()` in this codebase, and there must not be.

## Temporal access
Joining a property never backdates evidence access. Occupancy periods are security
boundaries. Property identity alone never grants access to evidence captured before the
occupancy began. Historical shared evidence requires temporal overlap under the evidence
policy; property membership alone is never sufficient.

## Property status
Property status is lifecycle metadata, never an authorization shortcut. ARCHIVED means
"out of normal new workflows", not "unreadable". Never branch on it to decide access.

## Occupancy provenance
`property_occupancies.occupancy_source` records how the relationship was created. It is
server-controlled provenance — the browser never chooses it — and never an access
predicate. `SELF_CREATED` and `INVITATION` are the only values; do not add one without an
implemented creation path.

## Occupancy periods
`ends_on` is the INCLUSIVE last day. Convert once, via `public.occupancy_period()` in SQL and
`src/lib/property/occupancy.ts` in TypeScript — never rewrite date arithmetic inline. Bounds
are half-open, so occupant A ending 31 Aug and occupant B starting 1 Sep do NOT overlap.
`status = 'active'` is NOT the read predicate: 'ended' still reads, because the record exists
to be produced after the tenancy ends.

## Inspections
`property_inspections` are PROPERTY-scoped. tenancy_id is never the collaboration
boundary — a room-by-room HMO is three tenancies, one property, one inspection.
Every inspection has a bounded, non-null window (`window_starts_at`/`window_ends_at`,
max 90 days). Never use an open-ended inspection range.
Inspection participants reference `property_occupancies`, never bare user IDs — the
same person may occupy the same property in two separate periods.
An occupant joining later never gains ordinary access to an earlier inspection by
property membership alone; their occupancy period must overlap the window.
PRIVATE inspection rooms can only be claimed by the temporally valid assigned
occupancy — compare the assignment period to the inspection window, never "who has
the room now".
Room claims are coordination with a TTL. Never a lock, never an evidence right, never
silently stolen from a live holder.
`inspection_rooms` snapshot room scope/name/type at creation; editing `property_rooms`
later must not rewrite a running or historical inspection.
COMPLETED and CANCELLED are terminal. Room workflow completeness is not evidence
completeness — keep the two separate.

## Capture gate
Official property Move-In capture requires a successful server-authoritative
proximity gate. No pass = no capture session = no capture. There is no gallery
fallback, no "unchecked" capture and no second-class capture class.
Accuracy is evaluated BEFORE distance — a poor fix is a poor fix, not a claim that
someone is elsewhere.
The EXISTENCE of a capture_sessions row is the record that the gate passed. Never
add an is_verified / is_official / location_checked boolean.
Capture sessions are participant-scoped and expire. A session grants NO
private-room authority — room authorization is a separate check, every time.
A session is never extended; re-checking creates the next one.
Capture uses `getUserMedia` only. Never add an `<input type="file">` or any
gallery path to the property capture surface — a gallery image could have been
taken anywhere, which would void the gate.
The feature flag is checked in the SERVER ACTION, not only in the UI.
The camera surface mounts under a LIVE session, never under "a check passed
earlier". Liveness is derived from `expiresAt` against the clock on every
render — never stored as a flag, and an unparseable expiry reads as not-live.
Gating only the button is not enough: the mounted camera must go too.
Camera teardown must survive async. `getUserMedia` and `toBlob` both resolve
after the fact, so a close/unmount mid-flight must invalidate the result rather
than install it — otherwise a live stream re-attaches to a dead component and
the recording indicator never goes out.
Never `Number()` a client-supplied accuracy: `Number(null)` is 0, which is the
strongest possible claim. Absent accuracy must fail the gate, not pass it as a
perfect fix. Accuracy is stored through `recordableAccuracyMetres()` — the
provenance columns are `numeric(8,2)` and an overflow loses the whole attempt
row, converting a precise refusal into a generic error.

## Photo evidence (0031)
Every media write resolves the EXACT inspection actor context via
`resolveInspectionActor()`. Never use generic current-property authority to choose an
occupancy: a person can occupy one property in two separate periods, and the
participant row — not "most recent" — selects which one is acting. Two enrolled
periods for one user is ambiguous and fails closed rather than tie-breaking.
A capture session is NECESSARY but NOT SUFFICIENT. Re-authorise participant,
inspection, room and privacy context for EVERY media item; a room claim may lapse, a
participant be revoked or an inspection close between opening the camera and saving.
An expired room claim does NOT block a save — a claim is coordination, never an
evidence right. An invalid private-room assignment, a closed inspection, a revoked
participant and an expired capture session all DO.
`property_media` privacy is pinned at INSERT. `room_scope_snapshot` and
`subject_occupancy_id` are frozen there and never derived later from
`property_rooms.scope`, the current assignment or today's housemate list — a bedroom
reassigned next year must not change who last year's photograph belonged to.
Original evidence bytes are IMMUTABLE: never resize, annotate, re-encode, overwrite or
replace an original. Derivatives are separate objects at their own keys, regenerable,
and are not part of the integrity claim. A failed thumbnail never invalidates an
original.
The client never chooses the object path, the room scope or the subject occupancy.
Paths are built from validated UUIDs only, so traversal is unrepresentable.
SHA-256 is computed by the server from the STORED original, never trusted from the
browser, and `server_received_at` comes from the server clock — `client_captured_at` is
device-reported metadata and is never presented as proven.
No gallery, no `<input type="file">`, no drop zone, no paste-upload on the property
capture surface. `getUserMedia` only.
Immutability and erasure are separate concerns: READY freezes provenance but the
PURGE_REQUESTED → PURGED path must stay reachable.

## Video evidence (0032 — APPLIED, runtime + storage verified)
Video is `property_media`, not a parallel evidence system. A walkthrough is a row with
`media_type = 'VIDEO'`, sharing lineage, privacy pinning, immutability, RLS, idempotency
and the reaper with photos. There is no `property_videos` table and there must not be —
two evidence systems drift, and the newer one drifts toward being weaker.
Move-In video is live `MediaRecorder` capture only. Never add a video gallery, file
import, drop zone or paste path. A browser that cannot record gets the honest "continue
with photos" message, never a fallback that would void the capture model.
Audio is DISABLED for room walkthroughs (`audio: false`). An audio track found in stored
bytes is a provenance failure, not a preference — a microphone in someone's home records
conversations and third parties who never agreed.
Original video is immutable. Poster and analysis copies are derivatives at their own
keys, regenerable, and outside the integrity claim.
Video finalisation must independently probe the stored bytes. MIME headers are not
evidence: the upload path is a signed URL a caller can drive by hand. Measured reality —
streaming WebM carries NO header duration and fragmented MP4 reports `mvhd` 0, so the
probe needs container-specific fallbacks, not a single header read.
`property_media_guard()` freezes an EXPLICIT column list. Any migration adding a
provenance column MUST extend it — a column added later is otherwise mutable after
READY. This was caught by the 0032 dry run and is the reason 0032 replaces the function.
Video may only start when the capture session outlives the maximum recording plus an
upload allowance. Never extend a session to permit a recording; re-check location.

## Media processing (0033 — APPLIED, verified live, feature OFF)
Processing is ENRICHMENT, never a precondition. If Google Cloud is unreachable, the flag is
off or the dispatcher credential is missing, a walkthrough still becomes a READY original
with its SHA-256 intact — only the poster and analysis copy are delayed. `enqueueVideoProcessing`
is fire-and-forget and never throws into finalisation.
`PROPERTY_MEDIA_PROCESSING_ENABLED` defaults to FALSE and is checked in the server path, not
only the UI. Only the exact string `"true"` enables it.
Cloud Run receives NO Supabase credential, NO service-role key, NO CRON_SECRET and nothing
identifying the property or the people in it — only signed capabilities for exactly the
objects it may touch, and a job-scoped callback token. Widening that payload is how a
transcoding worker becomes an evidence-access path.
Derivative object paths are SERVER-CHOSEN and contract-versioned. The callback compares
reported paths against the assigned ones, so a compromised worker cannot point a derivative
row at another media item's bytes.
The callback re-derives SHA-256 and byte length from the STORED object. Width, height and
duration are worker-reported metadata, bounds-checked but not re-measured — treat them like
`client_captured_at`, never as proven. This is only acceptable because derivatives are
outside the integrity claim.
Signed-upload UPSERT INTENT IS BAKED INTO THE TOKEN. Measured: `x-upsert: true` on the PUT
has no effect, and minting without upsert is REFUSED once the object exists — so a retry
after a partial success could not upload at all. Originals mint via
`createUploadAuthorization` (never upsert), derivatives via
`createDerivativeUploadAuthorization`. Two methods, not a boolean, so an original cannot be
made overwritable by passing the wrong argument.
Jobs are claimed from QUEUED ONLY. The 0033 guard allows FAILED → QUEUED but not
FAILED → DISPATCHED, so re-running a failed job is a deliberate re-queue, never a side effect.
SUCCEEDED is terminal: a replayed callback is a no-op, not a second commit.
Cloud Run needs CPU ALWAYS ALLOCATED (`--no-cpu-throttling`). The worker answers 202 and
transcodes afterwards; with default throttling that background work is frozen and the job
silently produces nothing. This was observed, not assumed.
Storage and callback SSRF allowlists are SEPARATE (`ALLOWED_STORAGE_HOSTS` /
`ALLOWED_CALLBACK_HOSTS`). One names the Supabase project holding evidence, the other names
our own application; sharing one list either rejects every callback or admits a host that
must never serve evidence bytes.
`property_media_derivatives` has NO `property_id`, `inspection_id`, `width_px`, `height_px`
or `produced_by_job_id`. It has `width`/`height` and reaches lineage through `media_id`
alone — which is also what the RLS policy joins on, so there is no second copy of the
access-relevant facts to drift. Do not hand-write row types for these tables; a pending-schema
shim once declared these exact wrong columns and hid the bug from the compiler.
The derivative SELECT policy has no `derivative_type` predicate, so ANALYSIS_VIDEO metadata
is uploader-readable on the same terms as POSTER. Bytes stay unreachable regardless.
Netlify → Cloud Run production identity is UNRESOLVED: the org enforces
`constraints/iam.managed.disableServiceAccountKeyCreation` and Netlify workload OIDC is
unverified. Do not weaken that policy and do not create a service-account key.

## Findings (0035 — APPLIED)
A finding is a HUMAN assertion: a renter chose to document a condition. Never AI truth, never
majority truth, never a legal conclusion. `documented_by_occupancy_id` is an OCCUPANCY, never a
user id and never AI — `inspection_participants` has no `user_id`, so the occupancy is the only
correct route to a person, and it is what survives someone occupying the same property twice.
Status is `DOCUMENTED | WITHDRAWN` only. `CONFIRMED` is NOT reused: it already means "first-hand
assertion" in the consensus design, and one word must not carry two meanings.
`source` is `MANUAL | AI_ASSISTED` since 0036. An AI-assisted finding MUST name its observation and
a manual one MUST NOT — the coherence CHECK enforces both directions, so a row cannot claim an
origin no code path could have produced.
Privacy is pinned and STRUCTURAL: `(inspection_room_id, room_scope_snapshot)` composite-FKs to
`inspection_rooms (id, room_scope)`, so a finding claiming a scope its room does not have cannot
be written. SHARED has no subject; PRIVATE must name one. The server derives both — the browser
never sends scope, subject, participant, occupancy, property, source or status.
Findings link to the ORIGINAL `property_media`, never to a thumbnail, poster, analysis image or
analysis video. Lineage is checked by a trigger, not a composite FK, because `property_media`
exposes only `PRIMARY KEY (id)`; adding uniques to a live evidence table to enable that join
would be schema churn on the most sensitive table in the system.
A finding with NO media is allowed. A renter may document a smell, a draught or a missing item,
and requiring a photograph would let the evidence model decide what counts as a condition.
Withdrawal is a state transition, never a delete: the row, its evidence links, the media and the
audit trail all survive. Un-withdrawing is refused.
V1 read access is DOCUMENTER-ONLY, including for SHARED rooms. There is no live
household-shared-evidence predicate in this database, and inventing one inside a findings
migration would create the first shared-evidence access path as a side effect. Widening is a
one-line policy change; a finding somebody has read cannot be un-read.
Renter text is NOT run through the AI cautious-language validator. That layer exists to stop a
MODEL overclaiming; applying it to a person's first-hand account of their own home would be the
product editing the renter.

## Derivative access (0034 — APPLIED)
Browser-readable: PHOTO_THUMBNAIL, VIDEO_POSTER (READY only).
Internal-only: PHOTO_ANALYSIS, VIDEO_ANALYSIS.
Enforced in TWO places because one is not enough. The DB policy on
`property_media_derivatives` is POSTER-and-READY only. But PHOTO derivatives are COLUMNS on
`property_media` (0031: `thumbnail_object_path`, `analysis_object_path`, `derivative_status`),
and Postgres has NO column-level RLS — so no policy can hide the 1600 px analysis image. That
half lives in `canReadEvidenceDerivative()` plus
`createDerivativeReadAuthorization()`, which take a KIND rather than a path, so a caller cannot
ask for "the object at this path" at all. Never call `createSignedUrl` outside the storage seam.
The two derivative systems are a known duplication; converging photos into
`property_media_derivatives` is processing-contract-v2 work, not a privacy fix.

## AI observations (0036 — APPLIED, feature OFF)
A model NEVER creates property truth. It produces CANDIDATE OBSERVATIONS; a renter accepting one is
what creates a finding, and the finding is authored by them. `property_ai_observations` has no
author and no CONFIRMED/VERIFIED/PROVEN state, and never will.
`description_ai` is FROZEN — never edited, not even when the renter rewrites the text before
accepting. That edit lands on the finding. Keeping both is what makes "the model said X, the renter
documented Y" answerable later.
The RUN IS THE JOB. No separate jobs table: one row carries queue state, attempts, retry
eligibility, provider metadata and result.
Status and error class are ORTHOGONAL: `status = FAILED` plus `error_class = TRANSIENT|DETERMINISTIC`.
Do not reintroduce FAILED_TRANSIENT/FAILED_DETERMINISTIC as states — that writes every transition
rule twice and makes retryability a property of the state machine rather than of the error.
ONE authoritative direction for the finding link: `property_findings.source_ai_observation_id`,
UNIQUE where not null. There is deliberately no `materialized_finding_id` on the observation — a
circular FK pair can drift; one direction cannot disagree with itself.
V1 analyses ONE participant's own media, even in a SHARED room, and the participant is part of the
run's unique key. Aggregating housemates' footage would mean candidates derived from Ola's
recording being accepted by Sarah and presented as Sarah's first-hand assertion.
The observation SELECT policy reads `requested_by_occupancy_id` OFF THE ROW. It must NEVER traverse
to `property_ai_runs`: that table is deny-all, a policy body is evaluated under the querying role's
RLS, and an EXISTS over a deny-all table is unsatisfiable for everyone — it hid every observation
from the person who requested it. Caught by the 0036 dry run. Drift is prevented structurally by
the composite FK to `property_ai_runs (id, requested_by_occupancy_id)` plus the guard.
The model NEVER sees an original. Photos enter as the bounded analysis derivative, video as
ANALYSIS_VIDEO; a photo whose derivative is missing is OMITTED, never downgraded to the original.
Context is capped at 5 photos + 1 video, chosen `server_received_at DESC, id DESC`.
The provider receives NO address, name, coordinates, occupancy, participant, UUID — and not the
room SCOPE either, which decides who may see an observation but says nothing about how a stain
looks. Media is addressed by opaque `m1`…`m6`; an output ref that was never supplied rejects the
whole response.
Safety FAILS CLOSED. Forbidden certainty rejects the run; it is never rewritten. Rewriting would
ship text no layer authored and then invite a renter to adopt it as their own assertion.
Model SDKs may only be imported from `src/lib/property/ai/providers/` — enforced by ESLint. The
model ID is pinned in code, never an env var: an env edit changing model semantics while the
contract version and fingerprint stayed identical would silently change what every run means.
The mock provider is REFUSED when `NODE_ENV=production`.

## Remote AI execution (0037 — APPLIED, chain VERIFIED, AI STILL OFF)
A SUCCESSFUL AUTHENTICATED DISPATCH IS NOT SUCCESS. Cloud Run answers 202 and does the model
call afterwards; the job succeeded only when the CALLBACK has committed validated observations
into Supabase. Never report a 202 as a result.
`property_ai_run_media` is the CANONICAL provenance for callback resolution. The callback must
NEVER call `buildRoomAnalysisContext()` to work out what `m1` meant — that selects
`server_received_at DESC`, so a photo captured while the model was thinking would silently shift
every ref and the observation would cite evidence the model never saw. Verified end to end: a
newer photo added mid-run left the frozen mapping and the committed links untouched.
`dispatched_at` carries the whole spend-safety story. NULL on a stale RUNNING run = never sent,
safe to requeue. NOT NULL = the provider outcome is UNKNOWN and must never be blindly re-run;
the reaper fails it as `UNKNOWN`/DETERMINISTIC so nothing retries it. At-most-once model spend
and at-least-once delivery genuinely conflict — this column is how that is stated honestly.
Callback auth is a RUN-SCOPED capability, never CRON_SECRET: 256-bit token, only its SHA-256
stored, constant-time compare, TTL 900s derived from the 420s worker timeout. An unknown run and
a wrong token return the SAME 401, so the route is not a run-id oracle. Replay is idempotent;
a conflicting callback against a SUCCEEDED run is 409 and committed truth wins.
Two allowlists stay SEPARATE — `ALLOWED_DOWNLOAD_HOSTS` (Supabase Storage) and
`ALLOWED_CALLBACK_HOSTS` (our app). Sharing one list is the 6C bug: it either rejects every
callback or admits a host that must never serve evidence bytes.
Production Netlify → private Cloud Run identity is STILL UNRESOLVED. DEV dispatch uses a
developer's own gcloud identity token via `scripts/ai-dev-dispatch.ts`. Do not solve this with a
service-account key or by making the worker public.

## Gemini provider (0037-free, IMPLEMENTED, AI STILL OFF)
`src/lib/property/ai/providers/gemini.ts` is the ONLY file in the property domain that may
touch a model SDK. `gemini-contract.ts` beside it is pure — prompt, schema, finish-reason and
error mapping — so the truncation, refusal and `role` regressions run with no credential and
no spend. The ESLint boundary now blocks DYNAMIC `import()` too: measured, `no-restricted-imports`
sees only static imports, so the guard had a bypass shaped exactly like the thing it forbids.
`maxOutputTokens: 8192`, `thinkingLevel: "LOW"`, temperature 0. LOW is MEASURED, not assumed:
across 3 repeats it detected 5/12 vs MEDIUM's 4/12 with 0 false positives at both, for 41% of
MEDIUM's thinking tokens (`scripts/ai-spike/thinking-level-results.json`).
The thinking level is INSIDE `GEMINI_MODEL_VERSION` and therefore inside the input fingerprint —
changing how much a model reasons changes what its output means, so it must invalidate prior runs
exactly as a model change does.
`finishReason` is inspected BEFORE the body is parsed. `MAX_TOKENS` -> OUTPUT_INVALID +
`OUTPUT_TRUNCATED` detail, DETERMINISTIC — never TRANSIENT, because 0036's retry machinery would
re-run an identical request and fail identically. Provider refusals -> SAFETY_REJECTED.
Credential failure -> PROVIDER_AUTH (it has no HTTP status and used to fall through to UNKNOWN).
Bytes are INJECTED via `loadMedia`; the provider never reaches into storage, never sees an
original, and no signed URL is ever handed to Google. No GCS. Auth is ADC only — no API key, no
service-account JSON. Production resolves gemini with NO auth override; the seam exists so a dev
machine can inject a keyless short-lived token.
A misconfigured gemini NEVER falls back to the mock — it resolves to null and the run fails
visibly. Silent substitution would offer a renter invented observations about their own home.
0036 needed NO migration: every mapping lands on an existing `error_code`. Token usage is NOT
persisted — `property_ai_runs` has no columns for it. Persisting usage or the finer
`OUTPUT_TRUNCATED`/`PROVIDER_REFUSED` detail is what a 0037 would be FOR; it was not done.

## Vertex/Gemini spike (measured, NOTHING SHIPPED)
Findings only — no provider exists, no flag is on. Full report: `docs/architecture/vertex-gemini-spike.md`.
`role: "user"` is REQUIRED on every `contents` entry; the v1 reference calls it optional with a
"user" default and every model/endpoint pair 400s without it.
Size `maxOutputTokens` for THINKING PLUS ANSWER, not the answer: reasoning consumed 76–84% of
output, so 2048 truncated the 5-photo+1-video payload nondeterministically — the same request at
the same cap both succeeded and failed. Use 8192. Branch on `finishReason` BEFORE parsing, because
truncation emits a valid-looking PREFIX, not empty output. `MAX_TOKENS` is DETERMINISTIC, never
`TRANSIENT` — 0036's retry machinery would re-run an identical request and fail identically.
Inline `inlineData` video works; V1 needs no GCS bucket. `gemini-3.5-flash` is reachable on-demand
at `europe-west2` despite the PayGo table omitting it. `gemini-2.5-flash` collapsed 94% of
observations into `OTHER_VISIBLE_CONCERN` and is unsuitable.
Recall is UNESTABLISHED: fixtures are synthetic ffmpeg geometry, so the clean-room false-positive
result transfers but the detection rate does not. No renter-facing quality claim rests on this.

## Coordinates
The browser NEVER supplies trusted property coordinates. They come only from a server-side
address-provider response, through the seam in `src/lib/address/`. Never add a second address
or maps provider to obtain a field the current one already returns.
`property_address_anchors` is RLS-on with ZERO policies — deny-all, service-role only. Do not
add a policy to it. Never put a coordinate in an audit payload, an API response, or a log.
Precise DEVICE coordinates live only in `capture_gate_attempt_location`, also deny-all.
`capture_gate_attempts` holds the DECISION and carries no coordinates by design.
Never return distance, accuracy, effective radius or coordinates to a renter.

## Rooms
`scope` has NO DEFAULT anywhere. An unclassified room fails closed. Only PRIVATE rooms may be
assigned to an occupancy, and a room's scope cannot change once it has been assigned.

## Invitations
`proposed_starts_on` is set by the inviter and bounded at insert: not before the inviter's own
start, not more than 30 days back, not more than 365 days forward. The invitee never supplies
a date. Historical corrections need a separate audited workflow — do not widen these bounds.
Invite tokens are `sha256(token + OTP_PEPPER)`; fail closed when the pepper is absent.

## Writes
Every write goes through a server action on the service role AFTER an in-code authority check.
The service role bypasses RLS, so a missing check is a missing boundary. Client-supplied ids
are untrusted lookups, never assertions. The property tables carry SELECT policies only.

## Legacy
`move_in_records` / `move_in_rooms` / `move_in_photos` (migration 0012) are FROZEN V1. No
re-parenting, no migration, no rename, no schema mutation. The property-first system coexists.
V2 tables are `properties` / `property_*` — never `move_in_*`.

## Migrations and tests
One numbered file, wrapped in a transaction, applied manually, verified by column counts,
registered in `docs/DB_BASELINE.md`. Never emit a `drop policy` against `storage.objects` —
policy names are a global namespace and a careless drop silently destroys V1's policies.
Vitest (`npm run test:unit`) covers pure domain logic ONLY. It cannot test RLS and must never
be described as if it does; policies are checked by `scripts/verify-0027-rls.sql` against a
real database.
