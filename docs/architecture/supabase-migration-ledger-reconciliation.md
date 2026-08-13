# Supabase migration ledger: current state and reconciliation options

Bookkeeping and tooling hygiene. **This does not block feature work** — the live
schema is correct and verified. What is wrong is only the *record* of how it got
there.

Last verified: **2026-08-12**.

## Current state

`supabase_migrations.schema_migrations` holds **five** rows:

| version | name | how it got there |
| --- | --- | --- |
| `20260605151753` | `create_waitlist_and_applications` | prod-only, SQL never in this repo |
| `20260605154031` | `talentos_full_schema` | prod-only, SQL never in this repo |
| `20260605154845` | `phase_1b_roles_gdpr_storage_superadmin` | prod-only, SQL never in this repo |
| `20260606192801` | `anon_upload_policy_and_superadmin_allowlist` | prod-only, SQL never in this repo |
| `20260812005945` | `0028_0027_reconciliation` | applied via Supabase MCP `apply_migration` |

Repository files `0000`–`0027` are **applied to the database but absent from the
ledger**. They were pasted into the SQL editor, which does not register anything.

So the ledger currently records neither "everything that ran" nor "nothing" — it
records an arbitrary subset, which is the worst of the three states because it
looks authoritative.

## Why it exists

`docs/DB_BASELINE.md` tells the original story: production was built through two
channels that never saw each other. Nothing has changed that; 0027 was applied by
hand and inherited the same gap, and 0028 is the first repo migration ever to
register itself, because it was applied through a channel that writes the ledger.

## Why this matters (and why it does not)

**It does not matter for correctness.** The schema is the schema. Every property
table, constraint, index, function and policy was verified directly against
`pg_catalog` after 0028, and runtime RLS was exercised as a real `authenticated`
role. None of that depends on the ledger.

**It matters for tooling.** Anyone who runs `supabase db push` against this
project will be told that 0000–0027 are pending and will try to re-run them. For
idempotent files that is mostly a no-op; for anything that is not, it is a
production incident. That is the actual risk, and it is a risk of *using CLI push*
rather than a risk of the current state.

## The narrow options

**A. Leave it. Document it. (Recommended for now.)**
Cost: `supabase db push` stays unusable, which is already true and already the
documented workflow. Benefit: zero risk, zero work, and the record stays honest —
the ledger says "these five ran through a registering channel", which is true.

**B. Register 0027 only.**
One row, matching what 0028 already did. Makes the two property migrations
consistent with each other. Still leaves 0000–0026 unregistered, so CLI push
remains unusable — this buys tidiness, not capability.

**C. Backfill 0000–0026.**
The only option that makes `supabase db push` viable. It also requires renaming
every file to timestamp-versioned names the CLI accepts, and it asserts something
false-ish: that those migrations were formally applied through a registering
channel when they were not. If any file has drifted from what actually ran — which
0027 just proved is a real failure mode — the ledger would then *hide* that drift
instead of exposing it. **Do not do this as a side effect of feature work.**

## The honesty constraint

Whatever is chosen, the ledger must not be used to imply verification that did not
happen. A registered row means "this file was applied through a channel that
recorded it" — nothing more. It is not evidence the file matches the live schema.
0027 is the proof: it was applied, the schema existed, every object was present,
and it was still wrong, because the *content* had drifted between two runs of the
same file. Only direct introspection catches that.

## Recommendation

Take **A** for now and revisit as a standalone task if and when CLI-based
migration becomes desirable. Registering 0027 (option B) is harmless if tidiness
is preferred, but it should be an explicit decision rather than a quiet insert,
and it changes nothing operationally.

Do not attempt a migration-system overhaul as part of product work.
