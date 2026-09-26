-- Offers desk: partner-offer vouchers that Accqui staff hand out at events.
--
-- A person (all details optional) is given one or more partner offers. Each
-- offer becomes a voucher with a generated code that staff copy onto the paper
-- boarding pass, and a snapshot of the partner, offer, terms and validity at
-- the moment it was given, so later catalogue edits never change what someone
-- received.
--
-- Security: these tables hold attendees' personal details. Row level security
-- is enabled with NO policies and the browser-facing roles are revoked, so only
-- the server (service role), after an in-code access check, can read or write.
-- Desk access is a separate grant (offers_desk_staff), never a profiles.role,
-- so desk staff get this dashboard and nothing else in /admin.

begin;

create table public.offers_desk_staff (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text not null check (char_length(email) between 3 and 320),
  granted_by uuid not null references auth.users (id),
  granted_at timestamptz not null default now(),
  revoked_by uuid references auth.users (id),
  revoked_at timestamptz,
  constraint offers_desk_staff_revocation_complete check ((revoked_at is null) = (revoked_by is null))
);

create table public.offer_recipients (
  id uuid primary key default gen_random_uuid(),
  full_name text check (full_name is null or char_length(full_name) between 1 and 200),
  email text check (email is null or (char_length(email) between 3 and 320 and email = lower(email) and email like '%_@_%')),
  phone text check (phone is null or char_length(phone) between 3 and 40),
  address text check (address is null or char_length(address) between 1 and 500),
  spun_wheel boolean not null default false,
  gave_feedback boolean not null default false,
  email_consent boolean not null default false,
  email_consent_at timestamptz,
  marketing_consent boolean not null default false,
  marketing_consent_at timestamptz,
  notes text check (notes is null or char_length(notes) <= 1000),
  submission_key text not null unique check (char_length(submission_key) between 16 and 100),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  constraint offer_recipients_email_consent_time check (email_consent = (email_consent_at is not null)),
  constraint offer_recipients_marketing_consent_time check (marketing_consent = (marketing_consent_at is not null))
);

create index offer_recipients_email_idx on public.offer_recipients (email) where email is not null;
create index offer_recipients_created_idx on public.offer_recipients (created_at desc);

create table public.offer_vouchers (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.offer_recipients (id) on delete cascade,
  code text not null unique check (code ~ '^ACV-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$'),
  partner_id text not null check (char_length(partner_id) between 1 and 80),
  offer_key text not null check (char_length(offer_key) between 1 and 160),
  partner_name text not null check (char_length(partner_name) between 1 and 200),
  offer_title text not null check (char_length(offer_title) between 1 and 200),
  terms text not null check (char_length(terms) between 1 and 2000),
  valid_until date not null,
  offer_limit integer check (offer_limit is null or offer_limit > 0),
  status text not null default 'issued' check (status in ('issued', 'redeemed', 'void')),
  email_status text not null default 'not_sent' check (email_status in ('not_sent', 'sent', 'failed', 'skipped')),
  email_sent_at timestamptz,
  issued_by uuid not null references auth.users (id),
  issued_at timestamptz not null default now(),
  voided_by uuid references auth.users (id),
  voided_at timestamptz,
  constraint offer_vouchers_void_complete check ((status = 'void') = (voided_at is not null and voided_by is not null))
);

create index offer_vouchers_offer_idx on public.offer_vouchers (offer_key) where status <> 'void';
create index offer_vouchers_recipient_idx on public.offer_vouchers (recipient_id);
-- The same person is never given the same offer twice (this also absorbs a
-- double-tapped "add offer").
create unique index offer_vouchers_one_per_person_idx
  on public.offer_vouchers (recipient_id, offer_key) where status <> 'void';

alter table public.offers_desk_staff enable row level security;
alter table public.offer_recipients enable row level security;
alter table public.offer_vouchers enable row level security;
revoke all on public.offers_desk_staff, public.offer_recipients, public.offer_vouchers from public, anon, authenticated;

-- Issues vouchers to one person atomically. Each offer is locked, its people
-- limit checked against vouchers that are not void, then inserted. Any failure
-- (limit reached, duplicate, bad data) rolls the whole call back.
create function public.offers_desk_issue(p_recipient_id uuid, p_issued_by uuid, p_vouchers jsonb)
returns table (voucher_id uuid, voucher_code text, voucher_offer_key text)
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  item jsonb;
  used integer;
begin
  if jsonb_typeof(p_vouchers) <> 'array' or jsonb_array_length(p_vouchers) = 0 then
    raise exception 'offers_desk_no_offers' using errcode = 'P0001';
  end if;
  -- Lock in a stable order so two desks issuing overlapping offers cannot deadlock.
  for item in select value from jsonb_array_elements(p_vouchers) order by value->>'offer_key' loop
    perform pg_advisory_xact_lock(hashtext('offer_vouchers:' || (item->>'offer_key')));
    if (item->>'offer_limit') is not null then
      select count(*) into used
        from public.offer_vouchers v
       where v.offer_key = item->>'offer_key' and v.status <> 'void';
      if used >= (item->>'offer_limit')::integer then
        raise exception 'offers_desk_limit_reached:%', item->>'offer_key' using errcode = 'P0001';
      end if;
    end if;
    insert into public.offer_vouchers
      (recipient_id, code, partner_id, offer_key, partner_name, offer_title, terms, valid_until, offer_limit, issued_by)
    values
      (p_recipient_id, item->>'code', item->>'partner_id', item->>'offer_key', item->>'partner_name',
       item->>'offer_title', item->>'terms', (item->>'valid_until')::date, (item->>'offer_limit')::integer, p_issued_by)
    returning offer_vouchers.id, offer_vouchers.code, offer_vouchers.offer_key
      into voucher_id, voucher_code, voucher_offer_key;
    return next;
  end loop;
end;
$$;

-- Records a person and their vouchers in one transaction. Replaying the same
-- submission_key (a double-tapped save) returns the original vouchers instead
-- of creating a second person.
create function public.offers_desk_create_recipient(p_recipient jsonb, p_created_by uuid, p_vouchers jsonb)
returns table (recipient_id uuid, voucher_id uuid, voucher_code text, voucher_offer_key text, replayed boolean)
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  existing uuid;
  created uuid;
begin
  select r.id into existing from public.offer_recipients r where r.submission_key = p_recipient->>'submission_key';
  if existing is not null then
    return query
      select existing, v.id, v.code, v.offer_key, true
        from public.offer_vouchers v
       where v.recipient_id = existing and v.status <> 'void'
       order by v.issued_at;
    return;
  end if;

  insert into public.offer_recipients
    (full_name, email, phone, address, spun_wheel, gave_feedback,
     email_consent, email_consent_at, marketing_consent, marketing_consent_at,
     notes, submission_key, created_by)
  values
    (nullif(p_recipient->>'full_name', ''), nullif(p_recipient->>'email', ''), nullif(p_recipient->>'phone', ''),
     nullif(p_recipient->>'address', ''), coalesce((p_recipient->>'spun_wheel')::boolean, false),
     coalesce((p_recipient->>'gave_feedback')::boolean, false),
     coalesce((p_recipient->>'email_consent')::boolean, false),
     case when coalesce((p_recipient->>'email_consent')::boolean, false) then now() end,
     coalesce((p_recipient->>'marketing_consent')::boolean, false),
     case when coalesce((p_recipient->>'marketing_consent')::boolean, false) then now() end,
     nullif(p_recipient->>'notes', ''), p_recipient->>'submission_key', p_created_by)
  returning id into created;

  return query
    select created, issued.voucher_id, issued.voucher_code, issued.voucher_offer_key, false
      from public.offers_desk_issue(created, p_created_by, p_vouchers) issued;
end;
$$;

revoke execute on function public.offers_desk_issue(uuid, uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.offers_desk_create_recipient(jsonb, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.offers_desk_issue(uuid, uuid, jsonb) to service_role;
grant execute on function public.offers_desk_create_recipient(jsonb, uuid, jsonb) to service_role;

commit;
