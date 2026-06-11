-- 0012 — Move-In Record v1: the first real tenant product.
--
-- STATUS: pending apply. Run via the Supabase SQL editor BEFORE deploying
-- the Sprint 4 build, then register in the migrations ledger (see
-- docs/DB_BASELINE.md).
--
-- Privacy posture — DELIBERATELY DIFFERENT from every other table:
-- move_in_* tables have OWNER-ONLY policies and NO admin SELECT, and the
-- move-in-photos bucket has NO admin read policy. These are photographs of
-- people's homes. Support access happens via the service role only when the
-- tenant asks, and every such access must write an audit_logs row.

-- ── Beta invitations (pattern: admin_invites — proven) ────────────────────
create table if not exists public.beta_invites (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email = lower(email)),
  waitlist_id uuid references public.waitlist(id) on delete set null,
  token_hash text not null unique,
  invited_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  accepted_at timestamptz,
  accepted_by uuid references auth.users(id) on delete set null,
  revoked_at timestamptz
);

-- One live (pending) invite per email.
create unique index if not exists beta_invites_one_pending
  on public.beta_invites (email)
  where accepted_at is null and revoked_at is null;

alter table public.beta_invites enable row level security;

drop policy if exists "admins manage beta invites" on public.beta_invites;
create policy "admins manage beta invites" on public.beta_invites
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());
-- Accept flow runs via the service role (token hash lookup) — no anon policy.

-- ── The record ─────────────────────────────────────────────────────────────
create table if not exists public.move_in_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  address_line text not null check (char_length(address_line) between 1 and 200),
  city text check (city is null or char_length(city) <= 120),
  postcode text check (postcode is null or char_length(postcode) <= 12),
  move_in_date date,
  notes text check (notes is null or char_length(notes) <= 8000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_exported_at timestamptz
);

create index if not exists move_in_records_user on public.move_in_records (user_id);

drop trigger if exists move_in_records_set_updated_at on public.move_in_records;
create trigger move_in_records_set_updated_at
  before update on public.move_in_records
  for each row execute function public.set_updated_at();

create table if not exists public.move_in_rooms (
  id uuid primary key default gen_random_uuid(),
  record_id uuid not null references public.move_in_records(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  notes text check (notes is null or char_length(notes) <= 4000),
  position integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists move_in_rooms_record on public.move_in_rooms (record_id);

create table if not exists public.move_in_photos (
  id uuid primary key default gen_random_uuid(),
  record_id uuid not null references public.move_in_records(id) on delete cascade,
  room_id uuid not null references public.move_in_rooms(id) on delete cascade,
  storage_path text not null,
  mime text,
  size_bytes bigint,
  -- Device-reported capture time from EXIF — shown to the tenant labelled as
  -- such. created_at (server receipt) is the timestamp Accqui vouches for.
  exif_taken_at timestamptz,
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now()
);

create index if not exists move_in_photos_record on public.move_in_photos (record_id);
create index if not exists move_in_photos_room on public.move_in_photos (room_id);

-- ── Owner-only RLS (no admin access — see header) ─────────────────────────
alter table public.move_in_records enable row level security;
alter table public.move_in_rooms enable row level security;
alter table public.move_in_photos enable row level security;

drop policy if exists "owner full access" on public.move_in_records;
create policy "owner full access" on public.move_in_records
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "owner full access via record" on public.move_in_rooms;
create policy "owner full access via record" on public.move_in_rooms
  for all to authenticated
  using (exists (select 1 from public.move_in_records r
                 where r.id = record_id and r.user_id = auth.uid()))
  with check (exists (select 1 from public.move_in_records r
                      where r.id = record_id and r.user_id = auth.uid()));

drop policy if exists "owner full access via record" on public.move_in_photos;
create policy "owner full access via record" on public.move_in_photos
  for all to authenticated
  using (exists (select 1 from public.move_in_records r
                 where r.id = record_id and r.user_id = auth.uid()))
  with check (exists (select 1 from public.move_in_records r
                      where r.id = record_id and r.user_id = auth.uid()));

-- ── Storage: private bucket, tenant-folder-scoped, NO admin read ──────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'move-in-photos', 'move-in-photos', false, 15728640,
  array['image/jpeg','image/png','image/webp','image/heic','image/heif']
)
on conflict (id) do update set
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "tenant writes own move-in folder" on storage.objects;
create policy "tenant writes own move-in folder" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'move-in-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "tenant reads own move-in folder" on storage.objects;
create policy "tenant reads own move-in folder" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'move-in-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- DELIBERATELY NO owner delete policy on storage: combined with the
-- receipt-pinning trigger below, this is what makes "timestamped the moment
-- it reaches us" a property of the SYSTEM rather than of the happy path.
-- With delete rights an owner could remove an object and re-upload different
-- bytes at the same path, swapping the image under an unchanged receipt
-- time. All deletions (photo orphan cleanup, room deletion, record deletion)
-- run through server actions on the service role instead.
drop policy if exists "tenant deletes own move-in folder" on storage.objects;

-- ── Receipt integrity: created_at is OURS, rows are immutable evidence ────
-- The owner-FOR-ALL policy would otherwise let the owner's own JWT backdate
-- created_at on insert or rewrite it (and storage_path / exif_taken_at)
-- later via PostgREST. Only the photo note is legitimately editable.
create or replace function public.move_in_photos_pin()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := now();  -- receipt time is server truth, never client input
    return new;
  end if;
  -- UPDATE: note is the only mutable column.
  if new.created_at    is distinct from old.created_at
     or new.storage_path  is distinct from old.storage_path
     or new.exif_taken_at is distinct from old.exif_taken_at
     or new.record_id     is distinct from old.record_id
     or new.room_id       is distinct from old.room_id then
    raise exception 'move_in_photos rows are immutable except for note';
  end if;
  return new;
end;
$$;

drop trigger if exists move_in_photos_pin on public.move_in_photos;
create trigger move_in_photos_pin
  before insert or update on public.move_in_photos
  for each row execute function public.move_in_photos_pin();
