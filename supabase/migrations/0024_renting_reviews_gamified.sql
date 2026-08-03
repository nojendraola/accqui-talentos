-- 0024 — Renting reviews: gamified survey (flags, lightning round, photos)
--
-- STATUS: pending apply. Run via the Supabase SQL editor (or supabase db push)
-- BEFORE deploying the gamified-survey build — submitRentingReview() and
-- recordReviewPhoto() write these columns/tables. Per docs/DB_BASELINE.md
-- doctrine: after applying, register this migration in the ledger.
--
-- Adds to the 0022 model:
--  - review_submissions: stay_length / rent_again / deposit_returned /
--    rent_amount (the "lightning round" structured questions that power the
--    deposit-return, would-rent-again, and rent-level insights).
--  - reviews: flags text[] — the tappable red/green flag chips per dimension
--    (landlord/agent/property/area), validated in the app.
--  - review_photos: one row per uploaded photo, written the moment bytes land
--    (submission_id null), then stamped with submission_id at final submit.
--    A row-per-object model (not an array column) so abandoned uploads are
--    queryable orphans, not invisible ones, and so a moderation flag has a
--    home before these are ever shown publicly.
--  - a private review-photos storage bucket.
--
-- Note: review_submissions.still_living (from 0022) is retained but is NO
-- LONGER collected by the flow — it is replaced by stay_length. Existing rows
-- keep their value; the column is safe to drop in a later migration.

alter table public.review_submissions
  add column if not exists stay_length text,
  add column if not exists rent_again text,
  add column if not exists deposit_returned text,
  add column if not exists rent_amount text;

alter table public.reviews
  add column if not exists flags text[];

create table if not exists public.review_photos (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid references public.review_submissions(id) on delete cascade,
  draft_id text,
  storage_path text not null,
  mime text,
  bytes int,
  ip_hash text,
  created_at timestamptz not null default now()
);

create index if not exists review_photos_submission_idx on public.review_photos (submission_id);
create index if not exists review_photos_draft_idx on public.review_photos (draft_id);

alter table public.review_photos enable row level security;
-- No anon policies: review_photos rows are written and read via the service
-- role only (recordReviewPhoto + the admin, both supabaseAdmin()).

-- Optional-photo storage. Private bucket; MIME + size enforced at the storage
-- layer (so validation holds even though the anon browser client does the
-- upload). Reads happen through the service role (signed URLs in the admin).
-- Anon may INSERT only under the pending/ prefix — the public form uploads
-- there before a submission id exists; the review_photos row is what makes a
-- photo real, and final submit stamps submission_id onto it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'review-photos', 'review-photos', false, 15728640,
  array['image/jpeg','image/png','image/webp','image/heic','image/heif']
)
on conflict (id) do nothing;

drop policy if exists "anon upload pending review photos" on storage.objects;
create policy "anon upload pending review photos" on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'review-photos'
    and (storage.foldername(name))[1] = 'pending'
  );
