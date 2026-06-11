-- retention-purge.sql — quarterly GDPR retention run (founder-operated).
--
-- Implements the published RETENTION_POLICY (src/lib/constants/uploads.ts,
-- rendered at /privacy):
--   - Rejected applicants:   12 months  ┐ both enforced via
--   - Waitlisted applicants: 24 months  ┘ applicants.data_retention_until < now()
--   - Research data:         anonymised after 24 months
--   - Audit logs:            deleted after 7 years
--   - Accepted contributors: kept until account deletion (NOT touched here)
--   - Waitlist signups:      kept until city launch / opt-out (NOT touched here)
--
-- data_retention_until is set at submission (12 months, the rejected policy)
-- and extended by the admin pipeline when an applicant is waitlisted. The
-- date column is the source of truth; the status filter below is a belt —
-- it guarantees we never purge someone still active in the pipeline even if
-- their retention date is stale.
--
-- HOW TO RUN (Supabase SQL editor or psql, as service role / postgres):
--   1. Run the whole file as-is. Only the SELECT previews execute — the
--      DELETE/UPDATE blocks are commented out, and the file ends in ROLLBACK,
--      so nothing can change on a preview run.
--   2. Review every preview count and the storage-path listing.
--   3. Uncomment the action blocks (B1, B2, B3) you intend to apply.
--   4. Change the final ROLLBACK to COMMIT. Run again. Re-check the
--      post-action counts printed by the same previews (they should be 0).
--   5. Delete the listed storage objects (step C) — SQL deletes rows, not
--      files. Then revert your local edits so the file is safe again.
--
-- Everything between BEGIN and COMMIT/ROLLBACK is one transaction: if any
-- statement errors, nothing is applied.

begin;

-- ────────────────────────────────────────────────────────────────────────────
-- A. PREVIEWS — read-only, always safe
-- ────────────────────────────────────────────────────────────────────────────

-- A1. Applicants due for purge, by status. Expect only 'rejected' and
--     'waitlisted' rows; the status filter excludes everyone else by design.
select status,
       count(*)                          as applicants_due,
       min(data_retention_until)         as oldest_retention_date,
       max(data_retention_until)         as newest_retention_date
from public.applicants
where status in ('rejected', 'waitlisted')
  and data_retention_until is not null
  and data_retention_until < now()
group by status
order by status;

-- A2. Cascade impact — child rows that will be deleted automatically when
--     the applicants above are deleted (all are ON DELETE CASCADE):
--       candidate_answers, candidate_audio_submissions, candidate_scores,
--       interviews (→ candidate_feedback_reports, interview_scorecards), uploads.
with due as (
  select id from public.applicants
  where status in ('rejected', 'waitlisted')
    and data_retention_until is not null
    and data_retention_until < now()
)
select
  (select count(*) from public.candidate_answers          where applicant_id in (select id from due)) as candidate_answers,
  (select count(*) from public.candidate_audio_submissions where applicant_id in (select id from due)) as audio_submissions,
  (select count(*) from public.candidate_scores           where applicant_id in (select id from due)) as candidate_scores,
  (select count(*) from public.interviews                 where applicant_id in (select id from due)) as interviews,
  (select count(*) from public.candidate_feedback_reports where applicant_id in (select id from due)) as feedback_reports,
  (select count(*) from public.interview_scorecards       where applicant_id in (select id from due)) as interview_scorecards,
  (select count(*) from public.uploads                    where applicant_id in (select id from due)) as upload_rows;

-- A3. Detach impact — rows that survive with applicant_id set to NULL
--     (ON DELETE SET NULL): research_responses, contributors, feature_requests.
--     A non-zero contributors count is a red flag: an accepted contributor
--     should never be in rejected/waitlisted status — investigate before
--     purging.
with due as (
  select id from public.applicants
  where status in ('rejected', 'waitlisted')
    and data_retention_until is not null
    and data_retention_until < now()
)
select
  (select count(*) from public.research_responses where applicant_id in (select id from due)) as research_rows_detached,
  (select count(*) from public.contributors       where applicant_id in (select id from due)) as contributor_rows_detached,
  (select count(*) from public.feature_requests   where applicant_id in (select id from due)) as feature_request_rows_detached;

-- A4. Research responses due for anonymisation: older than 24 months and
--     still linked to an applicant. Anonymisation = severing the applicant
--     link; the free-text answer is kept for research, as published.
select count(*)        as research_rows_to_anonymise,
       min(created_at) as oldest,
       max(created_at) as newest
from public.research_responses
where applicant_id is not null
  and created_at < now() - interval '24 months';

-- A5. Audit logs past the published 7-year limit.
select count(*)        as audit_rows_to_delete,
       min(created_at) as oldest,
       max(created_at) as newest
from public.audit_logs
where created_at < now() - interval '7 years';

-- ────────────────────────────────────────────────────────────────────────────
-- B. ACTIONS — commented out; uncomment only after reviewing section A
-- ────────────────────────────────────────────────────────────────────────────

-- B1. Purge rejected/waitlisted applicants past retention.
--     Cascades handle all child rows (see A2); research/contributor/feature
--     rows are detached, not deleted (see A3).
--
-- delete from public.applicants
-- where status in ('rejected', 'waitlisted')
--   and data_retention_until is not null
--   and data_retention_until < now();

-- B2. Anonymise research responses older than 24 months.
--
-- update public.research_responses
-- set applicant_id = null
-- where applicant_id is not null
--   and created_at < now() - interval '24 months';

-- B2b. Anonymise renting stories older than 24 months (Sprint 3 table —
--      same published policy as research data: strip the only identifying
--      fields, keep the anonymous story for analysis).
--
-- update public.story_submissions
-- set email = null, wants_updates = false
-- where email is not null
--   and created_at < now() - interval '24 months';

-- B3. Delete audit logs older than 7 years.
--
-- delete from public.audit_logs
-- where created_at < now() - interval '7 years';

-- ────────────────────────────────────────────────────────────────────────────
-- C. STORAGE OBJECTS — deleting rows does NOT delete files
-- ────────────────────────────────────────────────────────────────────────────

-- Run BEFORE B1 (the uploads rows vanish with the cascade). Copy this listing
-- and delete the objects via Dashboard → Storage (or the storage API with the
-- service key). Do not delete from storage.objects in SQL — that bypasses the
-- storage service and leaves the actual files behind.

-- C1. Files recorded in uploads for applicants due for purge.
select u.bucket, u.path
from public.uploads u
join public.applicants a on a.id = u.applicant_id
where a.status in ('rejected', 'waitlisted')
  and a.data_retention_until is not null
  and a.data_retention_until < now()
order by u.bucket, u.path;

-- C2. Voice-answer audio files for the same applicants (audio-submissions
--     bucket; storage_path is null when the recording was never persisted).
select s.storage_path
from public.candidate_audio_submissions s
join public.applicants a on a.id = s.applicant_id
where a.status in ('rejected', 'waitlisted')
  and a.data_retention_until is not null
  and a.data_retention_until < now()
  and s.storage_path is not null
order by s.storage_path;

-- ────────────────────────────────────────────────────────────────────────────
-- D. NOT HANDLED HERE (deliberate)
-- ────────────────────────────────────────────────────────────────────────────
-- - auth.users accounts of purged applicants: applicants.user_id is ON DELETE
--   SET NULL from the auth side, and purging the applicant row leaves any
--   portal account intact. If a purged applicant had an account and no other
--   role (check public.profiles), remove the user via Dashboard → Auth.
-- - waitlist table: kept until city launch or opt-out per the privacy page;
--   no time-based purge.
-- - email_otp_codes: short-lived by design; rows expire via expires_at and
--   are overwritten per email (primary key). No action needed.

-- Final safety net: previews always run, actions only persist once you have
-- uncommented section B AND changed this line to COMMIT.
rollback;
