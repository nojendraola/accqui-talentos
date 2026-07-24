-- 0022 — Renting reviews: waitlist "share your renting story" flow
--
-- STATUS: pending apply. Run via the Supabase SQL editor (or supabase db
-- push) BEFORE deploying the renting-review build — submitRentingReview()
-- writes fail until these tables exist. Per docs/DB_BASELINE.md doctrine:
-- after applying, register this migration in the ledger so the repo and prod
-- histories stay aligned.
--
-- Design notes:
--  - review_submissions is the top-level record for one submission (the
--    person, their contact + consent, the property they reviewed, the
--    overall headline). reviews holds the per-entity write-ups
--    (landlord / agent / property / area) fanned out from one submission.
--  - Enum-free: kind / reviewing_who are plain text (validated in the app),
--    matching the house style of source/status columns elsewhere.
--  - Anon INSERT is allowed on both (the public form is the surface) but there
--    is NO anon select — admin reads go through the service role. The server
--    action writes with the service role anyway; the anon policy is
--    defense-in-depth + consistency with the waitlist table.

create table if not exists public.review_submissions (
  id uuid primary key default gen_random_uuid(),
  reviewing_who text,
  frustration text,
  property_address text,
  property_postcode text,
  property_area text,
  still_living boolean,
  is_student boolean,
  university text,
  contact_name text,
  contact_email text,
  overall_title text,
  overall_rating int,
  consent_giveaway boolean,
  consent_public boolean,
  source text default 'waitlist-review',
  referrer text,
  user_agent text,
  created_at timestamptz not null default now()
);

create table if not exists public.reviews (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid references public.review_submissions(id) on delete cascade,
  kind text,
  subject_name text,
  rating int,
  body text,
  postcode text,
  area text,
  created_at timestamptz not null default now()
);

create index if not exists reviews_kind_idx on public.reviews (kind);
create index if not exists reviews_postcode_idx on public.reviews (postcode);

alter table public.review_submissions enable row level security;
alter table public.reviews enable row level security;

-- Public can submit (the whole point). Mirror the waitlist table's anon-insert
-- policy: a lightweight email shape check on the contact address.
drop policy if exists "anon can insert review submissions" on public.review_submissions;
create policy "anon can insert review submissions" on public.review_submissions
  for insert to anon, authenticated
  with check (
    char_length(contact_email) >= 3 and char_length(contact_email) <= 254
    and contact_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'
  );

-- reviews has no email; gate on a valid kind so anon INSERT is never a blanket
-- (true) write path.
drop policy if exists "anon can insert reviews" on public.reviews;
create policy "anon can insert reviews" on public.reviews
  for insert to anon, authenticated
  with check (kind in ('landlord', 'agent', 'property', 'area'));

-- No select/update/delete policies: admin reads + corrections go through the
-- service role deliberately.
