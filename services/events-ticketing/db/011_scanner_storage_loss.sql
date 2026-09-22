-- Events ticketing — 011: a scanner device can report that its local storage
-- was lost or found incomplete.
--
-- WHY. A phone's browser storage can be cleared or evicted. If it held
-- admissions that never reached the server, those admissions are gone, and a
-- phone that simply carried on (or a clean replacement) could admit the same
-- people again. So a device that detects loss REPORTS it, and from then on:
--   * it cannot download or acknowledge a pack, and cannot surrender;
--   * no pack can be prepared for the event while it is the active device;
--   * it can still upload whatever admissions it has left (evidence);
--   * nothing recovers automatically. Staff escalate.
-- The report is permanent: it cannot be cleared by a later request or by hand.

begin;

alter table ticketing.scanner_devices
  add column if not exists storage_loss_reported_at timestamptz,
  add column if not exists storage_loss_reason text,
  add column if not exists storage_loss_local_sequence integer;

alter table ticketing.scanner_devices drop constraint if exists scanner_device_storage_loss;
alter table ticketing.scanner_devices add constraint scanner_device_storage_loss check (
  (storage_loss_reported_at is null) = (storage_loss_reason is null)
  and (storage_loss_reason is null or storage_loss_reason in
       ('DEVICE_RECORD_MISSING','JOURNAL_INCOMPLETE','BEHIND_SERVER','STORE_UNAVAILABLE'))
  and (storage_loss_local_sequence is null or storage_loss_local_sequence >= 0));

create or replace function ticketing.scanner_device_storage_loss_guard() returns trigger
language plpgsql as $$
begin
  if old.storage_loss_reported_at is not null and (
       new.storage_loss_reported_at is distinct from old.storage_loss_reported_at
    or new.storage_loss_reason is distinct from old.storage_loss_reason
    or new.storage_loss_local_sequence is distinct from old.storage_loss_local_sequence) then
    raise exception 'a reported storage loss cannot be changed or cleared' using errcode = 'check_violation';
  end if;
  if old.storage_loss_reported_at is not null and new.status = 'SURRENDERED' and old.status <> 'SURRENDERED' then
    raise exception 'a device that reported storage loss cannot surrender; escalate' using errcode = 'check_violation';
  end if;
  return new;
end
$$;

drop trigger if exists scanner_devices_storage_loss_guard on ticketing.scanner_devices;
create trigger scanner_devices_storage_loss_guard before update on ticketing.scanner_devices
  for each row execute function ticketing.scanner_device_storage_loss_guard();

grant update (storage_loss_reported_at, storage_loss_reason, storage_loss_local_sequence)
  on ticketing.scanner_devices to ticketing_api;

commit;
