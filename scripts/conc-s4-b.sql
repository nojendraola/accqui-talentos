-- Ordering-inversion, session B: the LATER transaction timestamp, applied FIRST.
--
-- B sleeps briefly so A's earlier T0 is already fixed, then applies its decision
-- in autocommit (now() = T1 > T0) and signals done. B thus carries the later
-- decided_at but the lower event_sequence. `body_w` withdraws PRODUCT_UPDATES.
\set ON_ERROR_STOP on

select pg_sleep(0.5);  -- let A fix its earlier T0 first

select (public.record_consents_idempotent(
          :'usr', 'record_consents', 'key-s4-b', repeat('b',64), :'body_w'::jsonb)) ->> 'outcome'
  as outcome \gset

insert into public.sync(gate) values ('s4-b-done');
insert into public.results(scenario, session, outcome) values ('s4', 'b', :'outcome');
