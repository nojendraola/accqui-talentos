-- Admin-offered interview slots.
--
-- An admin proposes a few times on an interview; the candidate picks one on
-- /book/<interviewId>, which sets interviews.scheduled_at directly and advances
-- the applicant to 'interview_booked' (removing the manual-confirm transcription
-- step). The Cal.com link stays as the fallback when no slots are offered.
--
-- offered_slots is a JSON array of objects:
--   [{ "start": "<ISO8601 timestamptz>", "durationMinutes": <int> }, ...]
-- Validation (slot membership, shape) lives in app code; this is plain storage.

alter table public.interviews
  add column if not exists offered_slots jsonb;
