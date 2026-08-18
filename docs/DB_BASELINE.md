# DB baseline: how prod and the repo diverged, and how to rebuild from zero

Last verified against production: **2026-06-11** (introspection via read-only
SQL; queries below).

## The reconciliation story: two disjoint ledgers

Production was built through **two migration channels that never saw each
other**:

1. **Prod's registered ledger** (`supabase_migrations.schema_migrations`) has
   4 entries whose SQL was never committed to this repo:

   | version | name |
   |---|---|
   | `20260605151753` | `create_waitlist_and_applications` |
   | `20260605154031` | `talentos_full_schema` |
   | `20260605154845` | `phase_1b_roles_gdpr_storage_superadmin` |
   | `20260606192801` | `anon_upload_policy_and_superadmin_allowlist` |

   These created the core of everything: most tables, all 9 enums, the helper
   functions, the storage buckets and storage policies.

2. **The repo's ledger** (`supabase/migrations/0001`–`0010`) was applied by
   pasting into the Supabase SQL editor — so those runs were **never
   registered** in `schema_migrations`.

Net effect before this baseline existed: **13 of 24 tables, all 9 enums, all 7
functions, all 6 storage buckets and every storage policy lived only
server-side.** A `git clone` + `supabase db push` could not reproduce prod;
losing the project meant losing the schema.

`0000_baseline_schema.sql` closes the gap. It is a **reconstruction** —
introspected from the live database, not recovered from the original SQL — and
it is fully idempotent so it can coexist with the (overlapping) 0001–0010.

### What the baseline contains (counts as of 2026-06-11)

| Object class | Count | Notes |
|---|---|---|
| Tables (public) | 24 | all with RLS enabled |
| Enums | 9 | `application_status`, `beta_tester_level`, `bug_severity`, `bug_status`, `community_post_kind`, `interview_outcome`, `research_category`, `upload_kind`, `user_role` |
| Functions | 7 | `is_admin`, `set_updated_at`, `set_email_template_override_updated_at`, `handle_new_user`, `rls_auto_enable`, `increment_feature_vote`, `_db_audit` |
| Row triggers | 10 | 9 on public tables + `on_auth_user_created` on `auth.users` |
| Event triggers | 1 | `ensure_rls` (auto-enables RLS on new public tables) |
| RLS policies (public) | 54 | `email_otp_codes` deliberately has zero policies → deny-all, service-role only |
| RLS policies (storage.objects) | 11 | folder-scoped read/write + anon upload + admin read |
| Storage buckets | 6 | all private |
| Indexes (beyond PK/unique constraints) | 52 | includes two known prod duplications (below) |
| Function grants | 4 functions with non-default ACLs | mirrored exactly |

### Known prod quirks (reproduced on purpose)

The baseline reproduces prod **faithfully**, including artifacts of the
double-ledger history. Do not "clean these up" in the baseline — fix them in a
forward migration if desired, so prod and the baseline change together:

- `candidate_answers` has both the unique constraint
  `candidate_answers_applicant_id_question_key_key` **and** a redundant unique
  index `candidate_answers_applicant_question_uq` on the same columns.
- `audit_logs` has near-duplicate index pairs: `audit_actor_idx` /
  `audit_logs_actor_idx` and `audit_entity_idx` / `audit_logs_entity_idx`.

## Standing up a fresh environment

1. Create a new Supabase project (or local stack via `supabase start`).
2. Run, in order:
   - `supabase/migrations/0000_baseline_schema.sql`
   - `supabase/migrations/0001` … `0010`

   With the CLI linked to the project this is just `supabase db push` (the
   files sort lexically, so 0000 runs first). Via the SQL editor, paste each
   file in order. The overlap between 0000 and 0001–0010 is harmless: 0000 is
   idempotent and 0001–0010 carry their own guards, so re-application is a
   no-op.
3. Do **not** run 0000 against current production — everything in it already
   exists there. Its idempotency makes an accidental run a no-op, but it is
   not a routine operation.
4. Verify: `select public._db_audit();` (service role) and compare the
   `summary` block against the counts table above.

Notes for non-Supabase Postgres: `auth.users`, the `anon` /
`authenticated` / `service_role` roles, and the `storage` schema are Supabase
platform objects — 0000 assumes they exist.

## Verifying drift (the introspection queries)

Run these against prod (read-only) and diff against the baseline whenever you
suspect drift. `public._db_audit()` covers most of it in one call; the raw
queries below are what built the baseline:

```sql
-- Migration ledger (the registered side only!)
select version, name from supabase_migrations.schema_migrations order by version;

-- Enums + labels
select t.typname, array_agg(e.enumlabel order by e.enumsortorder)
from pg_type t
join pg_enum e on e.enumtypid = t.oid
join pg_namespace n on n.oid = t.typnamespace
where n.nspname = 'public'
group by t.typname order by t.typname;

-- Columns, defaults, generated/identity flags
select c.relname, a.attname, format_type(a.atttypid, a.atttypmod),
       a.attnotnull, pg_get_expr(d.adbin, d.adrelid), a.attidentity, a.attgenerated
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
left join pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum
where n.nspname = 'public' and c.relkind = 'r'
order by c.relname, a.attnum;

-- Constraints (PK/FK/unique/check) with full definitions
select rel.relname, con.conname, pg_get_constraintdef(con.oid)
from pg_constraint con
join pg_class rel on rel.oid = con.conrelid
join pg_namespace n on n.oid = rel.relnamespace
where n.nspname = 'public'
order by rel.relname, con.conname;

-- Function bodies
select p.proname, pg_get_functiondef(p.oid)
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' order by p.proname;

-- Function ACLs (catches missing revokes)
select p.proname, p.proacl::text
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' order by p.proname;

-- Triggers (row-level, public + auth + storage)
select n.nspname, c.relname, t.tgname, pg_get_triggerdef(t.oid)
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
where not t.tgisinternal and n.nspname in ('public', 'storage', 'auth')
order by n.nspname, c.relname, t.tgname;

-- Event triggers
select evtname, evtevent, evtfoid::regproc, evttags from pg_event_trigger order by evtname;

-- RLS enablement
select c.relname, c.relrowsecurity, c.relforcerowsecurity
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r' order by c.relname;

-- All policies, public + storage
select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies where schemaname in ('public', 'storage')
order by schemaname, tablename, policyname;

-- Indexes
select tablename, indexname, indexdef from pg_indexes
where schemaname = 'public' order by tablename, indexname;

-- Buckets
select id, public, file_size_limit, allowed_mime_types from storage.buckets order by id;
```

Expected totals (2026-06-11): 24 tables / 9 enums / 7 functions / 10 row
triggers + 1 event trigger / 54 public policies + 11 storage policies / 6
buckets / 78 `pg_indexes` rows (24 pkey + 2 constraint-backed + 52 plain).

## Founder TODO: register migrations properly going forward

The root cause of this whole exercise was applying SQL through the editor
without registering it. From now on:

1. **Every schema change is a numbered file in `supabase/migrations/`** —
   nothing ships via the SQL editor alone. The editor is for reads and
   emergencies; if an emergency edit happens, commit the same SQL as a
   migration file the same day.
2. **Apply via a channel that records the ledger entry**: `supabase db push`
   (CLI linked to the project), or the Supabase MCP `apply_migration` tool —
   both write to `supabase_migrations.schema_migrations`.
3. **Backfill the ledger** so `supabase db push` stops trying to re-run old
   files. Two options:
   - `supabase migration repair --status applied <version>` for each repo file
     (0000–0010) after renaming them to timestamp-versioned names the CLI
     accepts; or
   - insert rows directly:
     `insert into supabase_migrations.schema_migrations (version, name) values ('<version>', '<name>');`
     for each applied-but-unregistered file.
4. **Quarterly drift check**: run `select public._db_audit();` and the queries
   above; diff against this document; update both when they legitimately
   change.
5. The four prod-only ledger entries (June 5–6) have no SQL in the repo and
   never will — `0000_baseline_schema.sql` is their reconstruction. Leave the
   entries in place; do not try to "repair" them away.

## Observed state, 2026-08-12 (read-only check)

Recorded because it differs from the 2026-06-11 totals above and from what the
migration headers imply. Nothing was changed to produce this.

- **Registered ledger still holds only the four June 5–6 entries.** Repo files
  `0000`–`0026` remain unregistered, exactly as the reconciliation story
  describes. Backfilling is still an open decision with its own rollback plan —
  it was deliberately NOT done as part of Prompt 1.
- **`public` now has 36 tables**, up from the 24 recorded above. The increase is
  consistent with the renting-review work (`0022`, `0024`–`0026`) having been
  applied.
- **Migration `0012` has NOT been applied.** `move_in_records`, `move_in_rooms`,
  `move_in_photos` and `beta_invites` do not exist in the database. Its header's
  `STATUS: pending apply` is therefore accurate. The V1 Move-In product exists in
  code but has no live tables and no live data. This does not change the freeze
  on V1 — it means the freeze currently protects code and a migration file
  rather than rows.

  > **CORRECTION, verified live 2026-08-12 (later the same day).** The paragraph
  > above is a stale intra-day snapshot and its table claim is now FALSE.
  > `move_in_records`, `move_in_rooms` and `move_in_photos` **do exist** in the
  > database, RLS-enabled, with **0 rows**, and both `storage.objects` move-in
  > policies are live among the 13. What survives is the *rows* half: the freeze
  > still protects code, a migration file and three empty tables. `beta_invites`
  > is also live and is named in neither AGENTS.md's Legacy freeze nor
  > move-in-phase-1.md §15 — an unprotected live V1 object worth adding.
  > Do not trust a migration file's `STATUS:` header over live introspection;
  > 0028's and 0032's headers are both stale in the same way.

### Room walkthrough video — 0032 (APPLIED and verified live 2026-08-12)

| | 0031 | 0032 |
|---|---|---|
| Live schema applied | **YES** | **YES** (`apply_migration`) |
| Ledger registered | `20260812160630` | **YES** — `20260812173308` |
| Runtime verified | 30/30 | **YES** — 27/27 |
| Storage integration | 28/28 | **YES** — 30/30, 0 artifacts |

**Live counts:** `property_media` **38 columns**, **25 CHECKs**, 19 FKs, 6 indexes, RLS on,
**1 policy**, 2 triggers. Bucket `property-evidence`: public **false**, 100 MB,
`{image/jpeg, image/webp, video/webm, video/mp4}`.

**Storage policy fingerprint `53fbe4cc3dbe605f68a8a94950317c1e` — IDENTICAL before and
after apply.** 0032 adds no `storage.objects` policy; the bucket stays reachable only
through server-minted signed URLs.

**Photo regression holds.** The size CHECK became type-dependent rather than simply
larger: `VIDEO → 100 MB, else 10 MB`. A 50 MB JPEG is still rejected — widening for video
did not weaken photo validation.

**All 25 provenance fields FROZEN after READY**, verified from the live
`pg_get_functiondef()` — including the five 0032 additions (`duration_ms`, `container`,
`video_codec`, `frame_rate`, `storage_provider`). Compatibility matrix: 0 unresolved
function column references, all 16 vocabularies representable, no split-brain.

**Generated types regenerated:** 15 inserts, all under `property_media` (5 columns ×
Row/Insert/Update), 0 unrelated drift. `src/lib/property/video-db.ts` deleted — no
pending-schema narrowing remains, no `as any`, no `@ts-ignore`.

**A flaw the final run caught in the verification script itself:** `reset role` sat AFTER
the temporal-access section, so those writes ran as `authenticated`, were refused by RLS,
and G1 reported PASS for entirely the wrong reason — a green result proving nothing. The
reset now precedes the section.

---

### Room walkthrough video — 0032 (superseded pre-apply notes)

Widens 4 CHECKs (media_type, capture_method, mime_type, size_bytes), adds 5 columns
(duration_ms, container, video_codec, frame_rate, storage_provider), adds 4 coherence
CHECKs, **replaces `property_media_guard()`**, and widens the bucket to 100 MB with
video MIME types. No new table, no jobs table, no GCS.

**Storage integration: 30/30 PASS** (`tests/integration/video-storage.test.ts`, run against a
TEMPORARILY-applied 0032 which was then reverted). Real objects, real signed uploads, real
playback. Proven rather than assumed: replay of a used token is refused; the token cannot
write a different key; no public URL; an independent re-download re-hashes to exactly the
stored `sha256`; invalid bytes, audio-bearing video, too-short and too-long clips and
MP4-bytes-under-a-WebM-intent all land QUARANTINED rather than READY; fragmented MP4
(Safari's shape) commits with duration recovered from `tfhd`×`trun`.

**Cleanup verified: 0 storage objects, 0 database rows.** The temporary apply was reverted
and the schema confirmed byte-for-byte back to baseline (33 columns, `media_type` PHOTO-only,
16 CHECKs, bucket 10 MB), with the `storage.objects` policy fingerprint `53fbe4cc…`
IDENTICAL before and after.

**A real defect the integration found:** `createSignedUploadUrl` refuses to mint a second
token once an object exists, so the lost-response retry path returned a failure for a
walkthrough that had actually arrived. Authorisation now detects the stored object and
returns an `alreadyUploaded` result so the client skips to finalisation instead of looping.

**Dry run 19/19**, migration + verification in one rolled-back transaction. Live counts
during the run: **38 columns, 25 CHECKs, storage policies unchanged at 13**. Photo
regression PASS (existing rows still valid, `storage_provider` backfilled, 10 MB photo
ceiling still enforced). Rollback confirmed: back to 33 columns, `media_type` still
PHOTO-only, bucket untouched.

**A real defect the dry run caught:** `property_media_guard()` freezes an explicit column
list written in 0031, so `duration_ms`, `container`, `video_codec`, `frame_rate` and
`storage_provider` were all mutable after READY. 0032 now replaces the function. Any
migration adding a provenance column must do the same.

---

### Photo evidence — 0031 (APPLIED and verified live 2026-08-12)

| | 0030 | 0031 |
|---|---|---|
| Live schema applied | **YES** (`apply_migration`) | **YES** (`apply_migration`) |
| Ledger registered | **YES** — `20260812144029` | **YES** — `20260812160630` |
| Runtime verified | **YES** — 36/36 | **YES** — 30/30 script + 33/33 extended |
| Storage integration | n/a | **YES** — 28/28 real objects, 0 left |

**Live counts:** `property_media` **33 columns**, **19 FKs (11 composite, ALL `NO ACTION`
— 0 `SET NULL`)**, 16 CHECKs, 6 indexes, 2 triggers, 2 functions, RLS on, **1 policy
(SELECT only)**. Bucket `property-evidence`: **public=false**, 10 MB limit, MIME
allowlist `{image/jpeg, image/webp}`. **New `storage.objects` policies: 0.**

**V1 untouched, proven by fingerprint.** The `storage.objects` policy set was hashed
before and after apply: `53fbe4cc3dbe605f68a8a94950317c1e` both times, 13 policies, none
naming `property-evidence`.

**Live runtime, 33/33 extended assertions**, each rejection attributed to its layer:
cross-property and cross-inspection rooms refused by composite FK
`media_room_same_inspection` (23503); participant/session mismatch by
`media_session_same_participant`; occupancy/participant mismatch by
`media_participant_same_occupancy`; a private room relabelled SHARED by
`media_scope_matches_inspection_room`; a wrong private subject by the pin trigger
(23514). Status machine, provenance immutability (re-parent, hash, privacy, path,
receipt, bytes/dims, session all frozen), purge still reachable, `PURGED → READY`
refused, invalid SHA cannot reach READY, and from `authenticated`: uploader reads own
(control), housemate denied, unrelated user denied, housemate still reads the inspection
(control), client INSERT/UPDATE/DELETE all denied.

**Historical privacy pinning proven:** after a media row was created, the bedroom was
re-assigned to the other housemate and the assignment ended; the media row's
`room_scope_snapshot` and `subject_occupancy_id` were unchanged.

**Storage integration, 28/28** (`scripts/integration-0031-storage.mjs`, real objects,
full cleanup). Proven rather than assumed: replay of a used signed-upload token is
refused (*"The resource already exists"*); the token cannot write a different key
(*"Invalid signature"*); anon listing returns 0; a post-READY overwrite is refused at
mint; `getPublicUrl` returns HTTP 400; an independent re-download re-hashes to exactly
the stored `sha256`; HTML bytes announced as `image/jpeg` are accepted by Storage but
fail decode and land QUARANTINED — **Storage trusts the declared Content-Type, so the
decode is the real gate.**

**Reaper implemented and tested, 13/13** (`scripts/integration-0031-reaper.mjs`): only
stale `PENDING_UPLOAD` is selected; READY, QUARANTINED and fresh PENDING all survive,
READY bytes intact; the re-asserted status guard blocks a row that finalised mid-run.

Adds 1 table (`property_media`, **33 cols**), 1 private bucket (`property-evidence`),
2 functions, 2 triggers, 1 SELECT policy, and 6 composite UNIQUE constraints on existing
tables (additive — no column altered, dropped or re-typed).

**Dry-run method.** The whole migration plus `scripts/verify-0031-rls.sql` was executed
inside one `do $$ … $$` ending in a sentinel `raise`, so it ran against the real live
schema and rolled back atomically. Mechanically confirmed: **33 columns**, 1 policy,
**0 storage.objects policies naming the bucket**, RLS on, 19 FKs, **0 composite
`SET NULL`** (the 0027 trap), and V1's **13 storage policies unchanged**. Post-rollback:
table absent, bucket absent, functions absent, no leaked constraints.

Caveat on what the dry run validated: it executed the migration's DDL, not the literal
file text (the file's `begin;`/`commit;` and dollar-quoted function bodies had to be
restructured to nest inside a `do` block). The DDL is otherwise identical.

**30/30 runtime assertions** covering: valid SHARED and PRIVATE lineage; SHARED-with-subject
and PRIVATE-without-subject both rejected; **a private room relabelled SHARED rejected by
composite FK (23503)**; an unassigned occupant as private subject rejected; media citing
another participant's session rejected (23503); participant/occupancy mismatch rejected;
room mismatch rejected; duplicate idempotency key and duplicate object path rejected; the
status machine (PENDING→READY skip refused, happy path, READY-without-verified-facts
refused, READY→FINALISING refused); provenance immutability (no re-parent, hash, privacy
snapshot, object path and receipt time all frozen); **purge still reachable from READY**;
derivative columns still writable; and from `authenticated`: uploader reads own (control),
housemate denied, housemate still reads the inspection (control), and client
INSERT/UPDATE/DELETE all denied.

**Storage integration RUN.** See above — the `upsert=false` behaviour the overwrite
defence depends on is now verified against the live bucket, not asserted.

**Note the two layers differ deliberately.** The RLS policy is *uploader-scoped* only —
`owns_capture_session(property_occupancy_id)`, with no `status` gate, so a mid-pipeline
row is visible to its own uploader. The *service* layer (`canReadPropertyMedia`) is
additionally **READY-only**. Do not describe RLS as enforcing the READY rule. Also note
0031's single policy depends on a **0030-named** function: changing `owns_capture_session`
semantics silently changes media read access.

**Reaper: implemented.** `/api/internal/reap-property-media` +
`netlify/functions/reap-property-media.mjs`, hourly at :43. Dark by default — with
`CRON_SECRET` unset the route 401s and the trigger no-ops, so nothing is deleted until
the secret is set. Threshold `PROPERTY_MEDIA_STALE_HOURS` (default 6) past the
finalisation deadline. Object removed first, row second, status re-asserted on the write.

**Generated types regenerated (post-0031): +1 table, 0 removals, 0 unrelated drift.**
`src/lib/property/media-db.ts` deleted, 0 remaining references, no `as any`, no
`@ts-ignore` in the media surface.

---

### Capture gate + capture sessions — 0030 (verified live 2026-08-12)

| | 0029 | 0030 |
|---|---|---|
| Live schema applied | **YES** (`apply_migration`) | **YES** (`apply_migration`) |
| Ledger registered | **YES** — `20260812140919` | **YES** — `0030_property_capture_gate` |
| Runtime verified | **YES** — 33/33 | **YES** — 28/28 |

Live: 3 tables (`capture_gate_attempts` 13 cols, `capture_gate_attempt_location` 10,
`capture_sessions` 14), 3 functions, 3 row triggers, RLS on all 3, **exactly 1 policy
in total**.

**The privacy split is live and mechanically confirmed:** `capture_gate_attempts` has
**0 coordinate columns** and holds the decision only; `capture_gate_attempt_location`
has **4** and is **RLS-on with ZERO policies** — deny-all, service-role only, exactly
like `property_address_anchors`. `capture_gate_attempts` is *also* deny-all (zero
policies). The single policy in the migration is the `capture_sessions` SELECT policy,
gated by `owns_capture_session()`.

**The gate is structural, not a flag.** There is no `is_verified` / `is_official` /
`location_checked` boolean anywhere: the EXISTENCE of a `capture_sessions` row is the
record that the gate passed. It is held there by four independent mechanisms —
`gate_result` CHECK-pinned to the single value `PROXIMITY_PASSED`; a composite FK to
`capture_gate_attempts (id, result)` so the referenced attempt must itself be a pass; a
second composite FK on `(id, inspection_participant_id)` so a session cannot borrow
another participant's pass; and CHECK `gate_passed_is_justified`, which requires a
passing attempt to carry non-null distance, radius and accuracy with
`distance <= radius`.

**Runtime verification, 28/28 assertions**, with GRANT positive controls proving each
denial is RLS rather than missing privilege, plus a positive control (participant B
reads its OWN session) proving the deny results are scoped rather than blanket.
Covered: near-pass writes attempt + location child + session; a `PROXIMITY_FAILED_DISTANCE`,
`PROXIMITY_FAILED_ACCURACY` and `PROXIMITY_NO_PROPERTY_ANCHOR` attempt each **cannot**
produce a session (23503, composite FK); accuracy is **preserved on accuracy failures**;
a `PROXIMITY_PERMISSION_DENIED` attempt **cannot carry a location row**; an unjustified
`PROXIMITY_PASSED` is rejected; a session cannot be built on another participant's
attempt; **3 concurrent ACTIVE sessions in one HMO inspection** (3 tenancies, 1 property,
1 inspection) while a **second ACTIVE session for the same participant is rejected**;
`expires_at` and every identity column are **immutable** (re-checking creates the next
session, it never extends); `last_rechecked_at` remains writable; TTL over the 2h ceiling
rejected; CLOSED requires `closed_at`; and from the `authenticated` role: attempts,
precise location and anchors all read **0 rows**, and forging a passed attempt, creating
a session, extending a session and inserting a location row are all denied.

All test rows rolled back via the sentinel pattern — **0 gate attempts, 0 precise
location rows, 0 sessions, 0 test properties, 0 inspections, 0 anchors** remain.

**Generated types reconciled:** +3 tables and +1 function (`owns_capture_session`),
**0 removals, 0 drift in any pre-existing table**. `src/lib/property/capture-db.ts`
deleted, zero remaining references, no `as any` and no `@ts-ignore` in the capture surface.

No media is persisted by this milestone: no photo, no video, no storage object, no media
row, no bucket.

**Post-apply adversarial review (15 findings raised, 10 confirmed, 5 refuted).** The
database boundary held — every confirmed defect was above it, in the client surface and
the server action. Fixed in this milestone:

| Defect | Consequence |
|---|---|
| Camera mounted on `cameraRoom` alone, and the client session never expired | Camera could open ~30+ min after the gate passed, and re-checking was unreachable in-tab |
| `getUserMedia` resolving after teardown | A live stream re-attached to an unmounted component; recording indicator stayed lit until the tab closed |
| No in-flight guard on `openCamera`; object URL registered post-teardown | Orphaned stream / unrevoked blob |
| `LiveCamera` not keyed by room | A still frame from one room displayed under another room's name |
| Concurrent passing checks collided on `capture_sessions_one_active` | The losing request reported failure after the gate had already passed; now adopts the existing session |
| `reported_accuracy_metres` written unclamped into `numeric(8,2)` | A browser reporting ≥1e6 m raised **22003** and lost the entire attempt row, turning a precise accuracy refusal into a generic error. Reproduced live, then fixed |
| `Number()` coercion of client accuracy | `Number(null) === 0` — the STRONGEST accuracy claim — so an omitted accuracy was recorded as a perfect fix instead of failing `INVALID_FIX` |

Two findings were reported to the CTO rather than changed unilaterally, because they
touch shared 0027 authority semantics or an accepted product tradeoff: the
single-occupancy selection in `getPropertyAuthority()` (fail-closed), and the
coarse `PASSED` / `FAILED_DISTANCE` discriminant being a bounded distance oracle for
someone who is already an ACTIVE participant and therefore already knows the address.

Ledger note: 0027 remains unregistered — see
`docs/architecture/supabase-migration-ledger-reconciliation.md`. Not backfilled.

---

### Inspection foundation — 0029 (verified live 2026-08-12)

| | 0027 | 0028 | 0029 |
|---|---|---|---|
| Live schema applied | **YES** (manually) | **YES** (`apply_migration`) | **YES** (`apply_migration`) |
| Ledger registered | **NO** | **YES** — `20260812005945` | **YES** — `20260812140919` |
| Runtime verified | via 0028 | **YES** | **YES** — 33/33 |

Live: 3 tables (`property_inspections` 13 cols, `inspection_participants` 11,
`inspection_rooms` 20), 5 functions, 6 row triggers, RLS on all 3, **3 SELECT-only
policies, zero write policies**. `create_property_inspection` is granted to
`service_role` only — not callable by `authenticated`.

**Correction:** the Prompt 2 report and the migration's own comment claimed
`property_inspections` 14 and `inspection_rooms` 21. Both were hand-written figures
that were never mechanically counted. The DDL is 13/11/20 and live matches it exactly;
the migration comment has been corrected. The live schema was never wrong.

**Runtime verification, 33/33 assertions**, with GRANT positive controls proving the
denials are RLS rather than missing privilege. Covered: bounded window (14-day accepted,
end-before-start and >90-day rejected); status/timestamp coherence; room snapshot with
**pinned scope**; room-by-room HMO with **3 distinct tenancies in ONE inspection**;
cross-property room attachment rejected by **composite FK (23503)**; wrong-occupant
private-room claim rejected by **trigger (23514)**; assignment ended-before / starts-after
the window both denied; claim coherence; expired-claim reclaim; snapshot immutability;
direct INSERT/UPDATE denied; create-RPC unreachable from `authenticated`; and a
future-only occupant denied both participation and read. All test rows rolled back via
the sentinel pattern — the seven property tables and three inspection tables are empty.

**Generated types reconciled:** +3 tables, **0 removals, 0 unrelated drift**.
`src/lib/property/inspection-db.ts` deleted, zero remaining references.

Ledger note: 0027 remains unregistered — see
`docs/architecture/supabase-migration-ledger-reconciliation.md`. Not backfilled.

---

### Property foundation — CURRENT STATE (verified live 2026-08-12, post-0028)

| | 0027 | 0028 |
|---|---|---|
| Live schema applied | **YES** (manually, via SQL editor) | **YES** (via Supabase MCP `apply_migration`) |
| Ledger registered | **NO** | **YES** — `20260812005945` |
| Runtime verified | via 0028 | **YES** |

**Live schema now matches the final repository specification.** Verified directly
against `pg_catalog`, not inferred from migration success: 7 tables, 7 functions,
11 row triggers, 6 SELECT policies, RLS enabled on all 7 tables, **zero policies on
`property_address_anchors`**, `properties` at 14 columns with `archived_at` and
`properties_archived_coherent`, `occupancy_source` present as NOT NULL with **no
default**, `created_via` gone, and every behaviour-gating vocabulary uppercase
while `room_type` / `tenancy_type` remain lowercase by design. Both partial unique
indexes were rebuilt with uppercase predicates — a stale lowercase predicate would
have silently stopped enforcing uniqueness rather than erroring.

**Runtime RLS verified as a real `authenticated` role** (15/15 assertions), with a
positive control confirming `GRANT` exists — so the write denials are genuine RLS
rejections, not missing privileges. All test rows were rolled back; the seven
tables remain empty.

**Generated types reconciled.** `src/lib/supabase/types.ts` regenerated from the
live project: +7 property tables, 0 removals, 0 unrelated table changes. The file
grew 1446 → 2631 lines because the previous copy was hand-compacted (39 uses of
`Update: Partial<Insert>`, a shape the generator never emits) — structural
pre-existing drift, now resolved. The temporary shim `src/lib/property/db.ts` has
been deleted with zero remaining references.

Ledger bookkeeping: see `docs/architecture/supabase-migration-ledger-reconciliation.md`.

---

### 0027 — historical record of the drift (resolved by 0028)

**Verified live 2026-08-12.** All 7 tables exist, RLS is enabled on all 7, there are
6 SELECT policies, **zero policies on `property_address_anchors`** (the deny-all
table, as designed), and all 7 tables are **empty (0 rows)**.

**Ledger: NOT REGISTERED.** `supabase_migrations.schema_migrations` still holds
only the four June 5–6 entries. The schema was applied by hand.

**The live result is a SPLIT-BRAIN schema and is currently non-functional.**
Tables are the pre-Prompt-1.1 version (lowercase vocabularies, `created_via`, no
`archived_at`); every function is the final Prompt-1.1 version (UPPERCASE,
references `occupancy_source`). Cause: 0027 uses `create table if not exists` but
`create or replace function`, so running the file twice — once before the Prompt
1.1 edits and once after — leaves tables at the first version while replacing
every function. This is the "re-paste is safe but BLIND" hazard the migration
header warns about, and it actually happened.

Consequences until corrected:
- `is_property_occupant()` tests `('ACTIVE','ENDED')`; the table CHECK allows only
  lowercase. No row can satisfy it, so **all six SELECT policies return nothing**.
- `property_occupancy_guard()` reads `new.occupancy_source`, which does not exist
  on the table — **every occupancy INSERT/UPDATE raises 42703**.
- `property_invitation_guard()` requires inviter status `'ACTIVE'` — **every
  invitation insert fails**.

**Correction:** `0028_0027_reconciliation.sql` (written, not applied). Forward-only;
0027 is production history and was not rewritten. Because the tables are empty the
value migrations are no-ops today, and the file is also a no-op against a database
built from the final 0027.

**Migration numbering changed as a result:** 0028 is now the reconciliation. The
planned inspection foundation moves to 0029, media to 0030, findings to 0031,
report snapshots to 0032. Numbers follow reality, not the earlier plan.

Generated types were **NOT** regenerated and `src/lib/property/db.ts` was **NOT**
removed — doing either against the drifted schema would bake the wrong vocabulary
into the repo and break the property code. Both happen after 0028 is applied.

Historical note — the pre-apply state of this entry:
`0027_property_occupancy_foundation.sql` was **WRITTEN, NOT APPLIED, NOT VERIFIED.**

Do not mark it applied here until it has actually been run. When it is applied:

1. Run the verification block at the foot of the migration file (table count,
   RLS count, policy count — `property_address_anchors` must show ZERO policies —
   function count, and the per-table column counts).
2. Run `scripts/verify-0027-rls.sql`, which asserts the behavioural guards
   (back-to-back occupancies do not overlap, shared rooms cannot be privately
   assigned, cross-property assignment is refused, the invite backdate bounds
   hold). It rolls back and leaves no trace.
3. Register the ledger entry.
4. Regenerate `src/lib/supabase/types.ts` from the live project, then delete
   `src/lib/property/db.ts` and point the property code at `supabaseAdmin()`.
   That shim exists only because the tables do not exist yet.

Consolidated in Prompt 1.1 (still unapplied): added `properties.status` +
`archived_at`, renamed `created_via` to `occupancy_source`, and normalised the
property domain's behaviour-gating vocabularies to UPPERCASE. Expected object
counts after apply: **7 tables, 7 functions, 11 row triggers, 6 policies**, and
**zero policies on `property_address_anchors`**. Per-table column counts:
properties 14, property_address_anchors 12, tenancies 10, property_occupancies
13, property_rooms 9, room_occupancy_assignments 8, property_invitations 16.

### Deterministic media processing — 0033 (APPLIED and verified live 2026-08-12)

| | 0032 | 0033 |
|---|---|---|
| Live schema applied | **YES** | **YES** (`apply_migration`) |
| Ledger registered | `20260812173308` | **YES** — `20260812190902` (name `media_processing`) |
| RLS script | 27/27 | **YES** — 27/27, rolled back |
| Integration | 30/30 | **YES** — 28/28, 0 artifacts |

**Live counts:** `property_media_processing_jobs` **17 columns**, 11 CHECKs, 1 FK,
3 indexes, RLS on, **0 policies (deny-all)**, 2 triggers.
`property_media_derivatives` **15 columns**, 11 CHECKs, 1 FK, 4 indexes, RLS on,
**1 policy**, 0 triggers.

**Additive only, confirmed live:** `property_media` still **38 columns**, `storage.objects`
still **13 policies**, bucket limit still 104857600. 0033 alters no existing table.

**The migration file's trailing verification comment is WRONG and was left alone.** It
predicts 18 job columns and 14 derivative columns; the live truth is **17 and 15**. The
DDL is authoritative and was applied byte-for-byte (sha256
`aa9babee1feaadbd6085013e75e779248acf74b4fe0021fb4381417f50714294`, diffed against the
repo file before apply). Applied migrations are history and are not edited — the correct
counts live here instead.

**A real drift the apply exposed.** The Prompt 6C callback route, typing shim and RLS
script all referenced `property_id`, `inspection_id`, `width_px`, `height_px` and
`produced_by_job_id` on `property_media_derivatives`. **None of those columns exist** —
the table carries `width`/`height` and reaches lineage through `media_id` alone. The
hand-written shim had declared its own row types, so the compiler could not see the
disagreement; nothing caught it because the callback had never executed. Deleting the shim
and recompiling against generated types surfaced every instance at once. This is the
argument against hand-maintained row types for a pending schema: the shim was not just
unhelpful, it actively masked the bug it was meant to prevent.

**Generated types regenerated:** 59 → **61 tables, exactly +2**
(`property_media_processing_jobs`, `property_media_derivatives`), 0 removed, 0 unrelated
drift. `src/lib/property/media-processing/db.ts` deleted — 0 remaining references, and no
`any`, `as any`, `@ts-ignore`, `@ts-expect-error` or `as unknown as` in the processing code.

**Derivative read exposure — a live finding, not a change.** The policy
`uploader reads own media derivatives` carries **no `derivative_type` predicate**, so
`ANALYSIS_VIDEO` metadata is readable by the uploader on exactly the same terms as
`POSTER`. Bytes remain unreachable either way (no `storage.objects` policy). Narrowing
this to POSTER-only would need a new migration and is recorded as an open decision, not
made silently here.

### 0034 + 0035 — APPLIED and verified live (2026-08-12)

| | 0034 derivative access narrowing | 0035 property findings |
|---|---|---|
| Applied | **YES** | **YES** |
| Ledger | `20260812205906` | `20260812210405` |
| Dry run (pre-apply) | 15/15 PASS, rolled back | 35/35 PASS, rolled back |
| Live RLS script | **15/15 PASS**, rolled back, 0 fixtures | **35/35 PASS**, rolled back, 0 fixtures |
| Positive controls | `deriv_sel=t media_sel=t` | `find_sel=t fmedia_sel=t media_sel=t` |
| Integration | — | **19/19 PASS**, 0 orphans |

**Live counts, read from the catalog after apply (not from migration comments):**

- `property_media_derivatives`: **1 policy** (`uploader reads own media posters`), 0 write
  policies, RLS on, **15 columns unchanged**.
- `property_findings`: **18 columns**, 9 CHECKs, **7 FKs — all composite, all NO ACTION**,
  5 indexes, RLS on, 1 policy, 1 trigger.
- `property_finding_media`: **4 columns**, 2 FKs, 3 indexes, RLS on, 1 policy, 1 trigger.
- 2 functions: `property_finding_guard`, `property_finding_media_lineage_valid`.
- **0 write policies** across both findings tables.

**Unchanged by both migrations, verified:** `property_media` 38 columns · `storage.objects`
13 policies (fingerprint `83ef44bee13341e8bd58ebef5f3a0877`) · bucket 100 MB / 4 MIME types ·
3 live `move_in_*` tables.

**Generated types:** 61 → **63 tables, exactly +2**, 0 removed, 0 unrelated drift. Both new
tables carry Row/Insert/Update/Relationships. The pending-schema shim `findings-db.ts` and its
contract test are **deleted** — 0 references, and no `any`, `as any`, `@ts-ignore`,
`@ts-expect-error`, `as unknown as` or `as never` anywhere in the findings code.

**The two structural FKs that carry the design:**

```
(inspection_room_id, room_scope_snapshot)      -> inspection_rooms (id, room_scope)
(documented_by_participant_id,
 documented_by_occupancy_id)                   -> inspection_participants (id, property_occupancy_id)
```

The first makes a finding claiming a scope its room does not have unrepresentable. The second
ties the participant to the occupancy, so a finding cannot name a participant and an occupancy
that have nothing to do with each other.

**Live vocabularies:** `source` CHECK is `= 'MANUAL'` (no `AI_ASSISTED` yet, by design);
`status` CHECK is `DOCUMENTED | WITHDRAWN` (no `CONFIRMED` — that word already means "first-hand
assertion" elsewhere in this system).

**Derivative browser-access matrix after 0034:**

| Derivative | Where it lives | Browser | Enforced by |
|---|---|---|---|
| PHOTO_THUMBNAIL | `property_media.thumbnail_object_path` | **readable** | server capability layer |
| PHOTO_ANALYSIS | `property_media.analysis_object_path` | **internal only** | server capability layer *(no policy can do this — see below)* |
| VIDEO_POSTER | `property_media_derivatives` | **readable** (READY only) | RLS policy + capability layer |
| ANALYSIS_VIDEO | `property_media_derivatives` | **internal only** | RLS policy + capability layer |

**The honest limitation.** Photo derivatives are COLUMNS on `property_media` (0031), not rows in
`property_media_derivatives` (0033) — two systems for one concept. Postgres has no column-level
RLS, so no policy can hide `analysis_object_path` from a row the uploader may otherwise read. The
path STRING stays visible; the BYTES do not, because the bucket has no `storage.objects` policy and
every read is a server-minted signed URL for a kind `canReadEvidenceDerivative` has approved.
Converging the two systems is processing-contract-v2 work — a schema change, not a privacy fix.

Before this prompt, nothing prevented the photo analysis image from being served at all: it was
simply never requested. `toPhotoView` also bypassed the `evidenceStorage()` seam, so it was the one
signed-read mint in the repo that an access rule added to the seam would not have covered. Both are
now closed.

**0035 authorship:** the documenter is a **property occupancy**, bound to its participant by the
composite FK `(documented_by_participant_id, documented_by_occupancy_id) → inspection_participants
(id, property_occupancy_id)`. Seven composite FKs in total, all NO ACTION. The privacy pin is
structural: `(inspection_room_id, room_scope_snapshot) → inspection_rooms (id, room_scope)` makes a
finding claiming a scope its room does not have unrepresentable.

**0035 deliberately omits** `source_ai_observation_id` and the `AI_ASSISTED` source value. 0036
adds the column, its FK and the widened vocabulary together, when the observation table exists —
rather than shipping a FK to nothing or a source value nothing can produce.

### 0036 — AI foundation, APPLIED and verified live (2026-08-12)

| | value |
|---|---|
| Applied | **YES** — ledger `20260812220815` (`property_ai_foundation`) |
| Migration sha256 (as reviewed and applied) | `a01c54e3aa25e1b1b4e50345b238bc34120bfc94539a28972f1ec276e6d56bda` |
| Dry run (pre-apply) | 44/44 PASS, rolled back |
| Live RLS script | **44/44 PASS**, rolled back, 0 fixtures |
| Positive controls | `runs_sel=t obs_sel=t obsmedia_sel=t find_sel=t` |
| Mock AI integration | **29/29 PASS** through the real service path, 0 orphans |

**Live counts, read from the catalog:**

- `property_ai_runs`: **27 columns**, 20 CHECKs, **7 FKs (all composite, all NO ACTION)**,
  5 indexes, 1 trigger, RLS on, **0 policies — deny-all**.
- `property_ai_observations`: **15 columns**, 9 CHECKs, 4 FKs, 3 indexes, 1 trigger, RLS on,
  **1 policy**.
- `property_ai_observation_media`: **4 columns**, 2 FKs, 1 trigger, RLS on,
  **0 policies — deny-all**.
- `property_findings`: **19 columns** (`+source_ai_observation_id`);
  `source` CHECK now `MANUAL | AI_ASSISTED`; unique index
  `property_finding_ai_observation_uq` where not null; `property_finding_guard()` **replaced** so
  the new provenance column is frozen.
- **0 write policies** across all three AI tables.

**Unchanged:** `property_media` 38 columns · `storage.objects` 13 policies · bucket · V1 tables.

**Function ↔ table compatibility matrix (live `pg_get_functiondef`), 0 unresolved:**

| function | table | referenced columns | unresolved |
|---|---|---|---|
| `property_ai_run_guard` | `property_ai_runs` | 16 | **0** |
| `property_ai_observation_guard` | `property_ai_observations` | 12 | **0** |
| `property_ai_observation_media_lineage_valid` | `property_ai_observation_media` | 2 | **0** |
| `property_finding_guard` | `property_findings` | 14 | **0** |

Every status/scope/source/review literal the four functions compare against is representable in a
live CHECK. The only apparent exception is `'UPDATE'`, which is `tg_op` — a plpgsql trigger
variable, not a column vocabulary.

**Generated types:** 63 → **66 tables, exactly +3**, `property_findings` 18 → 19 columns,
**0 unrelated drift** (verified by diffing every other table's column set).

**All three pending-schema shims are now gone** — `media-processing/db.ts`, `findings-db.ts` and
`ai/ai-db.ts` — along with the two contract tests that existed only to police them. Unit count
moved 434 → **418** for that reason, not through deletion of real coverage. The generated types are
now the structural contract.

**One structural refactor the verification forced.** The AI domain moved to
`src/lib/property/ai-service.ts`, with `property-ai-actions.ts` reduced to thin wrappers. Reason:
everything exported from a `"use server"` file is a callable server action, so a core function
taking an already-resolved actor could not live there — exporting it would let a browser call it
with a forged actor and skip authorisation. Same shape as `video-service.ts`, and it is what lets
the integration drive the real domain path rather than a reimplementation.

**AI remains OFF.** `PROPERTY_AI_ENABLED`, `PROPERTY_AI_IMAGE_ENABLED`,
`PROPERTY_AI_VIDEO_ENABLED` unset; `PROPERTY_AI_PROVIDER` none. The integration enables them in its
own process only and restores them in teardown. No Gemini SDK, no Vertex call, no GCS, no AI Cloud
Run service. `PROPERTY_MEDIA_PROCESSING_ENABLED` still `false`.

---

### 0038 — user consents, **APPLIED and verified live** (2026-08-16)

The account-setup screen already records, in copy, that accepting "records the date and time you
agreed" to versioned Terms and Privacy documents plus an optional marketing permission. Until now
there was nowhere for that to land — no consent table exists in 0000–0037, and a boolean on
`profiles` would have destroyed the two facts that make a consent record worth keeping (which
version, and when). 0038 adds the destination.

| | value |
|---|---|
| Applied | **YES** — project `Accqui_hiring` (`kslhjgbvivxtgbeikpsr`), ledger `20260816013142` (`user_consents`) |
| Applied via | `apply_migration` (transaction wrapper omitted so the tool owns the tx and the ledger registers — a stray inner `commit` is exactly how earlier migrations went applied-but-unregistered) |
| Migration sha256 (file, as reconciled to live) | `8aa80b7e3f1a0d6696899d74493de6ad663aa1ae171e5dd777da5cd4a34a2ac5` |
| Pre-flight | 0 colliding enums / table / function; `auth.users` present; `gen_random_uuid` available |

**Live counts, read from the catalog:**

- Table `public.user_consents` — **8 columns**, **2 CHECKs**
  (`user_consents_version_coherent`, `user_consents_version_nonempty`), **1 FK**
  (`user_id → auth.users`, `on delete cascade`), **2 indexes** (PK + `user_consents_latest_idx`),
  **1 trigger** (`user_consents_no_update`, BEFORE UPDATE), RLS on, **1 SELECT policy**
  (`user reads own consents`), **0 write policies**.
- **3 enums:** `consent_type` (`TERMS_OF_USE` / `PRIVACY_NOTICE` / `PRODUCT_UPDATES`),
  `consent_decision` (`GRANTED` / `WITHDRAWN`), `consent_source`
  (`ACCOUNT_CREATION` / `ACCOUNT_SETTINGS`).

**Behaviour verified live (each test seeded and rolled back — table left at 0 rows):**

- **Trigger fires:** an `UPDATE` on a seeded row raised `user_consents rows are immutable …`; a
  `DELETE` on the same row succeeded (1 row). Append-only-except-erasure holds, and the cascade
  path stays open — the reason the guard is UPDATE-only.
- **RLS filters:** under `set local role authenticated` with user A's `sub` claim, A saw its own
  row (1) and **not** user B's (0). `get_advisors` cannot check this — service role bypasses RLS —
  so it was exercised directly, the pattern `scripts/verify-0027-rls.sql` uses.
- **Advisors:** the migration introduced exactly one lint, `function_search_path_mutable` on
  `user_consents_no_update`, now cleared by `set search_path = ''` on the function (matching every
  property-domain function; the body references no objects, so it is hygiene, not an exposure).
  All other lints (`rls_enabled_no_policy` on the deny-all tables, the SECURITY DEFINER functions,
  leaked-password protection) pre-date this migration.

**Generated types:** regenerated into `src/lib/supabase/types.ts` — **exactly +1 table
(`user_consents`) and +3 enums, 0 removed, 0 unrelated drift**; `tsc --noEmit` clean across the
repo.

**Design notes.** Document versions are pinned in **code** — `CONSENT_DOCUMENT_VERSIONS` in
`src/lib/account/consent.ts` — not in this table, for the reason the AI model id is pinned in code
(a value that changes what an agreement MEANS must not change without a code review). The table
stores which version was agreed, never what "current" is. The `version_coherent` CHECK is the
structural twin of the findings source/observation CHECK: a versioned document must carry a
version and marketing must not.

**Still deferred (not part of applying the schema):** the write path — `POST /v1/consents` and
consent status on `GET /v1/me` — is now UNBLOCKED (types exist) but not yet built. Renting
situation remains a separate, undecided product question, and the consent document TEXT (the actual
Terms/Privacy copy behind version `2026-08-16`) does not exist yet — the version string points at
nothing until it is written.

### 0039 & 0040 — idempotency, **PENDING (written, NOT applied)**

- **0038** (`user_consents`) is **APPLIED and verified live** (see above).
- **0039** (`0039_property_rooms_idempotency.sql`) — property-scoped idempotency
  ledger + `add_property_rooms_idempotent`. **PENDING.** The rooms write path
  calls that RPC via a hand-written type shim; it does not run until 0039 lands.
- **0040** (`0040_consent_idempotency_ledger.sql`) — account-scoped idempotency
  ledger (`account_idempotency_records`) + the atomic `record_consents_idempotent`
  SECURITY DEFINER function (server-role only; execute revoked from
  public/anon/authenticated). **PENDING.** `POST /v1/consents` calls that RPC via
  a type shim in `src/lib/supabase/types.ts`; it does not run until 0040 lands.

Apply order when ready: 0039, then 0040. After each, verify column counts and
regenerate `types.ts` (the shims become zero-diffs). Do not apply as a side
effect of any feature work.

### 0041 — accepted-photo count aggregate, **PENDING (written, NOT applied)**

- **0041** (`0041_accepted_photo_counts_fn.sql`) — `public.accepted_photo_counts(
  p_inspection_id, p_viewer_occupancy_id)`, a **SECURITY INVOKER** SQL function
  returning `(inspection_room_id, accepted_photo_count)` **grouped**, for the
  Move-In Hub's per-room accepted-photo count. Counts `media_type='PHOTO' AND
  status='READY'` only; private rooms scoped inside the function to the viewer's
  own subject. EXECUTE **revoked from public/anon/authenticated, granted to
  `service_role` only** (not a renter-facing RPC). **PENDING.**
  `getInspection{View,Detail}ForUser` call it via `db.rpc("accepted_photo_counts",
  …)` through a hand-written shim in `types.ts`; until it lands the RPC errors,
  which the reader turns into **READ_FAILED** (never a fabricated 0). Adds **no
  table and no index** — the existing `property_media_inspection_idx
  (inspection_id, status)` (0031) serves the access path; the GROUP BY runs over
  the small per-inspection row set.

0041's FUNCTION references only the already-applied `property_media` (0031), but it
must **NOT** be applied independently: migrations advance in strict numerical order,
and `0039`/`0040` are also PENDING. Apply the whole chain in order (`0039` → `0040`
→ `0041`), verifying each, and treat `0041` as blocked if an earlier migration is
not approved or fails verification — see the runbook below. After applying,
regenerate `types.ts` (the shim becomes a zero-diff) and verify the grant is
`service_role` only. Do not apply as a side effect of any feature work.

**Runtime verification is PENDING** — the design is approved but the function has
not run against a real database. Before production, apply 0041 in a non-prod
environment and run the full checklist (verify script, grant checks, a
representative query-plan test, PostgREST resolution): see
`docs/architecture/move-in-hub-photo-count-runbook.md`. Migration-first ordering
(apply 0041 → deploy code) is mandatory.

### 0042 — property_documents (Tenancy Documents domain), **PENDING (written, NOT applied)**

- **0042** (`0042_property_documents.sql`) — the property-scoped document store behind
  the Move-In Hub "Tenancy documents" card and the Documents screen. Adds **one table**
  (`property_documents`), **two PRIVATE storage buckets** (`property-documents-quarantine`,
  `property-documents-clean`, both with **ZERO** `storage.objects` policies — signed-URL
  only, the 0031 pattern), **three functions**, **one SELECT policy**, five indexes and a
  status-machine/immutability guard trigger. **PENDING.**
- **The first household-shared read predicate in this DB.** `can_view_shared_document(
  property_id, window_start, window_end)` (SECURITY DEFINER, granted authenticated+service_role)
  admits a SHARED document only to a viewer whose ACTIVE|ENDED occupancy at THAT property
  **overlaps the pinned access window** via `occupancy_period()` — property membership alone
  is never enough. PRIVATE is `owns_capture_session(subject)` (the uploader). The SELECT
  policy also requires `status='READY'` and `superseded_by_document_id is null`.
- **Count aggregate.** `viewer_visible_document_count(property_id, **user_id**)` — SECURITY
  INVOKER, **service_role-only EXECUTE** (revoked from public/anon/authenticated), returns
  `(property_id, document_count)` **grouped**. Keyed on the viewer's **user id** (NOT one
  occupancy) so it mirrors the auth.uid()-scoped RLS EXACTLY — a two-stint occupant's Hub
  count never undercounts its own list. A read fault must surface as **READ_FAILED**, never
  a fabricated 0; a non-occupant returns **no row** (the honest "0 via absence").
- **Immutability.** `property_documents_guard()` enforces the status machine `AUTHORISED →
  UPLOADED → SCANNING → READY → PURGE_REQUESTED → PURGED` (+ FAILED/REJECTED off-ramps) and
  freezes provenance + visibility + access-window + lifecycle timestamps once READY. The
  frozen-column list is **hand-maintained** (the 0032 lesson): any later migration adding a
  provenance/visibility column MUST extend it. Erasure stays reachable (READY→PURGE_REQUESTED
  →PURGED); supersession pointers stay settable (a new version, never an overwrite).

**⚠️ ONE PRODUCT INTERPRETATION TO CONFIRM BEFORE APPLY.** CTO decision 7 says PRIVATE is
visible to "uploader/**assigned occupancy**". 0042 encodes the **narrow** reading —
`documents_private_subject_is_uploader` CHECK forces a PRIVATE doc's subject to equal its
uploader (private-to-me). This is the fail-closed default (un-disclosing is impossible;
widening to manager→member private docs is a trivial `drop constraint` migration). It is
NOT applied yet — **confirm the reading before apply**, since it is the harder layer to change.

0042 is the **fourth PENDING migration**. Strict apply order is **0039 → 0040 → 0041 → 0042**;
0042 must **NOT** be applied independently even though its objects reference only already-applied
tables (0027 occupancy, 0031 property_media). Type-gen will not see `property_documents` until
0042 lands, so the Documents contracts (Slice D1 #37) call it through a **hand-written shim in
`src/lib/supabase/types.ts` + `db.rpc()`**, the 0041 pattern. Apply the whole chain in order,
verify each (`scripts/verify-0042-documents.sql` for RLS admit/deny + grants + count + write-
denial + immutability), then regenerate `types.ts` (the shim becomes a zero-diff). See
`docs/architecture/documents-domain-runbook.md`. Do not apply as a side effect of feature work.

**Runtime verification is PENDING** — the schema is approved but has never run against a real
database. Documents ships **flag-off** (`documentsEnabled=false`) until the runbook's production
blockers clear (Cloud Run keyless identity, scanner deployment + operation, purge execution, and
non-prod verification all green). Legal retention duration is undecided; policy-driven purge stays
disabled until approved.

### 0043 — race-safe document authorise/finalise/promote, **PENDING (written, NOT applied)**

- **0043** (`0043_property_documents_authorize.sql`) — three SECURITY DEFINER functions
  (service_role-only EXECUTE) that are the atomic tail of the Documents write path. Adds
  **no table**.
  - `authorize_property_document(...)` — `pg_advisory_xact_lock` per property, then idempotency
    (existing `(occupancy, property, key)` → REPLAYED), then quota (max 100 ACTIVE / 1GB total,
    declared sizes), then the AUTHORISED insert. Concurrent authorisations cannot race past a
    quota — the check and the insert are one locked step, not a read-then-insert.
  - `finalize_property_document(...)` — re-checks the 1GB total with the SERVER-VERIFIED actual
    size (closing declared-small-then-upload-large gaming), then CAS AUTHORISED→UPLOADED with the
    committed provenance. The CAS makes a double finalisation idempotent.
  - `promote_property_document(...)` — CAS SCANNING→READY and, in the SAME transaction, stamps the
    original's `superseded_by_document_id` (idempotent via `is null`). This is why the current
    version never vanishes mid-replacement and a failed replacement leaves the original current.

0043 is the **fifth PENDING migration**. Strict apply order is now **0039 → 0040 → 0041 → 0042 →
0043**; 0043 depends on 0042's `property_documents`. The Documents service calls all three via
hand-written shims in `src/lib/supabase/types.ts` (Args + `Returns: Json`). Verify grants with
`scripts/verify-0042-documents.sql` (extended for the 0043 functions) and the outcomes
(CREATED/REPLAYED/QUOTA at the ceiling/COMMITTED/ALREADY_FINALISED/READY/SUPERSEDE_STALE) with
`scripts/verify-0043-documents-authorize.sql`; the advisory-lock serialisation under parallel
connections is a post-apply concurrent-harness item. Do not apply as a side effect. Documents ships
flag-off regardless — see the runbook.

### 0044 — SHARED visibility scoped to tenancy/household period, **PENDING (written, NOT applied)**

- **0044** (`0044_property_documents_visibility_scope.sql`) — the D1.1 privacy correction. Closes
  the open-ended-window inheritance hole in 0042: a SHARED document was visible to any occupancy
  OVERLAPPING a pinned time window, so an open window (rolling tenancy) leaked to a later, unrelated
  occupant. **PENDING.**
- Adds an **immutable** `visibility_tenancy_id` column (composite-FK to `tenancies(id, property_id)`;
  a CHECK requires it for SHARED and forbids it for PRIVATE; the guard rejects ANY change to it, at
  any status). Rewrites the SHARED predicate in ALL THREE places to **SAME TENANCY *and* WINDOW
  OVERLAP** — `can_view_shared_document(property_id, visibility_tenancy_id, start, end)` (4-arg, drops
  the 3-arg), `viewer_visible_document_count`, and the RLS SELECT policy. PRIVATE stays uploader-only.
- **Security posture (per CTO):** `authorize`/`finalize`/`promote_property_document` switch to
  **SECURITY INVOKER** (they run as service_role, which already bypasses RLS — DEFINER was
  unnecessary). `can_view_shared_document` stays SECURITY DEFINER (an RLS predicate that must
  authoritatively read occupancies to decide access — the genuinely-necessary case). All qualify
  relations under `search_path=''`; write RPCs EXECUTE service_role-only, the predicate
  authenticated+service_role.
- `authorize_property_document` gains `p_visibility_tenancy_id` (drops the 21-arg, creates the 22-arg);
  the service derives the scope server-side from the uploader's ACTIVE occupancy and fails closed
  (`SHARED_SCOPE_UNAVAILABLE`) when there is no authoritative tenancy. The client never supplies it.

Strict apply order is now **0039 → 0040 → 0041 → 0042 → 0043 → 0044**. 0044 depends on 0042/0043.

**Disposable-DB verification RAN and PASSED.** `scripts/db-verify/run.sh` stands up a throwaway
local Postgres (Docker), seeds the Supabase + property prerequisites, applies 0042→0043→0044, and
runs `verify-0042/0043/0044` + concurrent-quota + idempotency + concurrent-supersession + EXPLAIN.
All green; the run caught (and this change fixed) a real 0044 policy-drop ordering bug and two
under-length idempotency keys in the verify scripts. **EXPLAIN at 300-doc / 61-occupancy volume,
with production's 0027 occupancy indexes replicated in the harness** (`property_occupancies_
property_idx`/`_user_idx`/`_tenancy_idx`/`_one_live`): the count predicate uses
`property_documents_current_idx` (0042) on the doc side (the harness now ASSERTS this — a missing
doc-side index fails the run) and `property_occupancies_user_idx` (0027) on the occupancy side;
~1.1 ms. Both indexes already exist, so **0044 adds NO new index**. The occupancy side is a small
per-property set whose scan choice varies with volume; production index adequacy at scale is
confirmed on apply. This local proof NEVER touches a remote project; production apply of the chain
remains outstanding.
