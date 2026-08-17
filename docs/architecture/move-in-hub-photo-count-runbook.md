# Deployment runbook — Move-In Hub accepted-photo count (migration 0041)

**Status: design APPROVED, PENDING RUNTIME VERIFICATION.** The DB-side aggregate
(`public.accepted_photo_counts`, migration `0041_accepted_photo_counts_fn.sql`) and
the server code that calls it are committed to the local baseline (`ea8007d`,
`170d76d`) but the migration is **written, NOT applied**, and the function has
**not been exercised against a real database**. This runbook is the gate between
"committed" and "in production".

## Migration ordering — STRICT NUMERICAL ORDER, WHOLE PENDING CHAIN

`0041` is the LAST of a PENDING CHAIN, not a standalone step. `DB_BASELINE.md`
records `0039` and `0040` as also PENDING (written, not applied). Migrations apply
in **strict numerical order**, and 0041 must **never** be applied independently or
ahead of an unapplied earlier migration — doing so is exactly the split-brain state
AGENTS.md warns against (a later object advances while earlier ones lag).

> An earlier draft of this runbook wrongly called 0041 "independent, may be applied
> on its own" because its *function body* references only the already-applied
> `property_media` (0031). That is true of the SQL but irrelevant to the PROCESS:
> the ledger must advance in order, so 0041 is gated on the whole pending chain.

Follow this in the target NON-PRODUCTION environment; do not apply anything in
production until it has passed there:

1. **Confirm the actual applied migration version** in the target environment — do
   not assume; check what has really been applied, against `DB_BASELINE.md`.
2. **Review every pending migration** between that version and `0041` (currently
   `0039`, `0040`, `0041`) — each migration's header and its `DB_BASELINE.md` entry.
3. **Apply approved migrations strictly in numerical order** (`0039` → `0040` →
   `0041`). Never skip one to reach 0041.
4. **Run each migration's verification procedure before continuing** to the next
   (`0039`/`0040`: their column-count + object/grant checks per `DB_BASELINE.md`;
   `0041`: the procedure in the next section).
5. **If `0039` or `0040` is not approved, or fails verification, STOP.** Treat
   `0041` and all server code that depends on `accepted_photo_counts` as BLOCKED —
   do not apply `0041` over an incomplete or red chain.
6. **Apply `0041` only after the preceding chain is green** (0039 and 0040 applied
   and verified).
7. **Then run `0041`'s own verification** (next section): `verify-0041-photo-counts.sql`,
   grants/security checks, a representative `EXPLAIN ANALYZE`, schema-type
   regeneration, and the complete backend gate.
8. **Deploy server code only after the whole migration chain succeeds.** Until
   `0041` exists the RPC errors and every Hub read is `READ_FAILED` (fail-closed,
   never a fabricated `0`), so a code-before-migration deploy takes the Hub read
   down — migration chain first, code second.

## 0041 verification (ordering step 7 — run in a NON-PRODUCTION environment)

Run these ONLY after the migration chain is green through 0041 (ordering §, steps
1–6), against a non-prod project that has `0027`–`0040` **and** `0041` applied.
Promote to production only if every step passes.

1. **Behavioural assertion.** Run `scripts/verify-0041-photo-counts.sql`. Expect it
   to end with `SENTINEL|PASS: …` (it seeds a real HMO fixture, asserts the SHARED
   household total, the PRIVATE subject-scoping — two subjects in one reassigned
   room, each seeing only their own — and the PENDING exclusion, then rolls back).
   A `FAIL …` or `SKIPPED` line means do not promote.

2. **Permission / grant checks.**
   - `select proname, prosecdef from pg_proc where proname='accepted_photo_counts';`
     → `prosecdef = f` (SECURITY INVOKER, not DEFINER).
   - `select proacl from pg_proc where proname='accepted_photo_counts';`
     → EXECUTE for `service_role` only; **no** `anon` / `authenticated` / `public`.

3. **Representative query-plan test.** With a representative volume of `property_media`
   for one inspection (rooms × household × captures — seed it, since capture is OFF
   in every environment today and the table is otherwise empty), run
   `EXPLAIN ANALYZE` on the function body's query and confirm it uses
   `property_media_inspection_idx (inspection_id, status)` for the access path and
   does not regress to a full scan or a costly sort. Only add a covering index (in a
   new migration) if this plan on real-shaped data shows a need — the committed
   analysis (no live plan was available at authoring time, empty table) concluded no
   new index is warranted.

4. **PostgREST resolution.** After `create function`, PostgREST reloads its schema
   cache before `db.rpc("accepted_photo_counts")` resolves. Confirm the RPC works
   through PostgREST (not only via raw SQL) — until the cache reloads, every Hub read
   is `READ_FAILED` (fail-closed, but verify the window has passed before deploying).

5. **Schema-type regeneration.** Regenerate `src/lib/supabase/types.ts`
   (Supabase MCP `generate_typescript_types`); the hand-written 0041 shim becomes a
   zero-diff. (Regen also picks up 0039/0040's tables — expect those too.)

6. **Complete backend gate.** `npx tsc --noEmit` · `npm run test:unit` ·
   `npm run check:openapi` · `npm run lint` — all green before promotion.

## Production deployment

Only after the non-prod chain is fully green: apply the pending chain to production
in the SAME strict order (`0039` → `0040` → `0041`, verifying each), confirm 0041's
grant + PostgREST checks (verification §, steps 2 and 4) there, THEN deploy the
server code. Register the applied state in `docs/DB_BASELINE.md` (move each entry
from PENDING to applied, with column/grant verification, per the file's convention).

## Rollback

The change is additive and fail-closed: if the function misbehaves post-apply,
`drop function public.accepted_photo_counts(uuid, uuid);` returns the Hub reads to
`READ_FAILED` (not a wrong count). The safer rollback is to revert the *code* deploy
(the readers stop calling the RPC), which restores the Hub without touching the DB.
Never leave code that calls the RPC deployed against a database where the function
was dropped.
