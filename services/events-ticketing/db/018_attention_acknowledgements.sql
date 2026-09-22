-- Events ticketing — 018: a person can acknowledge an attention item.
--
-- The attention queue (payments.js attentionQueue / attentionCounts) counted
-- every escalated payment event and every unknown ticket-email outcome EVER
-- recorded. `payment_events` is append-only and an UNKNOWN delivery never
-- leaves UNKNOWN, so nothing could ever leave the queue: one refund (3–4
-- escalated charge/refund events) kept the "events attention required" alert
-- firing on every worker pass for ever, a new real problem looked exactly like
-- the old noise, and the rollback runbook's "wait until the attention list is
-- empty" could never be satisfied.
--
-- An acknowledgement says: a named person looked at THIS item and wrote down
-- what they did about it. It resolves nothing by itself and changes nothing
-- else — the payment event, the delivery row, the order and its tickets are
-- untouched, and pack readiness is unaffected. INSERT-ONLY: one per item,
-- never edited, never deleted.
--
-- Deliberately NOT acknowledgeable: ABANDONED outbox work. It has a real
-- remedy (retry, POST /v1/staff/orders/outbox/{id}/retry) and it keeps
-- blocking door-pack preparation until it is actually finished.

begin;

create table if not exists ticketing.attention_acknowledgements (
  kind            text not null,
  ref             text not null,
  acknowledged_by text not null,
  acknowledged_at timestamptz not null default now(),
  note            text not null,
  primary key (kind, ref),
  -- PAYMENT_EVENT: ref is payment_events.provider_event_id (an escalated one).
  -- TICKET_DELIVERY: ref is the order id of a delivery whose outcome is UNKNOWN.
  constraint attention_ack_kind check (kind in ('PAYMENT_EVENT', 'TICKET_DELIVERY')),
  constraint attention_ack_ref  check (char_length(ref) between 1 and 255),
  constraint attention_ack_by   check (char_length(acknowledged_by) between 1 and 200),
  constraint attention_ack_note check (char_length(btrim(note)) between 3 and 500)
);

drop trigger if exists attention_acknowledgements_immutable on ticketing.attention_acknowledgements;
create trigger attention_acknowledgements_immutable
  before update or delete on ticketing.attention_acknowledgements
  for each row execute function ticketing.tickets_are_immutable();

-- Written by the booking service's staff route; read by the worker, which
-- counts the queue for the alert line.
grant select, insert on ticketing.attention_acknowledgements to ticketing_api;
grant select         on ticketing.attention_acknowledgements to ticketing_worker, ticketing_readonly;

commit;
