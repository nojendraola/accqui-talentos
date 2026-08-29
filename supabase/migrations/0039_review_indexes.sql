-- 0039 — Renting reviews: missing indexes on hot / cascade columns
--
-- STATUS: pending apply. Safe to run at any time (index-only, no data change,
-- no code dependency). Apply manually per the migration convention.
--
-- Why (from the website audit, findings D1/D2):
--
-- 1. reviews.submission_id is an `ON DELETE CASCADE` FK (0022) with NO index.
--    Every delete of a review_submissions row (abuse cleanup per 0025, or a
--    GDPR erasure) forces a sequential scan of `reviews` to find the children
--    to cascade. This degrades linearly as `reviews` grows. An index makes the
--    cascade lookup a range scan.
--
-- 2. review_submissions and reviews are both read with
--    `ORDER BY created_at DESC LIMIT N` on hot paths — the admin reviews
--    dashboard and the PUBLIC /api/review-stats endpoint (which sorts the whole
--    table on each cache-miss). Neither table has a created_at index, so each
--    read is a full sort.
--
-- Wrapped in a transaction. `if not exists` keeps it idempotent. These are
-- small B-tree indexes on existing columns; no CONCURRENTLY needed at current
-- table sizes (and CONCURRENTLY cannot run inside a transaction).

begin;

-- D1: index the cascade FK so deleting a submission doesn't seq-scan reviews.
create index if not exists reviews_submission_idx
  on public.reviews (submission_id);

-- D2: index the ORDER BY created_at DESC hot paths on both tables.
create index if not exists reviews_created_idx
  on public.reviews (created_at desc);

create index if not exists review_submissions_created_idx
  on public.review_submissions (created_at desc);

commit;
