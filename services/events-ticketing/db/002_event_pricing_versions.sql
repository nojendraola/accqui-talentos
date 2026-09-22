-- Events ticketing — 002: price changes without freezing the event.
--
-- WHY THIS EXISTS. 001 froze `minimum_pence` once an event left DRAFT:
--
--   if old.status <> 'DRAFT' and new.minimum_pence is distinct from old.minimum_pence
--     then raise exception 'minimum_pence cannot change after an event leaves DRAFT'
--
-- That was the wrong mechanism, and it was not asked for. The requirement is to
-- freeze the per-ticket pricing that a customer ACCEPTED, and an order is where
-- an acceptance lives. Freezing the parent event forbids ordinary commercial
-- acts — a promotion, a correction, dropping a floor on a slow-selling event —
-- none of which can affect an order that carries its own copy of the numbers.
--
-- It was also internally inconsistent: `regular_pence` was never frozen, so
-- staff could raise the headline price of a live event freely but could not
-- move the floor by a penny. A rule that really meant "an on-sale event's money
-- must not move" would have covered both. It did not, which shows it was
-- reasoning about quotes and reaching for the nearest available column.
--
-- WHAT REPLACES IT:
--   * the floor becomes editable in any non-terminal state;
--   * `pricing_version` is bumped whenever a price actually changes;
--   * a quote carries the `pricing_version` it was computed against, and 003
--     refuses to accept a stale one (409) rather than silently repricing;
--   * 003's `order_lines` copy the per-ticket amounts at INSERT and are
--     immutable, which is the durable freeze the trigger never provided.
--
-- `events_floor_le_price` (minimum_pence <= regular_pence) STAYS. That is
-- arithmetic, not policy: a floor above the price makes the discount ceiling
-- q * (R - M) negative.

begin;

-- Separate from `version`, which bumps on EVERY audited edit. A venue-address
-- typo must not invalidate every open quote; a price change must.
alter table ticketing.events
  add column if not exists pricing_version integer not null default 1;

create or replace function ticketing.guard_event_transition()
returns trigger
language plpgsql
as $$
begin
  if new.status is distinct from old.status then
    if not (
         (old.status = 'DRAFT'        and new.status in ('PUBLISHED','CANCELLED'))
      or (old.status = 'PUBLISHED'    and new.status in ('SALES_CLOSED','CANCELLED'))
      or (old.status = 'SALES_CLOSED' and new.status = 'CANCELLED')
    ) then
      raise exception 'invalid event status transition % -> %', old.status, new.status
        using errcode = 'check_violation';
    end if;
  end if;

  -- The floor freeze from 001 is deliberately GONE. See the header.

  -- A price change invalidates open quotes; nothing else does.
  if new.regular_pence is distinct from old.regular_pence
     or new.minimum_pence is distinct from old.minimum_pence then
    new.pricing_version := old.pricing_version + 1;
  else
    new.pricing_version := old.pricing_version;
  end if;

  new.version := old.version + 1;
  new.updated_at := now();
  return new;
end
$$;

-- The view is recreated so customers and quotes can read `pricing_version`;
-- it still cannot forget its own WHERE clause.
drop view if exists ticketing.published_events;
create view ticketing.published_events as
  select id, title, description, artwork_object,
         venue_name, venue_address, venue_city,
         starts_at, ends_at, timezone, entry_conditions,
         regular_pence, minimum_pence, sales_open_at, sales_close_at,
         max_per_account, version, pricing_version
    from ticketing.events
   where status = 'PUBLISHED';

grant select on ticketing.published_events to ticketing_api, ticketing_readonly;

commit;
