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
