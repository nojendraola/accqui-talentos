-- 0025 — Renting reviews: abuse hardening
--
-- STATUS: pending apply. Run after 0024. Addresses the audit (and re-audit) of
-- the gamified survey build:
--
--  1. review_submissions.ip_hash — a keyed (HMAC) non-reversible per-request IP
--     fingerprint kept for forensics/analytics.
--
--  2. Drop the anon direct-upload STORAGE policy. Photos now upload via a
--     server-minted SIGNED UPLOAD URL (createReviewPhotoUpload), authorized by
--     the token, not RLS — so no anon storage INSERT policy is needed.
--
--  3. Drop the anon TABLE INSERT policies from 0022. All legitimate writes go
--     through the service-role server action (submitRentingReview), which is
--     where the throttle / rating clamp / validation live. Leaving anon INSERT
--     open let anyone with the public key write straight to PostgREST and
--     bypass every server-side guard (row flood, rating poisoning, fake reviews
--     attached to a real submission). Service role bypasses RLS, so real
--     submissions are unaffected.
--
--  4. rate_limits + rate_limit_hit() — an ATOMIC fixed-window counter for the
--     anonymous surfaces. The earlier throttles counted live table rows, which
--     is (a) TOCTOU-racy under a concurrent burst and (b) defeatable for photos
--     by mint -> delete -> re-mint (deleting the counted row). A single-statement
--     upsert increment can't be raced or reset by row deletion.

alter table public.review_submissions
  add column if not exists ip_hash text;

-- storage: signed URLs replace anon direct upload
drop policy if exists "anon upload pending review photos" on storage.objects;

-- tables: the service-role server action is the only write path
drop policy if exists "anon can insert review submissions" on public.review_submissions;
drop policy if exists "anon can insert reviews" on public.reviews;

-- atomic fixed-window rate limiter
create table if not exists public.rate_limits (
  bucket text primary key,
  count int not null default 0,
  window_start timestamptz not null default now()
);
alter table public.rate_limits enable row level security;
-- No policies: written only via rate_limit_hit() (SECURITY DEFINER) / service role.

create or replace function public.rate_limit_hit(
  p_bucket text,
  p_window_seconds int,
  p_max int
)
returns boolean
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_count int;
begin
  insert into public.rate_limits (bucket, count, window_start)
    values (p_bucket, 1, now())
  on conflict (bucket) do update set
    count = case
      when rate_limits.window_start
             < now() - make_interval(secs => p_window_seconds)
      then 1
      else rate_limits.count + 1
    end,
    window_start = case
      when rate_limits.window_start
             < now() - make_interval(secs => p_window_seconds)
      then now()
      else rate_limits.window_start
    end
  returning count into v_count;
  return v_count <= p_max;
end;
$$;

-- Only the service-role server actions call this — never anon/authenticated.
revoke execute on function public.rate_limit_hit(text, int, int) from public, anon, authenticated;
grant execute on function public.rate_limit_hit(text, int, int) to service_role;
