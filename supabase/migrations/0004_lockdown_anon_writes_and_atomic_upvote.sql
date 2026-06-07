-- 0004: Lock down the anonymous UPDATE surface + add atomic upvote RPC.
--
-- WHY:
-- The 0001 migration grants anon UPDATE on `applicants` and `candidate_answers`
-- for draft rows, but Postgres RLS WITH CHECK can only see the new row — not
-- compare it to the old row — so the policy could not (and did not) restrict
-- WHICH columns could be changed. A leaked draft UUID would let an attacker
-- overwrite `status`, `consent_*`, `gdpr_*`, `draft`, `user_id`, etc.
--
-- This migration uses column-level GRANTs to whitelist only the columns the
-- wizard legitimately writes via the anonymous draft flow. Sensitive columns
-- continue to be writable by the service-role client (supabaseAdmin) used by
-- the server-side submitApplication action.
--
-- It also adds an atomic increment_feature_vote(uuid) RPC so the public
-- feature-request board can upvote without the read-then-write race that
-- silently dropped concurrent votes.
--
-- STATUS: pending apply. Run via the Supabase SQL editor or `supabase db push`.

-- ────────────────────────────────────────────────────────────────────────────
-- 1.  applicants — column whitelist for anon UPDATE
-- ────────────────────────────────────────────────────────────────────────────
-- Revoke broad UPDATE from anon, then grant only the columns the wizard's
-- saveDraft action legitimately writes via the anonymous client. Everything
-- else (status, consent_*, gdpr_*, data_retention_until, draft, user_id,
-- submitted_at, created_at) is set server-side via supabaseAdmin and is not
-- reachable by an anon client.
revoke update on public.applicants from anon;
grant update (
  full_name,
  email,
  phone,
  city,
  university,
  availability,
  linkedin_url,
  portfolio_url,
  github_url,
  twitter_url,
  role_interests,
  role_other,
  source,
  referrer,
  updated_at
) on public.applicants to anon;

-- ────────────────────────────────────────────────────────────────────────────
-- 2.  candidate_answers — column whitelist for anon UPDATE
-- ────────────────────────────────────────────────────────────────────────────
-- The wizard updates the answer text + voice metadata via the anonymous
-- client. step, question_key, applicant_id, id and timestamps must never be
-- mutated by anon (they identify the row; changing them could re-target an
-- answer to a different applicant or change the question it answers).
revoke update on public.candidate_answers from anon;
grant update (
  answer,
  input_method,
  transcript_confidence,
  voice_provider,
  audio_file_id,
  edited_after_transcription,
  original_transcript,
  voice_consent_given,
  voice_consent_at,
  audio_storage_consent_given,
  audio_storage_consent_at,
  metadata,
  updated_at
) on public.candidate_answers to anon;

-- ────────────────────────────────────────────────────────────────────────────
-- 3.  Atomic increment_feature_vote(uuid) RPC
-- ────────────────────────────────────────────────────────────────────────────
-- Replaces the read-then-write pattern in upvoteFeatureRequest. Returns the
-- new vote count, or raises if the request doesn't exist. SECURITY DEFINER
-- so anon callers (the public feature-request board) can execute it without
-- needing direct UPDATE on feature_requests.
create or replace function public.increment_feature_vote(request_id uuid)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  new_count integer;
begin
  update public.feature_requests
    set votes = coalesce(votes, 0) + 1
    where id = request_id
    returning votes into new_count;

  if new_count is null then
    raise exception 'feature_request not found: %', request_id
      using errcode = 'no_data_found';
  end if;

  return new_count;
end;
$$;

revoke all on function public.increment_feature_vote(uuid) from public;
grant execute on function public.increment_feature_vote(uuid) to anon, authenticated;
