-- Phase 3 follow-ups for email templates:
--   1. Per-template enable/disable toggle (skip-send flag)
--   2. (Audit log uses the existing public.audit_logs table — no schema change
--      needed there; we just write rows to it from /admin/email-templates
--      server actions.)
--
-- Idempotent — safe to re-run.

alter table public.email_template_overrides
  add column if not exists disabled boolean not null default false;

comment on column public.email_template_overrides.disabled is
  'When true, the send() helper in resend.ts SKIPS this template (logs a warn-level message). Useful for pausing a flow without redeploying.';
