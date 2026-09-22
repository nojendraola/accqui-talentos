-- Events ticketing — 015: a delivery whose outcome nobody knows.
--
-- ── THE CASE 014 DID NOT HAVE A WORD FOR ────────────────────────────────────
-- The provider accepts a message and the response is lost. Retrying inside the
-- provider's idempotency window is safe: it recognises the repeat. Retrying
-- AFTER that window is not — it would send a second email, and the sender has
-- no way to know whether it is the first.
--
-- 014's vocabulary forced a choice between two lies in that situation: retry
-- anyway and risk a duplicate, or record FAILED when the message may well have
-- arrived. UNKNOWN is the true answer, and it is the one a person can act on.
--
-- This is the same shape as `property_ai_runs.dispatched_at` (migration 0037):
-- once a request has been sent, the outcome is UNKNOWN and must never be
-- blindly re-run; the row says so and stops, rather than guessing.
--
-- Additive. No existing row is rewritten.

begin;

alter table ticketing.ticket_deliveries drop constraint if exists delivery_status;
alter table ticketing.ticket_deliveries add constraint delivery_status
  check (status in ('PENDING','CAPTURED','ACCEPTED','DELIVERED','SUPPRESSED','UNKNOWN','FAILED'));

-- When the FIRST attempt for this delivery reached the provider's direction.
--
-- Not "the last attempt": the question is how long ago the earliest message
-- that might have been accepted was sent, because that is what decides whether
-- the provider still recognises a repeat of it.
alter table ticketing.ticket_deliveries
  add column if not exists first_attempt_at timestamptz;

-- UNKNOWN always names what happened, so the row explains itself to whoever
-- picks it up.
alter table ticketing.ticket_deliveries drop constraint if exists delivery_unknown_has_reason;
alter table ticketing.ticket_deliveries add constraint delivery_unknown_has_reason
  check (status <> 'UNKNOWN' or last_error is not null);

-- The worker sets it on the first attempt.
grant update (first_attempt_at) on ticketing.ticket_deliveries to ticketing_worker;

comment on column ticketing.ticket_deliveries.first_attempt_at is
  'When a message for this delivery was first put to the provider. Decides '
  'whether a retry is still inside the provider idempotency window; beyond it '
  'an unresolved outcome becomes UNKNOWN for a person to settle.';

commit;
