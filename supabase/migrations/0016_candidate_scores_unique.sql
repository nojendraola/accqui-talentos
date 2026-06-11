-- 0016 — Sprint 8A: one AI review row per applicant.
--
-- STATUS: pending apply. Run BEFORE deploying the Sprint 8A build (the code
-- switches to upsert(onConflict: applicant_id), which ERRORS without this
-- index). Register in the ledger afterwards.
--
-- WHY: /api/ai-review plain-inserted on every run. Re-running a review
-- created duplicate rows, which (a) made the admin candidate page's
-- .maybeSingle() error so the AI panel silently vanished, and (b) skewed
-- the intelligence dashboard's averages. History is preserved separately:
-- every run is already audit-logged with score/model/tokens.
--
-- ROLLBACK COUPLING: this index and the code's upsert ship as a pair.
-- Rolling back the code to insert while the index exists makes re-runs
-- fail; dropping the index while upsert ships makes upsert fail. Revert
-- BOTH together: git revert + `drop index candidate_scores_applicant_uniq;`

-- 1. Deduplicate: keep the newest row per applicant (id breaks exact ties).
delete from public.candidate_scores cs
using public.candidate_scores k
where k.applicant_id = cs.applicant_id
  and (k.created_at, k.id) > (cs.created_at, cs.id);

-- 2. Enforce one-row-per-applicant from here on.
create unique index if not exists candidate_scores_applicant_uniq
  on public.candidate_scores (applicant_id);
