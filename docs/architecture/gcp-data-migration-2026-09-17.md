# GCP data migration rehearsal — 17 September 2026

## Outcome

The complete Supabase production data set needed for the platform migration was
exported into an immutable, private GCP migration package and restored twice
into isolated Cloud SQL staging databases. Both rehearsals reconciled exactly.
The first verified rehearsal database remains available for application work;
the duplicate second database was removed after its evidence was retained.

This was a staging rehearsal, not a production authority cutover. Supabase is
still the live website authority. The existing Rewards Cloud SQL database was
not read from, written to, restored into or otherwise changed by this work.

## Sealed source package

Private bucket:
`gs://accqui-platform-migration-snapshots-351995872901/2026-09-17/`

Controls:

- `europe-west2`, uniform bucket-level access, public-access prevention;
- object versioning and seven-day soft delete;
- object access limited to the staging migration identity;
- no runtime service-account access;
- Cloud SQL service-agent access removed after import and report export.

The package contains the public schema, public table data, the minimum Identity
Platform import projection, Storage metadata, per-object copy manifest and
non-PII reconciliation reports. Supabase sessions, refresh tokens, recovery
tokens and confirmation tokens were never included.

## Identity result

| Check | Result |
| --- | ---: |
| Source users | 302 |
| Unique UIDs | 302 |
| Unique normalised emails | 302 |
| Duplicate emails | 0 |
| Valid bcrypt hashes | 296 |
| Google-linked identities preserved in sealed export | 31 |
| Staging tenant imports | 302 |
| Import failures | 0 |

The UIDs were preserved exactly. The isolated tenant
`Accqui-Staging-fwi9x` is disabled after import, so imported accounts cannot
sign in until the authentication acceptance window is deliberately opened.

Google provider links have not been activated in Identity Platform because the
tenant does not yet have an approved Google OAuth provider configuration. The
subjects remain in the sealed export for a later collision-checked import. No
email-only account linking is permitted.

## Storage result

| Source bucket | Objects | Bytes | GCP data-class bucket |
| --- | ---: | ---: | --- |
| `candidate-files` | 243 | 66,158,677 | recruitment |
| `property-evidence` | 9 | 1,587,065 | property |
| `video-submissions` | 9 | 117,486,313 | recruitment |
| **Total** | **261** | **185,232,055** | |

All 261 destination objects matched the source size and the SHA-256 digest
calculated from downloaded bytes. Missing objects: zero. Mismatched objects:
zero. The six empty source buckets are represented in the bucket metadata
manifest.

## Cloud SQL result

Target instance: `accqui-platform-staging`

Retained database: `accqui_platform_rehearsal_20260917`

The bundle replaces relational references to Supabase `auth.users` with the
password-free `app_identity.users` projection. Password hashes remain only in
Identity Platform. Supabase's superuser-only trigger bypass was not used;
instead, 129 foreign keys and 45 application triggers were applied after the
data load and validated normally.

| Reconciliation | Rehearsal 1 | Rehearsal 2 |
| --- | ---: | ---: |
| Public tables matched | 62/62 | 62/62 |
| Public rows matched | 13,692/13,692 | 13,692/13,692 |
| Schema metrics matched | 8/8 | 8/8 |
| Structural fingerprint | `f1d0c239ae3f2354e9c7f846e6ad69a2` | `f1d0c239ae3f2354e9c7f846e6ad69a2` |

The eight schema metrics cover public tables, functions, non-internal triggers,
RLS policies, the identity projection, Storage bucket metadata, validated
foreign keys and identity foreign keys. No foreign key to Supabase
`auth.users` remains in the rehearsal target.

Post-rehearsal backup `1789650902403` completed successfully.

## Source lock-down

- Supabase SSL enforcement remains enabled; the production website health check
  still returns HTTP 200.
- The temporary JIT database mapping was deleted.
- The generated Supabase CLI login role was deleted.
- Project temporary database access was disabled.
- Supabase itself remains live and writable because production has not cut over.

## Remaining cutover gates

1. Configure the approved Google provider in the isolated Identity Platform
   tenant and import the 31 provider subjects with collision checks.
2. Verify a founder-controlled old-password sign-in, Google sign-in, password
   reset, disabled-account and account-link flow.
3. Replace application access behind `IdentityService`, `PlatformRepository`,
   `ObjectStore` and `AuthorisationContext`; browsers must never connect to
   Cloud SQL directly.
4. Run domain-by-domain shadow comparisons and two-user isolation tests.
5. Select a maintenance window, freeze platform writes, migrate the final delta
   and only then switch production authority.

Rewards balances, financial operations, banking and automated rent features
remain outside this migration and stay disabled unless separately approved.
