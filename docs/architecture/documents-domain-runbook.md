# Deployment runbook — Tenancy Documents domain (migration 0042)

Migration `0042_property_documents.sql` is written and **PENDING** (not applied). This
runbook is how it reaches production safely. It also records every unresolved blocker, so
"Documents" is never switched on before the ground under it is real. Nothing here authorises
an apply, a deploy, or a flag flip — those are explicit human decisions.

The feature ships behind **`documentsEnabled=false`** and stays there until every item in
"Production blockers" below is green.

---

## Migration ordering — STRICT NUMERICAL ORDER, WHOLE PENDING CHAIN

Five migrations are PENDING: **0039 → 0040 → 0041 → 0042 → 0043 → 0044**. They apply in strict numerical
order, each verified before the next. **They must NOT be applied independently** — even though
0042's objects reference only already-applied tables (0027 occupancy predicates, 0031
property_media patterns), the ledger advances as one chain. 0043 (race-safe authorise/finalise/
promote functions) depends on 0042's `property_documents`. If any earlier migration is unapproved
or fails verification, the rest are blocked.

1. Apply `0039`, verify (column counts), regenerate `types.ts` (its shim becomes a zero-diff).
2. Apply `0040`, verify, regenerate.
3. Apply `0041`, verify (`scripts/verify-0041-photo-counts.sql` + grants), regenerate.
4. Apply `0042`, verify (below), regenerate `types.ts` — the Documents contract shim becomes a
   zero-diff.
5. Only after 0042 is applied and verified may Documents server code be deployed. **Migration
   first, then code** — the contracts call `property_documents` and `viewer_visible_document_count`
   through a hand-written shim (0042 is unseen by type-gen until it lands); deploying code first
   means the RPC errors, which the reader turns into READ_FAILED — degraded, not dangerous, but
   avoidable by ordering.

Do not apply as a side effect of any feature work.

---

## 0042 verification (ordering step 4 — run in a NON-PRODUCTION environment)

Existence checks pass on a migration whose logic is wrong. The verification here tests
**behaviour**.

- **`scripts/verify-0042-documents.sql`** — one rolled-back transaction that IMPERSONATES real
  users (`set local role authenticated` + `request.jwt.claims`) and asserts:
  - **RLS admit/deny matrix** — current occupant, overlapping *former* occupant (admit), and
    non-overlapping *future/earlier* occupant (deny) on the same SHARED doc; a housemate denied
    someone else's PRIVATE doc; non-READY and superseded rows invisible to all.
  - **Grants** — `viewer_visible_document_count` EXECUTE is **false** for `authenticated`, true
    for `service_role`; `can_view_shared_document` EXECUTE true for `authenticated`.
  - **Write-denial** — `authenticated` INSERT/UPDATE/DELETE all refused (no policy exists).
  - **Count aggregate** — actually **called** and compared to a hand-counted expectation
    (ua→2, ub→2), plus the non-occupant → absent-row (honest 0-via-absence).
  - **Immutability** — frozen columns rejected on a READY row; illegal status jump refused;
    erasure (PURGE_REQUESTED→PURGED) still reachable.
- Then the standard structural checks from the migration footer (column count, one SELECT policy,
  `relrowsecurity=t`, both buckets `public=f`, **zero** `storage.objects` policies naming either
  bucket).

A run that ends `SENTINEL|...` with no `FAIL` substring passes; the transaction leaves no trace.

---

## Environment variables (`.env.example` is gitignored — this is the tracked list)

| Variable | Default | Effect |
|---|---|---|
| `PROPERTY_MOVE_IN_DOCUMENTS_ENABLED` | `false` | The feature flag. Only the literal `true` enables it; every renter endpoint re-checks it and fails closed. |
| `PROPERTY_DOCUMENTS_MAX_BYTES` | `26214400` (25MB) | Per-file limit. Clamped to the 25MB schema/bucket ceiling — a larger value needs a migration. |
| `PROPERTY_DOCUMENTS_MAX_ACTIVE` | `100` | Max active documents per property (server-enforced under the advisory lock). |
| `PROPERTY_DOCUMENTS_MAX_TOTAL_BYTES` | `1073741824` (1GB) | Max total bytes per property (checked at authorise on declared size, re-checked at finalise on actual). |
| `PROPERTY_DOCUMENTS_SCANNER_URL` | unset | **Unset = scanner UNAVAILABLE**; finalisation fails closed (never promotes). |
| `PROPERTY_DOCUMENTS_SCAN_CALLBACK_AUDIENCE` | unset | Expected OIDC audience. **Unset = callback dark (401).** |
| `PROPERTY_DOCUMENTS_SCANNER_PRINCIPAL_EMAIL` | unset | Expected scanner service-account. **REQUIRED with the audience** — the callback is dark unless BOTH are set. |
| `PROPERTY_DOCUMENTS_STALE_HOURS` | `6` | Reaper staleness. Hardened: a blank/0/negative value falls back to 6. |
| `PROPERTY_DOCUMENTS_UPLOAD_TTL_MINUTES` / `…_FINALISATION_GRACE_MINUTES` / `…_READ_URL_TTL_SECONDS` | `5` / `10` / `300` | Upload window, finalisation grace, download-URL TTL. |
| `CRON_SECRET` | unset | Shared secret gating the `/api/internal/reap-documents` route + its Netlify trigger. Unset = the cleanup is dark. |

## Which harness proves which requirement (do NOT overclaim)

Vitest **cannot reach the database or RLS** in this repo (AGENTS.md). The Slice D1 test
requirements split across three harnesses, and the report must say which is which:

| Requirement | Harness |
|---|---|
| Temporal overlap; former/future occupant disclosure; private-vs-shared selection | **Pure TS** — the `periodsOverlap` twin + a pure disclosure function (mirrors `discloseAcceptedPhotoCounts`) |
| Pending/rejected/superseded excluded from counts; aggregate-failure → READ_FAILED; one-query (rpc) | **Mocked-`rpc` Vitest** (the `rpcCalls` one-query pattern) |
| RLS admit/deny; grants; write-denial; immutability; the real aggregate output; concurrency | **SQL + disposable DB** — `scripts/db-verify/run.sh` stands up a throwaway Postgres, applies 0042→0044, and runs `verify-0042/0043/0044` + quota/idempotency/supersession concurrency + EXPLAIN. RAN AND PASSED locally; production apply still outstanding. |

An unqualified "RLS is tested" claim is false: Vitest proves the TS twin agrees with the SQL
predicate's *intent*; only the SQL script proves the DB *enforces* it.

---

## Production blockers (Documents stays flag-off until ALL are green)

1. **CONFIRM the PRIVATE-subject interpretation.** 0042's `documents_private_subject_is_uploader`
   CHECK encodes the narrow reading of decision 7 ("uploader/assigned occupancy") as
   *private-to-uploader*. This is the safe fail-closed default and trivially widened later
   (`drop constraint`), but it is a schema encoding of a locked product decision — get an explicit
   yes before apply.
2. **Cloud Run keyless identity — UNRESOLVED.** The malware scanner runs on Cloud Run and must use
   keyless OIDC / Workload Identity (the org enforces `disableServiceAccountKeyCreation`; no SA key
   files, ever). The Netlify→Cloud Run production identity is not yet established. Until it is, no
   scan can run, so no document can reach READY.
3. **Scanner deployment + operation.** No AV/malware scanning exists anywhere in the codebase today.
   The scanner (declare formats PDF/JPEG/PNG only), the finalisation→scan enqueue (idempotent), and
   the scan-callback promote-to-clean must all be built and proven. **Fail closed**: scanner failure,
   timeout, or suspicious content must never promote or transition READY. The callback stays dark
   (401) until BOTH `PROPERTY_DOCUMENTS_SCAN_CALLBACK_AUDIENCE` and
   `PROPERTY_DOCUMENTS_SCANNER_PRINCIPAL_EMAIL` are configured (audience alone is not enough).
4. **Purge executor.** Build a real, idempotent PURGE_REQUESTED→PURGED executor (storage-first, the
   reaper pattern). Keep **policy-driven** purge DISABLED until retention is approved (blocker 5).
5. **Legal/privacy retention — UNDECIDED.** Do not invent a retention period; do not enable automatic
   hard deletion. **Note a schema consequence:** the guard freezes document metadata at READY, so the
   purge executor can only flip status and stamp `purged_at` — PURGED is a **tombstone**, it does NOT
   erase `title`/`sha256`/`object_path`/etc. If legal later requires metadata *erasure*, that is a
   **migration**, not a config change. Decide the retention model before relying on purge for
   compliance.
6. **Quarantine sweep (contract, #37).** Two leaks have no reconciliation column: (a) a lost
   idempotency race leaves an orphaned quarantine object with no row; (b) the happy path copies
   quarantine→clean and, if the quarantine delete fails, leftover bytes remain. A blind storage-first
   sweep (list quarantine, check each object's row status/age) closes both without a schema change.
7. **Quota enforcement + TOCTOU (contract, #37).** Per-file size is capped in schema (25MB). The
   other two decision-14 limits — **100 active docs** and **1GB total** per property — are
   per-property aggregates enforced in the server at authorise time. Two concurrent authorisations
   can race past either; the authorise path must take a per-property advisory lock (or re-check
   post-insert).
8. **Access-window derivation is a server trust boundary.** The DB stores whatever window the server
   pins and freezes it at READY, but it cannot itself verify that the pinned window is the
   authoritative household/tenancy period (which may be broader than the uploader's own occupancy).
   The derivation rule must be settled and covered by server tests.

8a. **✅ RESOLVED by 0044 — Open-ended SHARED window no longer inherits.** When
   the tenancy/occupancy has NO end date (an ongoing/rolling tenancy, or a still-resident uploader),
   the derived `access_window_end` is null — an OPEN window `[start, +∞)`. Because the column is
   IMMUTABLE (frozen at READY), it can never close, so a LATER, disjoint occupant's period overlaps
   it and they inherit a former household's SHARED documents — contradicting CTO decision 6 and
   AGENTS.md "Temporal access". `tenancy_id` must NEVER be an access input (AGENTS.md), so it cannot
   distinguish a same-tenancy joiner (should see) from a later-tenancy occupant (must not). The
   resolutions all need a decision: (a) forbid an open SHARED window and require the read predicate
   to also test co-residency with the uploader's occupancy; (b) bound the window to a resolved
   household end at authorise; (c) accept the exposure for rolling tenancies as a product choice.
   0044 pins every SHARED document to an immutable `visibility_tenancy_id` and requires the
   viewer's occupancy to be in that SAME tenancy AND overlap the window. A later occupant of a
   DIFFERENT tenancy is denied even with an open window (proven: `verify-0044` F3, and the
   disposable-DB run). `tenancy_id`-as-access is a DELIBERATE, CTO-locked exception for the
   Documents domain (it overrides the general AGENTS.md rule only here). This is no longer a
   flag-on blocker.
9. **Figma state variants — NOT DESIGNED.** The Documents screen (Core-19, `194:3584`) has no
   empty / loading / uploading / failed / detail / viewer state variants, and "Add a document"
   (`194:3588`) has no destination. The iOS Documents screen is **blocked** on these being designed;
   do not invent them in code.

---

## Production deployment (only when blockers clear + human approval)

1. Chain applied and verified in non-prod (above).
2. Scanner live on Cloud Run with keyless identity; finalisation→scan→promote proven end to end;
   purge executor proven; quarantine sweep running.
3. Apply the chain in production, verify, regenerate `types.ts`.
4. Deploy Documents server code (still `documentsEnabled=false`).
5. Flip `documentsEnabled=true` only after a non-prod green run of the full lifecycle. Separate,
   explicit, human decision.

## Rollback

0042 is additive (new table, buckets, functions, one policy). If code is not yet deployed, the
safe rollback is to leave the objects in place and keep `documentsEnabled=false`; the table is
inert with no writer. A destructive rollback (drop table/functions/buckets) is only for a non-prod
environment and must never `drop policy` against `storage.objects`.
