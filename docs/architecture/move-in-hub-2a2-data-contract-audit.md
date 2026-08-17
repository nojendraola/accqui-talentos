# Move-In Hub (Figma 194:605) — data-contract audit (Slice 2A.2)

**Status:** READ-ONLY AUDIT. No schema changed, no migration written, no policy invented.
**Baseline:** backend `9c82924` (slice-0-1-consent-api), iOS `dfff99c` (ui-fidelity-recovery).
**Question:** the approved Hub frame `194:605` shows per-room photo-count subtitles
("8 photos" / "5 of 8 photos" / "0 photos") and a "Tenancy documents / 2 documents saved"
card. Slice 2A.1 omitted both as "no data". 2A.2 asks: let the approved UI drive the
backend/domain requirements — build real server-authoritative contracts, never fabricated
counts, no production migrations. This audit reports what exists and the smallest
production-safe implementation.

---

## 1. Data-source inventory

### Exists and is derivable — per-room evidence counts
`property_media` (migration 0031, APPLIED + runtime-verified) is the evidence store for
BOTH photos (`media_type='PHOTO'`) and room walkthrough video (0032, `='VIDEO'`).

- Links every row to `inspection_room_id`, `inspection_id`, `inspection_participant_id`,
  `property_occupancy_id` (full lineage, composite-FK enforced).
- `status` lifecycle: `PENDING_UPLOAD → UPLOADED → FINALISING → READY`, plus
  `QUARANTINED / FAILED / PURGE_REQUESTED / PURGED`. **`READY` = accepted evidence**
  (the `media_ready_is_complete` CHECK guarantees a READY row has hash/size/dims/receipt).
- Indexed for exactly this aggregation: `property_media_room_idx (inspection_room_id, status)`
  and `property_media_inspection_idx (inspection_id, status)`.
- **A per-room count is one grouped, indexed query** —
  `select inspection_room_id, status, count(*) … where inspection_id = $1 [and scope] group by 1,2`.

RLS is `uploader reads own` only; every server read runs on the service role, so the
**in-code scope predicate is the boundary** (AGENTS.md).

> **Reality today:** capture is OFF (`PROPERTY_MEDIA_PROCESSING_ENABLED=false`, beta-cohort
> gated). There are no evidence rows for any real inspection. **Every room's honest
> accepted count is 0 right now**, and will be until the capture slice lands.

### Does NOT exist — per-room evidence *target* ("of 8")
There is **no** per-room or per-room-type evidence-count requirement, checklist, minimum, or
target anywhere in schema, `src/lib/property/**`, config, or docs. Progress/completeness
(`src/lib/property/inspection-progress.ts`) is computed **100% from the room `status` enum**;
its own header states there is "no media, no evidence and no findings" feeding completeness,
and `evaluateCompleteness()` hardcodes `evidenceComplete: false`. AGENTS.md makes it an
explicit invariant: *"Room workflow completeness is not evidence completeness — keep the two
separate."* The closest artifact, `src/lib/property/room-guidance.ts`, is display prompts and
is explicitly *"not a checklist engine… nothing is scored, nothing is required."*

**Consequence:** the "8" in "5 of 8" has no server-authoritative source. Rendering it would
require inventing a requirement policy, which the rules forbid and the architecture rejects.

### Does NOT exist — tenancy-documents domain ("2 documents saved")
All 62 tables enumerated; **none** persists tenancy documents / agreements / inventory /
signed paperwork. The only V2 storage bucket is `property-evidence` (images only). The
Hub read-models (`InspectionView`, `InspectionDetail`) carry no document field. `user_consents`
(0038) is Terms/Privacy consent, not tenancy documents; `property_media` is photo/video
evidence; `move_in_*` (0012) is frozen V1. A document count + availability is **not derivable**
without a new persistence domain. (Note: Figma also contains a separate, unbuilt
"Core · 19 — Documents" screen — a whole Documents journey with no backend.)

---

## 2. Per-field verdict (item 3 contracts)

| Hub field | Source | Verdict |
|---|---|---|
| Accepted photo count / room | `property_media` READY, grouped | Derivable — but **blocked on a scope decision** (see §3.1). 0 for all rooms today. |
| Required evidence target / room | — | **Absent. Forbidden to invent** (no requirement policy; architecture rejects one). |
| Pending / uploading / rejected / room | `property_media` non-terminal/terminal status | Derivable from the same grouped query, if/when a count is exposed. 0 today. |
| Tenancy-document count + availability | — | **Absent.** Requires a new Documents domain (migration) — out of this slice's bounds. |

---

## 3. The blockers are DESIGN decisions, not just missing data

The 2A.2 premise ("don't omit an approved element merely because its data contract is
missing") holds for documents (missing persistence). But for the **photo-count subtitle the
data IS derivable** and it is *still* not safely buildable this slice — because rendering it
faithfully needs three decisions the approved frame does not settle. Each is item-9 territory
("if an approved state genuinely does not exist, report the exact missing design decision
before modifying that element").

### 3.1 Evidence-count SCOPE — a one-way disclosure decision (load-bearing)
Who does a room's count include? In a shared room where a housemate captured the photos:
- **Viewer's own media** → the viewer sees "Kitchen — 0 photos — Complete": a self-contradiction
  on one screen, worse than no subtitle.
- **Household/inspection-scoped** → coherent, but is a **new disclosure**. 0031's policy comment
  notes room-level *activity* is already disclosed (the dashboard shows a room was worked on)
  and the *bytes* are the privacy line — which leans toward a scoped count being acceptable —
  but it is still a deliberate choice. "Widening later is easy; un-disclosing is impossible,"
  and **Android inherits this field permanently** (item 7). Must be decided before the field
  is added to the wire contract.

### 3.2 Room-row BINDING form — under-specified in the frame
In `194:605`, Kitchen and Living room put the count in the subtitle (`Meta`) and the status on
the right (`State`); **Bathroom does the opposite** (status in `Meta`, "0 photos" on the right).
Three rows, two bindings. There is no single approved subtitle form, so "restore the approved
subtitle" has no unambiguous target — picking one is reinterpretation, which the rules forbid.

### 3.3 Zero/complete states the frame never depicts
Capture is off → every room renders "0 photos" **including COMPLETE rooms**. The frame shows
"0 photos" only on a *not-started* room (Bathroom); a complete-with-zero-evidence row is a
visual state the design never approves. Building the subtitle now would ship unapproved states.

---

## 4. Missing persistence contract — Tenancy Documents (for its future slice)

To render "Tenancy documents / N saved" with real values, a proper Documents domain is
required — it cannot be a presentation-only field (item 6). Minimum shape, to be built and
verified in its own commissioned slice (NOT here — it needs a migration):

- **Table** `property_documents` — property-scoped (never tenancy-scoped, per the collaboration
  boundary): `id`, `property_id`, `inspection_id?`, `uploaded_by_occupancy_id`,
  `document_type` (enum: e.g. TENANCY_AGREEMENT / INVENTORY / DEPOSIT_PROTECTION /
  PRESCRIBED_INFORMATION / OTHER), `status` (e.g. SAVED / VERIFIED), `object_path`,
  server-computed `sha256`/`size_bytes`/`mime_type`, timestamps, privacy pin.
- **Bucket** `property-documents` (PRIVATE, zero storage policies; server-minted signed URLs
  only — same discipline as `property-evidence`).
- **RLS + read-model:** a SELECT policy plus a `documentCount`/`documentsAvailable` projection
  on `InspectionView`/`InspectionDetail` (mirrored in `openapi.yaml`), inside the existing
  `READ_FAILED` discipline so a fault never degrades to a silent 0.
- **Open design decision:** the frame shows only "2 documents saved" — there is **no approved
  zero-state** for the documents card. What does it show at 0 documents? (item 9.)

---

## 5. Smallest production-safe implementation (recommendation)

1. **Do not** invent a requirement target, and **do not** build a presentation-only document
   count. Both are ruled out by the audit + the slice rules.
2. **Hold the evidence-count wire contract until §3.1 scope is decided.** Then it is one
   grouped, indexed query, integrated into the existing `READ_FAILED` discipline (a read fault
   → READ_FAILED, never a silent 0), exposed on `InspectionView` + `InspectionDetail` +
   `openapi.yaml` + the iOS `InspectionRoom` model + live repo + fixtures together (item 7).
3. **Do not restore the room subtitle this slice** even after scope is decided, unless §3.2
   (binding) and §3.3 (zero/complete states) are also settled — otherwise it ships unapproved
   states / a reinterpreted layout.
4. **Commission the Documents domain (§4) as its own slice** (it needs a migration).
5. **Item 10** (`.permissions` wiring test) is already in progress in a separate session
   (`task_265d46e6`); leave the iOS tree to it.

## 5a. APPROVED RESOLUTION (2026-08-17) — the states are now unambiguous

The three missing decisions (§3) and the documents zero-state were resolved by the product
owner. This section is the authoritative record until the iOS design contract
(`docs/audit/FULL-APP-FIGMA-CONTRACT.yaml`) is annotated to match. (The Figma *file* is the
visual source of truth and read-only to tooling; the designer reflects these as state
variants — palette/typography/spacing/icons/flagship composition unchanged.)

1. **Photo count = server-accepted, durably saved photo evidence** for the room:
   `media_type='PHOTO' AND status='READY'`. Exclude pending, uploading, finalising, rejected
   (QUARANTINED/FAILED), expired and purged/withdrawn.
2. **No "N of M" this slice.** "N of M" renders only when M is a server-authoritative capture
   requirement — none exists — so the subtitle is **"{n} photos saved"**, zero-state
   **"No photos saved yet"**. No target/`requiredPhotoCount` wire field is added (unbacked).
3. **Complete room keeps its explicit "Complete" status AND separately shows its accepted
   count.** Workflow completion never implies evidence completeness.
4. **Scope = household for shared, assigned-occupant-only for private** (the one-way disclosure
   decision), with these safeguards:
   - SHARED room → aggregate all accepted PHOTO evidence from this inspection's authorised
     participants, disclosed to the audience that already sees the room + its workflow status —
     anyone whose occupancy overlaps the window (`canViewInspectionSetup`), the approved
     audience. This does NOT widen evidence access: the COUNT is shared-room **progress** (one
     aggregate integer alongside the statuses already shown), while the photograph **bytes** stay
     uploader-only under 0031's RLS. So `canViewInspectionSetup` remains "explicitly NOT an
     evidence grant" — no byte, path, identity or timestamp crosses the seam, only a tally.
     (A participation-gated audience was considered and rejected: it would hide every shared
     count from a housemate who reaches the Hub before formally joining — a supported path via
     the `IN_PROGRESS` entry state — and it is narrower than the approved "occupancy-overlap"
     safeguard.)
   - PRIVATE room → the count is returned **only to the assigned occupant** (assignment, not
     participation — their own room is their own evidence); for any other viewer the field is
     **`null`** (not `0` — non-disclosure, not "zero photos").
   - Enforce inspection-window + occupancy-overlap (private via
     `isOccupancyAssignedToPrivateRoomAtInspection`; shared bounded by `inspection_id`, whose
     rows are pinned to in-window participants at insert).
   - Return **only the aggregate integer** — never uploader identity, timestamps, filenames,
     storage paths or media ids. `subject_occupancy_id` is used server-side for the private
     filter and never leaves the server.
   - Computed on the server; never combined on the client. Identical contract for iOS + Android.
5. **Documents card is preserved**, rendered in its zero-state **"No documents saved yet"**
   until the Documents domain (§4) is built as its own slice. No documents wire field now.

**Wire change (minimal):** one field, `acceptedPhotoCount: integer | null`, added to
`InspectionRoom` (+ `InspectionRoomView`), inside the existing `READ_FAILED` discipline (an
aggregate read fault → READ_FAILED, never a silent 0/null).

**Implementation (corrected 2026-08-17).** The count is a GROUPED AGGREGATE computed inside
Postgres — `public.accepted_photo_counts(p_inspection_id, p_viewer_occupancy_id)` (migration
0041, PENDING / not-applied, `service_role`-only EXECUTE, SECURITY INVOKER) — returning one row
per room and ONLY `(inspection_room_id, accepted_photo_count)`. The application NEVER
materialises evidence rows to count them in memory (an earlier pass fetched rows behind a 50k
cap + a fail-closed cliff; both are removed). The function counts `PHOTO`/`READY` only and
scopes a private room to the viewer's own subject; `discloseAcceptedPhotoCounts` then applies
the null-for-a-private-room-that-is-not-yours rule. One RPC per read (no N+1); a fault (including
the RPC erroring until 0041 is applied) → READ_FAILED, never a fabricated 0. The **wire contract
is unchanged** (same field, same semantics), so `openapi.yaml` and every client are unaffected.
No new index — `property_media_inspection_idx (inspection_id, status)` (0031) serves the access
path and the GROUP BY runs over the small per-inspection row set.

## 6. Verification verdict (item 12) — UNREACHABLE this slice
Zero material differences on `194:605` requires either the Documents domain (a migration —
out of bounds) or fabricated values (forbidden). Therefore `194:605` **cannot be marked
Figma-verified in 2A.2.** The honest rationale is no longer 2A.1's "omit because data is
missing" (the user overruled that) — it is **"the persistence contract and three design
decisions are missing, and building them is out of this slice's stated bounds."**
