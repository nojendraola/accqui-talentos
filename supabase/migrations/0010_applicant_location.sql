-- Structured location for applicants — country + (optional) state on top of
-- the existing city column. Step 1 of /join/apply now collects:
--   - country     (always)
--   - state       (only when country = India)
--   - city        (always; free text with country-aware autocomplete)
--
-- All three are nullable so existing rows aren't broken.

alter table public.applicants
  add column if not exists country text,
  add column if not exists state   text;

comment on column public.applicants.country is
  'Free-form country name selected on /join/apply Step 1. ISO-style English names from the lib/locations.ts dropdown.';
comment on column public.applicants.state is
  'Indian state or union territory when country = India. Null for other countries.';
