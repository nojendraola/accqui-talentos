# Accqui Move-In (property-first) — Phase 1 Architecture

Status: **agreed architecture, not yet implemented.** No migration in this document has been
written or applied. Supersedes nothing: the V1 Move-In Record (migration 0012) is frozen and
untouched.

Renter-facing name: **Accqui Move-In** / **Move-In Record**. "Verification" is an internal
technical concept only (`verification_status`, `location_verified_at`, `capture_verification`).
`scripts/banned-lexicon.sh` is extended to cover the new surface, never weakened.

---

## 1. What this is

A property-first evidence system. A physical UK rental property is the root entity. The people
living in it collaboratively document its condition at move-in, with AI assistance that proposes
but never asserts.

Priority order for every design trade-off (in this order, highest first):

1. correct property identity
2. correct privacy boundaries
3. correct evidence provenance
4. reliable collaboration
5. secure capture
6. human-controlled AI
7. reproducibility
8. resilience
9. observability
10. scale optimisation

Every abstraction below has a concrete boundary or a named future replacement reason. Anything
that had neither was deferred.

---

## 2. The spine: `property_occupancies`

**One row = "this human lived at this property for this period, under this role, optionally
under this tenancy."**

The V1-shaped model reached the property *through* the tenancy. That is fatal for a room-by-room
HMO: three housemates hold three different `tenancy_id`s at one property, so any predicate rooted
in tenancy identity partitions the household into three silos and shared-area collaboration
returns zero rows.

Inverting the root fixes it:

| Column | Role |
| --- | --- |
| `property_id` **NOT NULL** | **WHO CAN COLLABORATE.** The primary collaboration boundary. Never derived from tenancy. |
| `tenancy_id` **NULLABLE** | **WHICH LEGAL PERIOD THIS EVIDENCE BELONGS TO.** Pinned onto every evidence row as lineage. Never consulted by any access predicate. |

Both axes survive with strictly separated jobs. Collapsing them breaks the HMO; removing
`tenancy_id` breaks the deposit-dispute lineage that makes the evidence worth having.

A nullable `tenancy_id` also admits three real shapes the tenancy-rooted model could not express:
a permitted occupant (partner, adult child) not named on any agreement; a renter using Accqui
before their agreement exists; and an occupant whose legal instrument changes mid-residency
(fixed term rolling to statutory periodic) without their evidence continuity being interrupted.

### Status, and the one counterintuitive rule

`status ∈ (pending | active | ended | revoked)`

- `pending` — invited, not yet accepted. No read, no capture.
- `active` — accepted and resident.
- `ended` — moved out. **Still reads** the evidence from their own overlapping window.
- `revoked` — added in error or removed. Loses read; their already-captured evidence stays
  visible to peers.

**The access predicate is therefore NOT `status = 'active'`.** A move-in record whose entire
purpose is to be produced at move-out, or in a deposit dispute eighteen months later, must
survive the tenancy ending. `ended` retaining read is the most product-critical line in the model.

The asymmetry is deliberate: a viewer must be `active|ended`; a capturer may also be `revoked`
(so removing someone cannot erase the evidence they contributed).

### Period semantics

`starts_on` / `ends_on` are `date`, because occupancy is legally date-granular ("term commences
1 September 2026"), while capture is `timestamptz`. `ends_on` is the **inclusive last day**.

The date-to-instant conversion happens in exactly one function, `occupancy_period()`, so there is
exactly one place an off-by-one can live. Bounds are half-open `[)` in `Europe/London`.

Half-open is what makes back-to-back tenancies (A ends 31 Aug, B starts 1 Sep) yield **no**
overlap. Closed bounds would manufacture a spurious one-day co-residency and leak evidence
across a turnover.

### Person-scoped, not account-scoped

Every evidence row references an **occupancy id**, not a user id. That lets the same human occupy
the same property twice (left, came back) with two cleanly separated evidence periods.

---

## 3. Access model

Two positive branches, never a negation. Identical policy text on `property_media` and
`property_findings`:

```
(room_scope = 'shared'
   AND can_view_shared_evidence(property_id, capturing_occupancy_id)   -- conjunct A
   AND can_view_inspection(inspection_id))                             -- conjunct B
OR
(room_scope = 'private'
   AND can_view_private_evidence(subject_occupancy_id))                -- identity IS the bound
```

- **Shared** requires *both* conjuncts: the viewer co-resided with the capturer, **and** the
  viewer's occupancy overlapped the inspection window. Conjunct A alone leaks across a turnover;
  conjunct B alone leaks a departed housemate's captures.
- **Private** does no overlap test at all. Identity is the bound. `room_occupancy_assignments`
  feeds `subject_occupancy_id` at INSERT and is **never traversed at read time** — which is why
  "who holds the bedroom now" cannot reach back and reopen last year's evidence.

All helpers are `SECURITY DEFINER` with an empty `search_path`, following the existing `is_admin`
precedent. An INVOKER helper would recurse infinitely, because `property_occupancies` itself has
RLS.

**`room_scope` is pinned onto every evidence row at insert.** It is never derived at read time.
`property_rooms.scope` is `NOT NULL` with **no default**, so an unclassified room fails closed.

Two things deliberately have **no edge into the read path**: `tenancies` (pinned as lineage, never
read by a predicate) and `inspection_participants` (membership is not a read grant). Both absences
are load-bearing.

---

## 4. Location: a hard capture gate

Capture either happens or it does not exist. **There is no second-class capture.** The
`capture_class` concept is removed entirely.

Internal states:

| State | Capture | Renter sees |
| --- | --- | --- |
| `PROXIMITY_PASSED` | enabled | proceed |
| `PROXIMITY_FAILED_DISTANCE` | disabled | "You appear to be away from the property" + retry |
| `PROXIMITY_FAILED_ACCURACY` | disabled | "Your position is too imprecise" + actionable guidance |
| `PROXIMITY_PERMISSION_DENIED` | disabled | how to enable location, retry later |
| `PROXIMITY_NO_PROPERTY_ANCHOR` | disabled | resolution flow (§5) |

A renter with a failing gate may still access the dashboard, invite occupants, configure rooms,
view the inspection, and review existing evidence. They cannot create new capture evidence.

`capture_gate_attempts` records every attempt. `capture_sessions` **exists only if the gate
passed** — the absence of a session is the enforcement, not a flag on it.

Accuracy is checked **before** distance: a 2 km accuracy circle centred on the front door is not
evidence, and "your position is too imprecise" is fairer and more actionable than "you are not at
the property".

Enforcement is server-side at signed-URL mint time, re-read from the database. The UI state is a
convenience, never the control.

### The claim we make

Internal canonical statement, and the only assertion permitted:

> The device location satisfied Accqui's configured property-proximity check at capture time.

We never claim the location is impossible to fake, physically guaranteed, tamper-proof, or
certified. The gate's input is client-supplied and a determined user can lie to it; the honest
claim is about *which check ran*, not about physical presence.

---

## 5. Property coordinates

Coordinates are established **server-side from a trusted address-provider response**. The browser
never supplies trusted property coordinates.

`property_address_anchors` is a deny-all child table (RLS on, zero policies). It stores latitude,
longitude, provider address id, UPRN, normalised address, and a computed `precision` classification.

The existing address route currently discards the coordinate and UPRN fields the provider already
returns. Extending it — behind an `AddressProvider` abstraction so the provider can change — is a
prerequisite of enabling the gate.

**Anchor quality policy:** we do not silently fall back to postcode-centroid coordinates when
their error would invalidate the configured radius. A property with no adequate anchor gets
`PROXIMITY_NO_PROPERTY_ANCHOR` and a resolution flow, not a quietly loosened radius.

Explicitly handled: missing coordinates, low-quality coordinates, brand-new properties absent
from the provider, and Northern Ireland dataset differences.

---

## 6. Capture provenance and location retention

Retention is configurable via `CAPTURE_LOCATION_RETENTION_DAYS`. **No hardcoded default is
encoded as policy** — the production value follows the agreed privacy/DPIA position and must be
set before real-user activation (see `docs/privacy/move-in-launch-readiness.md`).

Precise coordinates live in `capture_gate_attempt_location` (deny-all, service-role only, audited
read path) and are isolated from: analytics, the property timeline, housemate-visible APIs,
general audit payloads, AI context, and reports.

We retain enough to **reproduce why a decision passed**: the anchor used, reported accuracy, the
effective radius applied, computed distance, the decision, and the algorithm version. The
effective radius is persisted (not the base), so the decision is recomputable from the row.

**An access audit records who, when, which row, and why — never the values.**

### EXIF is part of this problem, not a detail

The largest store of precise location in this system is not a column — it is the GPS EXIF inside
the captured image. Because the gate requires location services to be ON, it structurally
maximises the probability that every evidence object carries embedded coordinates.

The EXIF policy is therefore structural and decided before media lands: on upload confirmation,
while the bytes are already in memory for the SHA-256, the GPS tags are stripped and the
canonical evidence object is the stripped one. `exif_taken_at` and an `exif_gps_present` boolean
are recorded; digests are computed so the derivation is auditable.

---

## 7. Evidence provenance

Immutable original + SHA-256 + `server_received_at` (the only time Accqui asserts) alongside
`client_captured_at` (stored, plausibility-checked, displayed only as device-reported).

Every evidence row pins, at insert: `room_scope`, `capturing_occupancy_id`, `subject_occupancy_id`
(private only), `inspection_id`, and `tenancy_id` (lineage). Pinned values are never recomputed.

`property_media.storage_backend` defaults to `'supabase'`. It is not theatre: GCS is the named
Stage C store and two-phase erasure must target the right rows.

---

## 8. Findings, consensus, and issues

**No majority truth.** One occupant documenting an issue creates *their assertion*. Others may
respond `AGREE | DISAGREE | NOT_SURE | NOT_REVIEWED`. No unanimity is required, and a majority
never determines whether physical damage exists.

- The documenter is excluded from `supported`.
- `CONFIRMED` is system-set only — it means first-hand assertion, not strong agreement.
- Substance freezes once a peer responds, so agreements cannot silently re-attach to rewritten text.
- No occupant may delete another's provenance or evidence.

Report wording:

> Documented by Sarah. Supported by 2 reviewing occupants. Disputed by 1 reviewing occupant.

The denominator is **recorded responses**, never household size and never the currently-resident
set. If it tracked residency, an issued snapshot would silently rewrite its own wording every
time someone moved out.

### Issues vs assertions

`property_issues` + `property_issue_contributions` distinguish **one physical issue** from **one
human assertion**. Sarah documents a kitchen ceiling stain; Ola independently captures the same
stain — two contributions, one candidate issue.

This is deliberately thin: it clusters, it never merges or rewrites, and unlinking removes only
the link row. There is no clustering engine in Phase 1, and the schema does not prevent one later.

A private-scope finding can never be linked to an issue — otherwise the issue layer becomes a side
channel announcing a bedroom finding to the household.

---

## 9. Private rooms and report sharing

Private bedroom media is private to its assigned occupant by default.

Two independent booleans, deliberately simple:

- `property_findings.include_text_in_property_report`
- `property_media.include_in_property_report` (**per object**)

A renter can share the finding text without sharing any photo, or share Photo 1 and not Photo 2
or the video.

**Neither boolean is ever an RLS input.** They are read only by the snapshot generator under the
service role. **Inclusion in an exported report confers zero raw-media access**: a housemate
reading `property_media` directly is still denied and sees the photo only inside the snapshot.

Landlords structurally cannot grant: a grant originates only from an occupancy.

---

## 10. Reports are snapshotted and versioned

Live composition is rejected. Accqui is building an evidence record, so it must be reproducible.

`report_snapshots` stores `property_id`, `inspection_id`, `version`, `snapshot_json`,
`generated_at`, `generated_by`, the privacy/share state used, the PDF locator, and the PDF SHA-256.

Once Version 1 exists, later consent or evidence changes must not silently alter it. New state
produces **Version 2**. `snapshot_json`, `version` and `generated_at` are frozen by trigger.

`snapshot_json` and `privacy_state_json` are **not column-selectable by `authenticated`** —
occupant-facing metadata is served through a view, and the generator and PDF route run as
service role. Without that, revocation would block the PDF while leaving the payload readable
through PostgREST.

Private-room sharing rules are evaluated **when the snapshot is created**.

**Revocation governs future access and future generations. It cannot recall a PDF already
downloaded or delivered outside Accqui, and the UI must say exactly that.**

The PDF SHA-256 proves the file we hold is the file we made. It does not make the file
authoritative in any external process, and we do not describe it that way.

---

## 11. AI

Domain code never imports an AI SDK. Only the property provider directory may, plus the five
existing Anthropic files. CI greps for this.

`ImageInspectionAnalyzer` / `VideoInspectionAnalyzer`: discriminated result union (never
`T | null` — "not configured", "no tool use" and "SDK threw" are different facts in an evidence
audit trail), mandatory `AbortSignal`, Zod **structure** validation then a separate domain
coercion step that logs what it changed.

Existing Accqui AI stays Anthropic. Only the property namespace is provider-plural, with Gemini
planned as the initial multimodal provider. An unset provider env is inert, and inert is the
correct default.

**Analyzer inputs carry no row ids, no address, no coordinates** — only bytes, mime, an opaque
per-request ref, a room label with its scope, and the prompt version. An injected response cannot
name a row it never learned.

AI may create **PENDING candidate observations only**. It cannot authorize, change permissions,
confirm findings, calculate proximity, assign ownership, delete evidence, publish reports, or send
landlord communications. Each is blocked by a trigger, a missing policy, or an absent import — if
you cannot name which, you have not blocked it.

Spend at most once: claim a unique `(media_id, analyzer, input_hash)` **before** calling the
provider. Never auto-retry an unknown outcome.

The cautious-language rule table lives outside every `banned-lexicon.sh` scan path, because its
regexes necessarily contain the banned words. Never add a `grep -v` hatch to the gate instead.

---

## 12. Orchestration

`PropertySupervisor` is a deterministic router over a hand-written table. It is not an agent, and
no specialist ever calls another specialist: a specialist returns a typed value and the supervisor
enqueues the follow-on.

```
domain event → supervisor → specialist → structured result → persisted state + event
```

Specialists: `CaptureVerificationService`, `CaptureQualityService`, `ImageInspectionAnalyzer`,
`VideoInspectionAnalyzer`, `EvidenceRequestService`, `FindingDeduplicationService`,
`InspectionCompletenessService`, `PropertyTimelineService`, `ReportService`. Only the analyzers
use AI.

Sync/async rule: the location gate is synchronous because it is an authorization decision;
everything AI is asynchronous because it costs money and time.

The queue before Pub/Sub is a Postgres table drained by an internal route behind
`Bearer CRON_SECRET`, triggered by a thin Netlify scheduled function — the existing outbox
pattern.

---

## 13. Cloud boundary

**Supabase = truth:** auth, properties, occupancies, tenancies, rooms, inspections, permissions,
capture metadata, findings, events, jobs, report metadata, realtime.

**Google Cloud = Gemini inference, GCS media (Stage C+), Cloud Run/FFmpeg derivatives, later
Pub/Sub, later BigQuery.**

GCP is never the authority for an access decision, an evidence fact, or a state transition.
**Test: with GCP unreachable, every read and every state change still works.**

| Stage | Contents | Entry condition |
| --- | --- | --- |
| A | property + capture foundation + **image** capture + provider scaffolding | — |
| B | **video capture** (no analyzer, no GCS) | image path stable |
| C | GCS + media worker + video **analysis**; two-phase erasure mandatory | video analysis actually needed |
| D | Pub/Sub | queue volume/operability warrants it |
| E | BigQuery | analytics need warrants it |

Video **capture** (B) is separable from video **analysis** (C). That separation is what stops
Stage A dragging GCS in on day one.

**Startup credits are not an entry condition.**

### Two-phase erasure (before GCS holds any evidence)

```
purge_requested → purging → verify absence (read-back must 404) → purged → then null the locator
```

Never delete the DB locator first — that orphans an unreachable object. Retryable with capped
exponential backoff, auditable, and the backlog is a plain Postgres query. No bucket lock or
object hold that could refuse a lawful deletion.

Location purge is a separate, Postgres-only worker. Do not fuse it with GCS erasure.

---

## 14. Migrations

Hand-numbered, applied manually, wrapped in a transaction, verified by column counts (not mere
table presence), registered in `docs/DB_BASELINE.md`, types regenerated.

| File | Contents |
| --- | --- |
| 0027 | property / occupancy / tenancy / rooms / invitations / anchors — **applied manually, drifted** |
| 0028 | **0027 reconciliation** — closes the split-brain between drifted tables and final functions |
| 0029 | **inspections / participants / inspection rooms** — written, not applied |
| 0030 | **capture gate attempts + capture sessions** — written, not applied |
| 0031 | media + the `property-evidence` bucket |
| 0032 | findings / participants / issues / contributions |
| 0033 | report snapshots |
| 0034+ | AI runs, jobs, evidence requests — only when a consumer exists |

Numbering shifted by one from the original plan: 0028 was consumed by the
reconciliation of the manually-applied 0027. Migration numbers follow reality, and
a number is never reused for two files.

The V2 inspection table is named `property_inspections`, **not** `move_in_inspections`:
`move_in_*` is the frozen V1 namespace, and putting a V2 table inside it invites exactly the
accident the freeze exists to prevent.

The `property-evidence` bucket gets a bucket row and **zero `storage.objects` policies**. All
bytes move via service-role signed URLs. No `drop policy` statement is ever emitted against
`storage.objects` — policy names are a global namespace and a careless drop silently destroys
V1's policies with no error and no rollback.

Type regeneration is one standalone PR **before** 0027, not a per-migration step.

---

## 15. Legacy

`move_in_records`, `move_in_rooms`, `move_in_photos` remain frozen V1. No re-parenting, no
migration, no destructive rename, no schema mutation unless required for an independent security
fix. The property-first system coexists.

---

## 15a. Implementation notes — Prompt 1 (migration 0027)

Decisions taken while building the property/occupancy foundation. Written, not yet applied.

**England only, resolved once.** `PropertyJurisdiction` is a domain concept in
`src/lib/property/jurisdiction.ts`. It reads the address provider's own nation field and nothing
else — never a postcode prefix, never an address string (a street called "Scotland Road" is in
Liverpool). Unresolvable jurisdiction returns `JURISDICTION_UNRESOLVED` and the property is
refused. Adding a jurisdiction later is one entry in `SUPPORTED_JURISDICTIONS` plus one CHECK in
SQL — deliberately two edits, so it cannot happen by accident.

**Address provider is behind a seam.** `src/lib/address/types.ts` defines `AddressProvider`;
`ideal-postcodes.ts` is the only module that knows a provider's field names. The route
`GET /api/address` returns a browser-safe projection with one additive field, `id` — an opaque
provider address id. On property creation the server re-resolves the full record from that id and
takes coordinates, UPRN and country from the provider response. A coordinate that arrived from a
browser is never written. No maps provider was added: the existing provider already returns the
fields, they were simply being discarded.

**Coordinate quality is classified, never fabricated.** A missing coordinate yields quality
`none`, which is what will later make proximity capture unavailable for that property. A missing
UPRN never invalidates a property.

**The backdate rule** (the Prompt 0.2 blocker) is enforced twice: in
`src/lib/property/invitations.ts` for a useful message, and in `property_invitation_guard()` so it
holds against the service role and any future code path. Bounds: not before the inviter's own
start, not more than 30 days back, not more than 365 forward. Acceptance copies the validated
value verbatim — the invitee supplies no date at all.

**Cross-property integrity is declarative, not checked.** `tenancies`, `property_occupancies` and
`property_rooms` each carry a `unique (id, property_id)`, and children reference the composite. A
room from property B cannot be assigned to an occupancy at property A because Postgres has no way
to represent it — not because a trigger caught it.

**Writes have no RLS policy.** The six readable tables carry SELECT policies only; every mutation
goes through a server action on the service role after an in-code authority check. PostgREST
therefore refuses direct writes from a user JWT.

**Deferred deliberately:** `property_members` (no landlord surface exists yet), `property_zones`
(dropped from Phase 1), and any correction workflow for occupancy dates.

**Known gap carried forward:** `src/lib/property/db.ts` is a temporary typed-client shim. Generated
types come from the live schema, and 0027 is not applied, so the tables cannot appear in
`types.ts` yet. Delete the shim after applying and regenerating.

## 15b. CLOSED decisions (Prompt 1.1)

**Temporal access — an occupant joining later gets NO historical reach.** *(Closes the
Prompt 0.2 open question.)*

> An occupant must not automatically receive access to property evidence captured before
> their own occupancy period began.

Worked case: Sarah and Ola occupy 1 Sep 2026 – 31 Aug 2027. Adam joins 1 Jan 2027. Move-in
evidence is captured 1 Sep 2026. **Adam must not gain access to that evidence**, even though
he later occupies the same property and genuinely overlaps Sarah and Ola from January.

The distinction that matters, and the one the evidence policy must be built on: *period
overlap with a housemate* is **not** the test. Adam overlaps Sarah. The test is whether the
occupant's own period **covers the capture date**. Property membership is never sufficient.

Nothing in the property/occupancy foundation makes historical access property-wide: no table
in 0027 grants evidence access at all, and the read policies are per-property membership for
*setup* data only (address, rooms, housemate list) — not evidence, which does not yet exist.

**Jurisdiction — Northern Ireland, Scotland and Wales are out of Phase 1 scope.** *(Closes
the Prompt 0.2 NI open question.)* No fallback logic, no NI anchor-precision policy, no
jurisdiction-specific branches. `resolveJurisdiction` refuses them explicitly.

## 15c. Inspection domain — decisions taken (Prompt 2, migration 0029)

**Three tables.** `property_inspections` (property-scoped, bounded window),
`inspection_participants` (keyed on occupancy, never user id), `inspection_rooms` (the
state of one physical room in one inspection — distinct from `property_rooms`, which
describes the dwelling).

**The window is the security fix.** Both ends are `NOT NULL` and a database CHECK caps
the span at 90 days. The product default is 14 days (`MOVE_IN_INSPECTION_WINDOW_DAYS`):
a move-in record is worth most in the first days of a tenancy, but a household of three
coordinating around work rarely finishes in one evening. The 90-day ceiling is the
security limit, not a product one — it is what makes "an inspection opened today grants
collaboration visibility years later" unreachable.

**Temporal participation.** An occupancy must *overlap* the window. Adam, moving in
four months after the September move-in closed, cannot join it, view it, or claim a room
in it — even though he lives at the property and genuinely overlaps the people who did.
Enforced in the service layer, in `inspection_participant_guard()`, and in
`can_view_property_inspection()`.

**HMO.** Nothing in the inspection domain reads `tenancy_id`. `OccupancyRef` does not
even carry it, so tenancy-based filtering is unexpressible rather than merely avoided.

**Room snapshot.** Scope, display name and room type are copied at creation. Scope is
security-relevant (it decides who may claim), and names keep a historical inspection
readable as it was. Snapshot columns are immutable by trigger, so editing the property
later cannot rewrite a running inspection. **Phase 1 rule:** rooms are configured before
the inspection; once created, its room set is fixed. Correcting the structure means a
new inspection.

**Claims, not locks.** `assigned_participant_id` + `claim_expires_at`, TTL 15 minutes
(`ROOM_CLAIM_TTL_MINUTES`), extended by heartbeat. A crashed browser frees the room. A
live claim is never silently stolen; an expired one is reclaimable. Claims confer no
evidence rights and must not be used to derive any.

**Completeness is deliberately not a boolean.** `evaluateCompleteness()` returns
`roomWorkflowComplete` alongside a hard-coded `evidenceComplete: false`. There is no
capture yet, and reporting an inspection "complete" would be a claim the system cannot
support. A skipped room needs a LEAD's acceptance before it stops blocking — otherwise
"we skipped the bathroom" and "we documented the bathroom" end in the same place.

**Creation is one RPC.** Three inserts (inspection, LEAD participant, room snapshot)
must all land or none: a half-created inspection would trip the one-live-per-property
index and block every retry. `create_property_inspection()` is `SECURITY DEFINER`,
granted to `service_role` only.

**No event table.** `property_events` was not created — inspection lifecycle has no
consumer for it yet, and `audit_logs` already records creation and transitions. Adding
an event system now would be architecture theatre.

**No Realtime.** No table was added to the `supabase_realtime` publication. A
`postgres_changes` payload carries the whole row, including private-room state, and that
needs its own privacy review before it is broadcast. The dashboard refetches instead.

## 15d. Proximity gate + capture sessions (Prompt 3, migration 0030)

**The hard gate.** Official capture exists only behind a successful
server-authoritative proximity decision. Failure of any precondition — auth,
participation, inspection state, anchor, permission, accuracy, distance — leaves
capture disabled. There is no gallery fallback and no second-class capture.

**The formula.**

```
effective = min(base + min(reportedAccuracy, MAX_ACCURACY) + anchorUncertainty,
                MAX_EFFECTIVE)
pass  ⟺  distance ≤ effective
```

Each term earns its place: `base` is what we would accept from a perfect fix; the
accuracy term stops a merely-imprecise fix reading as "somewhere else"; the anchor
term admits our idea of where the property *is* also carries error; the outer cap
stops the three compounding into a radius that would accept half a postcode.

**Accuracy is evaluated BEFORE distance.** A renter in a dense terrace often has a
60–80m fix. "You appear to be away from the property" would be both wrong and
unhelpful; "your position is too imprecise" is true and actionable.

**Configuration** (`src/lib/property/proximity.ts`): base 75m, max reported
accuracy 100m, max effective radius 150m, session TTL 30 min, algorithm version 1.

**Anchor quality.** `ROOFTOP` adds 0m, `APPROXIMATE` adds 25m,
`POSTCODE_CENTROID` is **refused outright**, `NONE` is refused. A centroid can sit
well over 100m from the door, so accepting one would turn a proximity check into a
neighbourhood check. The address provider currently only ever produces
`APPROXIMATE` or `NONE`, so `ROOFTOP` is provision for a better anchor source, not
a present claim.

**Capture sessions.** The existence of an ACTIVE `capture_sessions` row IS the
record that the gate passed — there is deliberately no `is_verified` boolean,
because a flag can be false and still leave a usable row. Participant-scoped, so a
four-person household runs four independent sessions and there is no global
property lock. Expiry is a read-time projection against the server clock, never a
browser timer. A session is never extended: re-checking creates the next one, or
the TTL would be meaningless. One ACTIVE session per participant per inspection,
enforced by a partial unique index.

**Capture-eligible inspection state: `IN_PROGRESS` only.** Not `REVIEW` — if
evidence could arrive during review, what a reviewer looked at and what the
inspection contains could differ. The correct move when review finds a gap is
`REVIEW → IN_PROGRESS`, which the status machine already allows.

**Location privacy.** Precise coordinates exist in exactly one place:
`capture_gate_attempt_location`, RLS-on with zero policies. `capture_gate_attempts`
records the decision — result, accuracy, distance, radius, algorithm version — and
no coordinates, so it can be reasoned about without exposing anyone's position.
Nothing precise is returned to a client, placed in an audit payload, logged, or
put in a URL. The renter-facing copy carries no distance, accuracy or radius
either.

**A pass means one thing only:** the device location reported by the browser
satisfied the configured rule at that moment. It is not identity, not tenancy, not
room entitlement, and not a property-condition finding. The input is
client-supplied and a determined user can lie to it; the naming throughout keeps
those ideas apart.

**Camera.** `getUserMedia` with `facingMode: { ideal: "environment" }`, live
`<video>` preview, still frames drawn through a canvas. The canvas re-encode means
the output carries **no EXIF** — no GPS, no device serial, no original timestamp —
which is a property of the pipeline rather than something stripped afterwards. A
gallery `<input type="file">` would hand over the original camera file with EXIF
intact, which is a second independent reason that path does not exist. Tracks are
stopped on close, unmount, navigation and tab-hide.

**Prompt 3 persists no media.** A still frame lives in browser memory for preview
only. No upload, no storage object, no media row.

## 15e. Photo evidence persistence (Prompt 4, migration 0031)

**The trust chain.** property → inspection → inspection room → exact participant →
exact occupancy → live capture session → server re-authorisation → live camera frame →
private storage → server finalisation → SHA-256 → immutable media record → derivatives.

**A capture session is necessary but not sufficient.** Between opening the camera and
saving a photo a claim can lapse, a participant be revoked, an inspection close and a
session expire, so the whole context is re-resolved on every call. Deliberate rulings on
what invalidates a save: closed inspection BLOCKS, revoked participant BLOCKS, archived
or non-England property BLOCKS, expired session BLOCKS authorisation, invalid
private-room assignment BLOCKS. An **expired room claim does NOT block** — a claim is
coordination with a TTL, not an evidence right, and losing one mid-photo must not
destroy work somebody just did.

**The inspection-scoped actor resolver.** `getPropertyAuthority()` picks one occupancy
(active, else most recent). That is right for property questions and wrong for evidence:
a person can occupy the same property twice, and picking by recency binds the wrong
period. `resolveInspectionActor()` inverts the lookup — it takes ALL the user's
occupancies at the property and lets the inspection's own participant row select which
one is acting. Exactly one match is required; zero or several fails closed. Ambiguity
that cannot be resolved honestly is not resolved at all.

**Privacy is pinned, never derived.** `room_scope_snapshot` and `subject_occupancy_id`
are written at INSERT and frozen at READY. The snapshot is bound by composite FK to
`inspection_rooms (id, room_scope)` — itself a 0029 snapshot — so a private bedroom
cannot be relabelled SHARED, and reassigning that bedroom next year cannot change who
last year's photograph belonged to. A trigger additionally requires a PRIVATE subject to
hold a room assignment overlapping the inspection window.

**Storage: Supabase, private, zero policies.** New `property-evidence` bucket; V1's
`move-in-photos` untouched. The bucket has NO `storage.objects` policy at all, which is
the access model rather than an omission: with RLS on and nothing naming the bucket, the
browser reaches it only through a server-minted signed upload token scoped to one
predetermined key, or a short-lived signed read URL. The `property_media` row is the
authority; the storage folder is not the tenancy engine. GCS waits for video.

**JPEG only.** The camera is canvas → `toBlob("image/jpeg")`, so JPEG is what we
actually produce and anything else would be bytes from outside that pipeline. MIME is
determined from the DECODED image at finalisation, never from a client header. SVG is
excluded emphatically — it is a script-bearing document format wearing an image
extension.

**Finalisation is the commit point.** A completed upload is not evidence. The server
re-authorises, downloads the stored object, checks size, decodes it, validates
dimensions against both edge and total-pixel ceilings (bytes alone do not bound a
decompression bomb), computes SHA-256 from the stored bytes, stamps `server_received_at`
from the server clock, and only then reaches READY. Anything suspicious goes to
QUARANTINED with the bytes retained — a quarantined object is the evidence for why it
was refused.

**Bounded finalisation grace.** Authorisation requires a live session; finalisation
allows 10 minutes from authorisation and does NOT re-demand the session. Without this a
photo taken legitimately at minute 29 could become impossible to commit because hashing
straddled the session boundary. The bound runs from authorisation and cannot be extended
by anything the client does.

**Original immutability.** Once READY, sixteen provenance columns are frozen by trigger.
Derivatives (thumbnail WebP, analysis JPEG) are separate objects at their own keys,
freely regenerable, and explicitly not part of the integrity claim — a failed thumbnail
never invalidates an original. Immutability and erasure stay separate: PURGE_REQUESTED →
PURGED remains reachable from READY.

**Read access, Phase 1: uploader only.** Both scopes. A housemate can already see from
the dashboard that a room was worked on; handing them the photograph is a materially
larger disclosure, and nothing in the current UI needs it. Widening later is one line;
un-disclosing is impossible.

## 15f. Room walkthrough video (Prompt 5, migration 0032 — WRITTEN, NOT APPLIED)

**Video extends `property_media`.** A walkthrough is `media_type = 'VIDEO'` with
`capture_method = 'ACCQUI_LIVE_VIDEO'`, plus four probed columns (`duration_ms`,
`container`, `video_codec`, `frame_rate`) and `storage_provider`. No parallel table.
Existing photo rows are untouched — `ACCQUI_LIVE_CAMERA` stays valid rather than being
renamed for symmetry, because rewriting committed provenance is what the immutable table
exists to prevent.

**The Cloud Run question, answered with measurement.** Fixtures were generated for every
shape a browser produces and probed with pure JS:

| shape | container | codec | dimensions | duration |
|---|---|---|---|---|
| seekable WebM | yes | yes | yes | header |
| **streaming WebM** (MediaRecorder's real output) | yes | yes | yes | header ABSENT — cluster scan |
| plain MP4 | yes | yes | yes | header |
| **fragmented MP4** (Safari's shape) | yes | yes | yes | `mvhd`=0 — `tfhd`×`trun` scan |

Negative result: Node 20 has no `VideoDecoder`, sharp reports 0 video formats, and
ffmpeg-static is ~78 MB against a 50 MB zipped function limit. SHA-256 over 100 MB takes
~34 ms, so **compute is not the constraint — the absent decoder is.**

**Therefore: Cloud Run is NOT required to commit trustworthy video, but IS required for
anything needing decode.** A defensible READY needs identified bytes, a structurally
walked container, an allowlisted codec, real dimensions and a bounded duration; all are
achievable in the current runtime. A poster frame and a Gemini analysis derivative need a
decoder and are not. The concrete infrastructure need therefore arrives with the analysis
derivative, not here — GCP should be introduced when it buys something real.

**Consequence, stated plainly:** there is no server-generated poster in this milestone.
Playback uses `<video preload="metadata">`, which renders a first frame natively.

**Limits and rules.** 5–60 s clips (room-level, not property documentaries); 100 MB
ceiling (~13 Mbps sustained, far above browser defaults); audio disabled; recording may
only start when the capture session has ≥180 s left (60 s max + 120 s upload allowance),
otherwise re-check location — a session is never extended to permit a recording.

**Format strategy.** A server-approved ordered list probed with
`MediaRecorder.isTypeSupported()`: VP9 → VP8 → WebM → MP4/avc1 → MP4. Safari cannot record
WebM, so MP4 is not optional for an England renting product. An unsupported browser gets
"continue with photos" — never a gallery.

**The guard lesson.** `property_media_guard()` freezes an explicit column list, so the new
video columns were mutable after READY until 0032 replaced the function. Any future
migration adding a provenance column must extend it.

## 16. Open questions
- Resident landlords and lodgers: a live-in landlord holds both an occupancy and a landlord
  relationship, softening the structural guarantee that grants originate only from occupancies.
- Whether the live address-provider plan returns UPRN.
- `auth.users` deletion vs evidence preservation (currently `on delete restrict`, so deletion
  fails loudly rather than silently erasing a housemate's evidence).
- Migration ledger state for 0011–0026 is unknown from the repo and must be read before any
  backfill decision.
- The production value of `CAPTURE_LOCATION_RETENTION_DAYS`.
