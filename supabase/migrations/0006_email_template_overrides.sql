-- Email template overrides — admins can edit the subject/text/html for any
-- transactional email without redeploying.
--
-- Defaults live in src/lib/email/templates.ts (the renderer falls back to
-- those when no override row exists, or when a specific field is null).
--
-- Variable interpolation uses {{name}} placeholders that the loader
-- substitutes at render time. Authors can use the documented variables
-- listed on /admin/email-templates/<key>.

create table if not exists public.email_template_overrides (
  template_key text primary key,
  subject text,
  text_body text,
  html_body text,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

comment on table public.email_template_overrides is
  'Admin-editable per-template overrides for subject/text/HTML. Loader prefers any non-null field here over the code default in src/lib/email/templates.ts.';

-- Trigger to bump updated_at on UPDATE.
create or replace function public.set_email_template_override_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists email_template_overrides_updated_at on public.email_template_overrides;
create trigger email_template_overrides_updated_at
before update on public.email_template_overrides
for each row
execute function public.set_email_template_override_updated_at();

-- RLS — admins only.
alter table public.email_template_overrides enable row level security;

drop policy if exists "Admins can read overrides" on public.email_template_overrides;
drop policy if exists "Admins can insert overrides" on public.email_template_overrides;
drop policy if exists "Admins can update overrides" on public.email_template_overrides;
drop policy if exists "Admins can delete overrides" on public.email_template_overrides;

create policy "Admins can read overrides"
  on public.email_template_overrides
  for select
  to authenticated
  using (public.is_admin());

create policy "Admins can insert overrides"
  on public.email_template_overrides
  for insert
  to authenticated
  with check (public.is_admin());

create policy "Admins can update overrides"
  on public.email_template_overrides
  for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy "Admins can delete overrides"
  on public.email_template_overrides
  for delete
  to authenticated
  using (public.is_admin());
