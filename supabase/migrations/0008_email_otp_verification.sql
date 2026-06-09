-- OTP email verification for /join/apply Step 1.
--
-- Two changes:
--   1. New table email_otp_codes — one in-flight code per email, upserted
--      on send, deleted on successful verify (or expiry/lockout cleanup).
--      Service-role only; zero RLS policies so non-service callers can
--      neither read nor write.
--   2. New column applicants.email_verified_at — server-side source of
--      truth that the email on this draft has been verified. Nullable;
--      gets stamped after a successful OTP verify; nulled on email change.
--
-- Idempotent — safe to re-run.

-- ─── email_otp_codes ──────────────────────────────────────────────────────
create table if not exists public.email_otp_codes (
  email          text        primary key,
  code_hash      text        not null,
  expires_at     timestamptz not null,
  attempts       smallint    not null default 0,
  last_sent_at   timestamptz not null default now(),
  created_at     timestamptz not null default now()
);

comment on table public.email_otp_codes is
  'One row per email in-flight OTP. Upserted on send, deleted on successful verify, expiry, or lockout. Service-role only.';

create index if not exists email_otp_codes_expires_at_idx
  on public.email_otp_codes (expires_at);

alter table public.email_otp_codes enable row level security;
-- Intentionally no policies: only service-role bypasses RLS.

-- ─── applicants.email_verified_at ─────────────────────────────────────────
alter table public.applicants
  add column if not exists email_verified_at timestamptz;

comment on column public.applicants.email_verified_at is
  'Set when the applicant has verified their email via OTP on /join/apply Step 1. Nulled when the applicant edits the email on the same draft.';
