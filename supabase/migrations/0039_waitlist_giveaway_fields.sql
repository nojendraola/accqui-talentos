-- 0039 — Waitlist giveaway entry fields.
-- STATUS: APPLIED to production and verified live (2026-09-06 23:07 UTC) via
-- Supabase MCP apply_migration; ledger 20260906230740 (waitlist_giveaway_fields).
-- The wrapper below is kept for local/CLI replay; apply_migration ran the body
-- without it so the tool owned the transaction and the ledger registered.
--
-- ── WHAT THIS ADDS ────────────────────────────────────────────────────────────
-- Five nullable columns on public.waitlist plus five CHECKs. Additive only: nothing
-- is dropped, renamed or retyped, and every existing email-only row is untouched —
-- its new columns stay NULL, which the coherence CHECK reads as "no handle given",
-- never as "pending".
--
-- ── WHY NULL RATHER THAN DEFAULT 'pending' ────────────────────────────────────
-- A verification status only means something once a handle exists. Defaulting to
-- 'pending' would stamp every historical marketing signup as an unverified
-- giveaway entrant.
--
-- ── WHAT IT DOES NOT DO ───────────────────────────────────────────────────────
-- There is no Instagram integration, so nothing here and nothing in the app can
-- set 'verified'. That value is reserved for a manual admin check (or a future,
-- approved integration). The anon INSERT policy is unchanged: the giveaway form
-- writes through the service-role server action like every other waitlist write.
--
-- Verify after applying:
--   select count(*) from information_schema.columns
--   where table_schema = 'public' and table_name = 'waitlist';   -- expect 12
--   select conname from pg_constraint where conrelid = 'public.waitlist'::regclass
--   and conname like 'waitlist_%';                                -- expect the 5 below

begin;

alter table public.waitlist
  add column if not exists full_name text,
  add column if not exists address text,
  add column if not exists postcode text,
  add column if not exists instagram_handle text,
  add column if not exists instagram_verification_status text;

alter table public.waitlist drop constraint if exists waitlist_full_name_length;
alter table public.waitlist add constraint waitlist_full_name_length
  check (full_name is null or char_length(full_name) between 1 and 120);

alter table public.waitlist drop constraint if exists waitlist_address_length;
alter table public.waitlist add constraint waitlist_address_length
  check (address is null or char_length(address) between 1 and 400);

-- UK postcode, normalised to upper case with the single standard space
-- (outward + inward). Address is the line the person selected for it.
alter table public.waitlist drop constraint if exists waitlist_postcode_format;
alter table public.waitlist add constraint waitlist_postcode_format
  check (postcode is null or postcode ~ '^[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2}$');

-- Stored lowercase and WITHOUT the leading "@": Instagram usernames are
-- case-insensitive and limited to letters, digits, dots and underscores (max 30).
alter table public.waitlist drop constraint if exists waitlist_instagram_handle_format;
alter table public.waitlist add constraint waitlist_instagram_handle_format
  check (instagram_handle is null or instagram_handle ~ '^[a-z0-9._]{1,30}$');

alter table public.waitlist drop constraint if exists waitlist_instagram_status_coherent;
alter table public.waitlist add constraint waitlist_instagram_status_coherent
  check (
    (instagram_handle is null and instagram_verification_status is null)
    or (
      instagram_handle is not null
      and instagram_verification_status in ('pending', 'verified', 'rejected')
    )
  );

comment on column public.waitlist.instagram_handle is
  'Giveaway entry: Instagram username, lowercase, no leading @. Used only to verify the follow requirement.';
comment on column public.waitlist.instagram_verification_status is
  'pending until a person (or an approved integration) checks the follow. Never set to verified by the submission itself.';

commit;
