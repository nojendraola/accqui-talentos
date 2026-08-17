# Deployment runbook — Move-In Hub accepted-photo count (migration 0041)

**Status: design APPROVED, PENDING RUNTIME VERIFICATION.** The DB-side aggregate
(`public.accepted_photo_counts`, migration `0041_accepted_photo_counts_fn.sql`) and
the server code that calls it are committed to the local baseline (`ea8007d`,
`170d76d`) but the migration is **written, NOT applied**, and the function has
**not been exercised against a real database**. This runbook is the gate between
"committed" and "in production".

## Deployment ordering — MIGRATION FIRST (non-negotiable)

`0041` MUST be applied before any server code that calls `accepted_photo_counts`
is deployed. The Hub readers (`getInspectionViewForUser` /
`getInspectionDetailForUser`) call the RPC via a hand-written `types.ts` shim;
until the function exists, the RPC errors and the reader returns `READ_FAILED`
(fail-closed — never a fabricated `0`), so a code-before-migration deploy takes the
whole Hub read down. Deploy order is therefore: **apply 0041 → confirm → deploy code.**

`0041` is independent of the other pending migrations (it adds only a function over
the already-applied `property_media`, 0031), so it may be applied on its own; it
does not require 0039/0040.

## Pre-production verification (run in a NON-PRODUCTION Supabase environment)

Do all of the following against a non-prod project that has `0027`–`0032` and
`0041` applied, then — only if every step passes — promote to production.

1. **Apply 0041** (Supabase SQL editor or MCP `apply_migration`). Do NOT apply as a
   side effect of feature work; it is a deliberate, reviewed step.

2. **Behavioural assertion.** Run `scripts/verify-0041-photo-counts.sql`. Expect it
   to end with `SENTINEL|PASS: …` (it seeds a real HMO fixture, asserts the SHARED
   household total, the PRIVATE subject-scoping — two subjects in one reassigned
   room, each seeing only their own — and the PENDING exclusion, then rolls back).
   A `FAIL …` or `SKIPPED` line means do not promote.

3. **Permission / grant checks.**
   - `select proname, prosecdef from pg_proc where proname='accepted_photo_counts';`
     → `prosecdef = f` (SECURITY INVOKER, not DEFINER).
   - `select proacl from pg_proc where proname='accepted_photo_counts';`
     → EXECUTE for `service_role` only; **no** `anon` / `authenticated` / `public`.

4. **Representative query-plan test.** With a representative volume of `property_media`
   for one inspection (rooms × household × captures — seed it, since capture is OFF
   in every environment today and the table is otherwise empty), run
   `EXPLAIN ANALYZE` on the function body's query and confirm it uses
   `property_media_inspection_idx (inspection_id, status)` for the access path and
   does not regress to a full scan or a costly sort. Only add a covering index (in a
   new migration) if this plan on real-shaped data shows a need — the committed
   analysis (no live plan was available at authoring time, empty table) concluded no
   new index is warranted.

5. **PostgREST resolution.** After `create function`, PostgREST reloads its schema
   cache before `db.rpc("accepted_photo_counts")` resolves. Confirm the RPC works
   through PostgREST (not only via raw SQL) — until the cache reloads, every Hub read
   is `READ_FAILED` (fail-closed, but verify the window has passed before deploying).

6. **Type regeneration.** Regenerate `src/lib/supabase/types.ts`
   (Supabase MCP `generate_typescript_types`); the hand-written 0041 shim becomes a
   zero-diff. Re-run `tsc --noEmit`.

## Production deployment

Only after steps 1–6 pass in non-prod: apply `0041` to production, confirm the grant
+ PostgREST checks (steps 3, 5) there, THEN deploy the server code. Register the
applied state in `docs/DB_BASELINE.md` (move the 0041 entry from PENDING to applied,
with column/grant verification, per the file's convention).

## Rollback

The change is additive and fail-closed: if the function misbehaves post-apply,
`drop function public.accepted_photo_counts(uuid, uuid);` returns the Hub reads to
`READ_FAILED` (not a wrong count). The safer rollback is to revert the *code* deploy
(the readers stop calling the RPC), which restores the Hub without touching the DB.
Never leave code that calls the RPC deployed against a database where the function
was dropped.
