-- 0026 — Renting reviews: draft_id on review_submissions (reaper reconciliation)
--
-- STATUS: pending apply. Run after 0025 and BEFORE deploying the code that
-- writes it (submitRentingReview inserts draft_id; the reaper reads it).
--
-- Why: review_photos rows are minted with a draft_id and stamped with
-- submission_id at submit. If that stamp is ever lost (a transient failure),
-- the photos of a COMMITTED review look identical to genuine orphans, and the
-- reaper would delete them. Storing the same draft_id on the submission gives
-- the reaper a reconciliation key: an orphan photo whose draft_id matches a
-- committed submission is re-attached to it instead of being deleted.

alter table public.review_submissions
  add column if not exists draft_id text;

create index if not exists review_submissions_draft_idx
  on public.review_submissions (draft_id);
