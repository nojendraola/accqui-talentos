-- 0013 — Sprint 5 "The Listening Build": close the loop on stories.
--
-- STATUS: pending apply. Run via the Supabase SQL editor BEFORE deploying
-- the Sprint 5 build, then register in the ledger (docs/DB_BASELINE.md).
--
-- Two additions, both to story_submissions:
--  1. discovered_after — the founding-belief research question ("What did
--     you only find out after you'd moved in?"), optional like every
--     follow-up.
--  2. read_at / replied_at — the promise-keeping memory. The site says
--     "a person reads every story"; /admin/stories can now record that it
--     happened, and (for consented-email stories) that a reply was sent.
--     Without these the promise-keeping page cannot prove the promise was
--     kept, even to itself.

alter table public.story_submissions
  add column if not exists discovered_after text
    check (discovered_after is null or char_length(discovered_after) <= 4000);

alter table public.story_submissions
  add column if not exists read_at timestamptz;

alter table public.story_submissions
  add column if not exists replied_at timestamptz;
