-- Events ticketing — 009: no per-account purchase limit, and no per-order cap
-- standing in for one.
--
-- PRODUCT DECISION, 16 September 2026 (supersedes the original brief): there is
-- NO per-person / per-account ticket purchase cap. A customer may buy up to the
-- remaining Accqui allocation. Recorded in docs/DECISIONS.md.
--
-- What this removes:
--   * events.max_per_account, its CHECK (1..50), and the column in the
--     published_events view. REMOVED, not defaulted high and not hidden: a
--     column that still exists is a column somebody will enforce again.
--
-- What this widens, because leaving it would substitute a cap of 50 PER ORDER:
--   * orders.quantity            1..50 -> 1..1,000,000
--   * order_lines.ordinal        smallint 1..50 -> integer 1..1,000,000
--   * tickets.ordinal            smallint -> integer (references order_lines)
--   * ticket_issuances.ticket_count  smallint 1..50 -> integer 1..1,000,000
-- 1,000,000 is not a new purchase limit: it is the existing upper bound on an
-- event's ALLOCATION (inventory_allocation_bounds, migration 001), so no order
-- can exceed it anyway. What actually decides how many tickets can be bought
-- is unchanged: the conditional inventory UPDATE
--     held + committed + quantity <= allocation
-- and the inventory_within_allocation CHECK. Overselling protection is not
-- touched by this migration.
--
-- FINANCIAL HISTORY IS NOT CHANGED. Widening smallint -> integer preserves every
-- stored value; no order, line, ticket or issuance row is updated or deleted,
-- and the immutability triggers are row triggers that DDL does not fire.
-- The dropped column held event CONFIGURATION, not a record of any sale; the
-- audit trail that recorded past values of it is append-only and keeps them.

begin;

-- ── The view first: it depends on the column ────────────────────────────────
drop view if exists ticketing.published_events;

alter table ticketing.events drop constraint if exists events_limit_bounds;
alter table ticketing.events drop column if exists max_per_account;

create view ticketing.published_events as
  select id, title, description, artwork_object,
         venue_name, venue_address, venue_city,
         starts_at, ends_at, timezone, entry_conditions,
         regular_pence, minimum_pence, sales_open_at, sales_close_at,
         version, pricing_version
    from ticketing.events
   where status = 'PUBLISHED';

grant select on ticketing.published_events to ticketing_api, ticketing_readonly;

-- ── Per-order bounds follow the allocation bound ────────────────────────────
alter table ticketing.orders drop constraint if exists orders_quantity_bounds;
alter table ticketing.orders
  add constraint orders_quantity_bounds check (quantity between 1 and 1000000);

-- tickets.(order_id, ordinal) references order_lines.(order_id, ordinal); both
-- sides change type together inside this transaction.
alter table ticketing.tickets drop constraint if exists ticket_line_exists;
alter table ticketing.order_lines drop constraint if exists line_ordinal_bounds;
alter table ticketing.order_lines alter column ordinal type integer;
alter table ticketing.order_lines
  add constraint line_ordinal_bounds check (ordinal between 1 and 1000000);
alter table ticketing.tickets alter column ordinal type integer;
alter table ticketing.tickets
  add constraint ticket_line_exists foreign key (order_id, ordinal)
    references ticketing.order_lines (order_id, ordinal) on delete restrict;

alter table ticketing.ticket_issuances drop constraint if exists issuance_count_bounds;
alter table ticketing.ticket_issuances alter column ticket_count type integer;
alter table ticketing.ticket_issuances
  add constraint issuance_count_bounds check (ticket_count between 1 and 1000000);

-- The deferred completeness check declared its expected count as smallint.
create or replace function ticketing.check_issuance_complete()
returns trigger
language plpgsql
as $$
declare
  expected integer;
  actual   integer;
begin
  select ticket_count into expected from ticketing.ticket_issuances where order_id = new.order_id;
  select count(*) into actual from ticketing.tickets where order_id = new.order_id;
  if actual <> expected then
    raise exception 'issuance for order % has % tickets, expected %', new.order_id, actual, expected
      using errcode = 'check_violation';
  end if;
  return null;
end
$$;

commit;
