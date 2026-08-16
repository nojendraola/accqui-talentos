-- One racing session for the same-key concurrency scenarios (1, 2, 3).
-- Parametrised entirely via psql -v so both sides, in every scenario, reuse it:
--   usr, key, hash, body (the request), scen, sess, mygate, othergate, hold.
--
-- Shape: cross-session BARRIER (announce + wait for peer) so both sides reach the
-- function within ~20ms, then the contended call inside an explicit transaction
-- that HOLDS for `hold` seconds before committing — so the loser genuinely blocks
-- on the function's per-(user,operation) advisory lock rather than arriving after
-- the winner already finished.
\set ON_ERROR_STOP on

-- Stash the peer gate in a GUC so the plpgsql barrier can read it (psql `:`
-- variables are client-side and cannot be seen inside a DO block).
select set_config('conc.othergate', :'othergate', false);

insert into public.sync(gate) values (:'mygate');
do $$
begin
  loop
    exit when exists (select 1 from public.sync where gate = current_setting('conc.othergate'));
    perform pg_sleep(0.02);
  end loop;
end $$;

-- The contended section. `now()` inside the function is this transaction's start
-- time; the advisory lock is held until COMMIT, i.e. across the pg_sleep.
begin;
select (public.record_consents_idempotent(:'usr', 'record_consents', :'key', :'hash', :'body'::jsonb)) ->> 'outcome'
  as outcome \gset
select pg_sleep(:hold);
commit;

insert into public.results(scenario, session, outcome) values (:'scen', :'sess', :'outcome');
