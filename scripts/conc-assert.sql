-- Assertions for the concurrent harness, as OWNER, after all scenarios ran.
\set ON_ERROR_STOP on

\set S1 '51111111-1111-1111-1111-111111111111'
\set S2 '52222222-2222-2222-2222-222222222222'
\set S3 '53333333-3333-3333-3333-333333333333'
\set S4 '54444444-4444-4444-4444-444444444444'

-- ── Scenario 1 — same key, same request: one CREATED + one REPLAYED, one batch.
do $$
declare c int; r int; n int;
begin
  select count(*) filter (where outcome='CREATED'), count(*) filter (where outcome='REPLAYED')
    into c, r from public.results where scenario='s1';
  assert c = 1 and r = 1, format('s1 outcomes must be {CREATED,REPLAYED}, got created=%s replayed=%s', c, r);
  select count(*) into n from public.user_consents where user_id='51111111-1111-1111-1111-111111111111';
  assert n = 3, format('s1 must leave exactly 3 consent rows (one batch), got %s', n);
  assert (select count(*) from public.account_idempotency_records
          where user_id='51111111-1111-1111-1111-111111111111') = 1,
         's1 must claim exactly one idempotency key';
  raise notice 'CONCURRENT s1 OK: one CREATED + one REPLAYED, one batch, one key';
end $$;

-- ── Scenario 2 — same key, different request: one CREATED + one KEY_CONFLICT.
do $$
declare c int; k int; n int;
begin
  select count(*) filter (where outcome='CREATED'), count(*) filter (where outcome='KEY_CONFLICT')
    into c, k from public.results where scenario='s2';
  assert c = 1 and k = 1, format('s2 outcomes must be {CREATED,KEY_CONFLICT}, got created=%s conflict=%s', c, k);
  select count(*) into n from public.user_consents where user_id='52222222-2222-2222-2222-222222222222';
  assert n = 3, format('s2 loser must add nothing: expected 3 rows, got %s', n);
  raise notice 'CONCURRENT s2 OK: one committed, one key conflict, loser wrote nothing';
end $$;

-- ── Scenario 3 — different keys, identical state: both CREATED, no flood.
do $$
declare c int; n int;
begin
  select count(*) filter (where outcome='CREATED') into c from public.results where scenario='s3';
  assert c = 2, format('s3 both fresh keys must be CREATED, got %s', c);
  select count(*) into n from public.user_consents where user_id='53333333-3333-3333-3333-333333333333';
  assert n = 3, format('s3 identical concurrent state must NOT flood: expected 3 rows, got %s', n);
  raise notice 'CONCURRENT s3 OK: two fresh keys, identical state, no duplicate events';
end $$;

-- ── Scenario 4 — ordering inversion: event_sequence, not decided_at, is current.
do $$
declare
  seq_a bigint; at_a timestamptz;   -- A: GRANTED, applied last, EARLIER decided_at
  seq_b bigint; at_b timestamptz;   -- B: WITHDRAWN, applied first, LATER decided_at
  cur text; by_time text;
begin
  select event_sequence, decided_at into seq_a, at_a
    from public.user_consents
   where user_id='54444444-4444-4444-4444-444444444444' and consent_type='PRODUCT_UPDATES' and decision='GRANTED';
  select event_sequence, decided_at into seq_b, at_b
    from public.user_consents
   where user_id='54444444-4444-4444-4444-444444444444' and consent_type='PRODUCT_UPDATES' and decision='WITHDRAWN';

  -- The inversion actually happened: A applied later (higher seq) yet has the
  -- earlier timestamp. If this is not true the test proves nothing, so assert it.
  assert seq_a > seq_b, format('s4 A must have applied last (seq_a=%s > seq_b=%s)', seq_a, seq_b);
  assert at_a < at_b, format('s4 A must carry the earlier decided_at (at_a=%s < at_b=%s)', at_a, at_b);

  -- current_consents (event_sequence authority) returns A's GRANTED, the last applied.
  select elem->>'decision' into cur
    from jsonb_array_elements(public.current_consents('54444444-4444-4444-4444-444444444444')) elem
   where elem->>'type' = 'PRODUCT_UPDATES';
  assert cur = 'GRANTED', format('s4 current_consents must return the LAST-APPLIED decision GRANTED, got %s', cur);

  -- decided_at ordering would return the WRONG one — the contrast is the proof.
  select decision into by_time
    from public.user_consents
   where user_id='54444444-4444-4444-4444-444444444444' and consent_type='PRODUCT_UPDATES'
   order by decided_at desc limit 1;
  assert by_time = 'WITHDRAWN',
    format('s4 sanity: decided_at-desc should return the superseded WITHDRAWN, got %s', by_time);

  raise notice 'CONCURRENT s4 OK: event_sequence returns GRANTED (last applied) where decided_at would wrongly return WITHDRAWN';
end $$;

-- ── No stranded claims: every committed ledger row carries its response.
do $$
declare n int;
begin
  select count(*) into n from public.account_idempotency_records where response_json is null;
  assert n = 0, format('no ledger row may be left with a null response (stranded claim), found %s', n);
  raise notice 'CONCURRENT integrity OK: no stranded ledger rows';
end $$;

\echo '== ALL CONCURRENT SCENARIOS PASSED =='
