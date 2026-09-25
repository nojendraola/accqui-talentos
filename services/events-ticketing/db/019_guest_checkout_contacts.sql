begin;

alter table ticketing.order_delivery_contacts
  add column if not exists full_name text,
  add column if not exists mobile text;

alter table ticketing.order_delivery_contacts drop constraint if exists delivery_contact_name_len;
alter table ticketing.order_delivery_contacts add constraint delivery_contact_name_len
  check (full_name is null or char_length(full_name) between 2 and 120);
alter table ticketing.order_delivery_contacts drop constraint if exists delivery_contact_mobile_shape;
alter table ticketing.order_delivery_contacts add constraint delivery_contact_mobile_shape
  check (mobile is null or mobile ~ '^\+[1-9][0-9]{7,14}$');
alter table ticketing.order_delivery_contacts drop constraint if exists delivery_contact_source;
alter table ticketing.order_delivery_contacts add constraint delivery_contact_source
  check (source in ('website-account-verified', 'guest-checkout'));
alter table ticketing.order_delivery_contacts add constraint guest_contact_complete
  check (source <> 'guest-checkout' or (full_name is not null and mobile is not null));

grant insert (order_id, email, source, full_name, mobile)
  on ticketing.order_delivery_contacts to ticketing_api;

commit;
