-- Events ticketing — 017: "not valid for entry".
--
-- DECISIONS.md ("Events refunds and cancellations", 16 Sep 2026) keeps refunds
-- MANUAL and forbids a refund or cancellation feature, and records (17 Sep) that
-- a manual refund alone left the ticket admissible, to be resolved before live
-- use. The product owner chose the resolution on 23 Sep 2026: a staff member
-- marks a ticket NOT VALID FOR ENTRY, with a note saying why. Nothing else.
-- It moves no money, reverses no points, releases no seat and is triggered by
-- nothing automatic — Stripe refund and dispute events still only escalate.
--
-- WHY A TABLE AND NOT A TICKET STATUS. Tickets are immutable once written
-- (007: no UPDATE or DELETE for any role, enforced by trigger). That stays
-- true. A revocation is a separate, INSERT-ONLY fact about a ticket: at most
-- one per ticket, never edited, never deleted. `tickets.status` keeps meaning
-- what it meant; whether a ticket may enter is read from here.
--
-- WHAT IT CHANGES AT THE DOOR. The next door pack leaves the ticket out, so
-- the phone refuses it as not in its pack. A pack ALREADY on a phone still
-- lists it until the phone downloads a newer one: the server record and the
-- phone's copy are different things (DECISIONS: server-recorded vs
-- scanner-acknowledged), and readiness says so until a newer pack exists.
--
-- There is deliberately no reinstatement. A mistaken revocation needs a person
-- with database access and a note of their own, not a button.

begin;

create table if not exists ticketing.ticket_entry_revocations (
  ticket_id   uuid primary key references ticketing.tickets (id) on delete restrict,
  revoked_by  text not null,
  revoked_at  timestamptz not null default now(),
  note        text not null,
  constraint entry_revocation_by   check (char_length(revoked_by) between 1 and 200),
  constraint entry_revocation_note check (char_length(btrim(note)) between 3 and 500)
);

drop trigger if exists ticket_entry_revocations_immutable on ticketing.ticket_entry_revocations;
create trigger ticket_entry_revocations_immutable
  before update or delete on ticketing.ticket_entry_revocations
  for each row execute function ticketing.tickets_are_immutable();

-- Written by the booking service's staff route only; read wherever a ticket's
-- validity is read. No UPDATE or DELETE for any role.
grant select, insert on ticketing.ticket_entry_revocations to ticketing_api;
grant select         on ticketing.ticket_entry_revocations to ticketing_worker, ticketing_readonly;

commit;
