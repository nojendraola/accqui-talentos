-- Ordering-inversion, session A: the EARLIER transaction timestamp, applied LAST.
--
-- A opens its transaction and fixes now() = T0 immediately (txid_current), then
-- WAITS for B to apply+commit its conflicting decision, and only then applies its
-- own — so A carries the earlier decided_at but the higher event_sequence. This
-- is the exact inversion item 1 exists for: decided_at order opposite to applied
-- order. `body_g` grants PRODUCT_UPDATES.
\set ON_ERROR_STOP on

begin;
select txid_current();  -- fixes A's transaction_timestamp (= decided_at) at T0, early

-- Wait (in-txn, READ COMMITTED, so fresh snapshot per statement) for B's commit.
do $$
begin
  loop
    exit when exists (select 1 from public.sync where gate = 's4-b-done');
    perform pg_sleep(0.02);
  end loop;
end $$;

-- Apply LAST, with the EARLY timestamp. decided_at defaults to now() = T0.
select (public.record_consents_idempotent(
          :'usr', 'record_consents', 'key-s4-a', repeat('a',64), :'body_g'::jsonb)) ->> 'outcome'
  as outcome \gset
commit;

insert into public.results(scenario, session, outcome) values ('s4', 'a', :'outcome');
