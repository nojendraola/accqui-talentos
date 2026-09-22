-- Events ticketing — 006: never release a seat while a points hold may exist.
--
-- WHY THIS EXISTS. 005 made abandonment of COMPLETE_POINTS_HOLD release the
-- order. The reasoning was that no payment attempt can exist for such an order,
-- so returning the seat strands nothing. The first half is true and is enforced
-- by `orders_payable_needs_points_held`. The second half was WRONG, and the
-- case it misses is the ordinary one:
--
--   `rewards.reserve` SUCCEEDS and its response is lost — a timeout, a reset, a
--   process killed between the write and the read. Our side sees a transport
--   error and knows nothing. After twelve such attempts the item was abandoned
--   and the order released. The member's points stayed held in the Rewards
--   ledger, against an order that no longer exists in any workflow, with
--   nothing left on our side scheduled to go and look. Stranded, silently, and
--   the member's available balance is short until somebody notices by hand.
--
-- A LOST RESPONSE IS NOT A FAILED CALL. The only honest reading of "we could
-- not reach Rewards" is "we do not know what Rewards did", and the only safe
-- action on an unknown external outcome is to keep asking.
--
-- So abandonment no longer releases anything. It enqueues RECONCILE_POINTS_HOLD,
-- which asks Rewards what it actually holds for this order and releases the
-- seat only once the external outcome is KNOWN and any hold that exists has
-- been CONFIRMED released. If reconciliation itself cannot reach Rewards, it
-- keeps its seat held and ends up in the attention queue for a person. Holding
-- a seat too long is a service problem; stranding somebody's points is a
-- ledger problem, and the ledger wins.
--
-- No column changes. One CHECK, because the new work item needs a name the
-- table will accept.

begin;

alter table ticketing.outbox drop constraint if exists outbox_kind;
alter table ticketing.outbox
  add constraint outbox_kind check (kind in (
    'SETTLE_ORDER',
    -- Historically named. This one CLEARS A PAYMENT ATTEMPT; it has never
    -- released points and must not, because the customer may pay again.
    'RELEASE_POINTS_HOLD',
    -- Completes the Rewards hold for an order whose inventory is already
    -- durably reserved. Abandoning it no longer releases anything: it hands
    -- over to RECONCILE_POINTS_HOLD.
    'COMPLETE_POINTS_HOLD',
    -- Establishes what Rewards actually holds for an order that never became
    -- payable, releases that hold if there is one, and only then returns the
    -- seat. Abandoning THIS releases nothing at all — an unknown external
    -- outcome is a person's decision, not a timer's.
    'RECONCILE_POINTS_HOLD'
  ));

commit;
