-- 0017 — Sprint 8B: the email truth layer + the bulk-only queue.
--
-- STATUS: pending apply. Run BEFORE deploying the Sprint 8B build, then
-- register in the ledger (docs/DB_BASELINE.md).
--
-- Two tables, two jobs:
--
--   email_sends — one row per outbound email ATTEMPT, written AFTER the
--   provider responds. Never intent-as-success: the row's status is what
--   actually happened (sent / failed / skipped_disabled / skipped_no_key).
--   This is the evidence chain that makes ghosting visible — a candidate
--   with a status transition and no matching send row IS the alarm.
--
--   email_outbox — a queue for BULK operations only (bulk reject/waitlist
--   decisions, heard-edition fan-out). Every 1:1 human-triggered email
--   stays immediate. scheduled_for implements the 15-minute undo window;
--   the dispatcher claims rows by flipping queued→sending (compare-and-set,
--   so two overlapping runs can never double-send).

-- ── The truth layer ─────────────────────────────────────────────────────────
create table if not exists public.email_sends (
  id uuid primary key default gen_random_uuid(),
  template_key text not null,
  to_email text not null,
  status text not null check (status in ('sent','failed','skipped_disabled','skipped_no_key')),
  error text,
  resend_id text,
  -- What this email was ABOUT (e.g. entity_type 'applicant' + the id), so
  -- the candidate page can show "last contacted" and the evidence chain
  -- joins cleanly.
  entity_type text,
  entity_id uuid,
  created_at timestamptz not null default now()
);

create index if not exists email_sends_status on public.email_sends (status, created_at desc);
create index if not exists email_sends_entity on public.email_sends (entity_type, entity_id);

-- Service-role only (same posture as audit_logs): RLS on, zero policies.
alter table public.email_sends enable row level security;

-- ── The bulk-only queue ─────────────────────────────────────────────────────
create table if not exists public.email_outbox (
  id uuid primary key default gen_random_uuid(),
  template_key text not null,
  to_email text not null,
  vars jsonb not null default '{}'::jsonb,
  status text not null default 'queued'
    check (status in ('queued','sending','sent','failed','cancelled')),
  -- One bulk action = one batch id; cancelling a batch cancels its queued rows.
  batch_id uuid not null,
  entity_type text,
  entity_id uuid,
  attempts integer not null default 0,
  -- The undo window: the dispatcher never touches a row before this moment.
  scheduled_for timestamptz not null default now(),
  next_attempt_at timestamptz,
  error text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

create index if not exists email_outbox_dispatch
  on public.email_outbox (status, scheduled_for);
create index if not exists email_outbox_batch on public.email_outbox (batch_id);

alter table public.email_outbox enable row level security;
-- Service-role only, like email_sends. Admin pages read via supabaseAdmin
-- behind authorizeAdmin(); the dispatcher writes via service role.
