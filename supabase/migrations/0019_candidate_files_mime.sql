-- 0019_candidate_files_mime.sql
--
-- Widen the `candidate-files` storage bucket to accept Microsoft Word documents
-- (.doc / .docx) in addition to PDF and images.
--
-- Why: applicants overwhelmingly submit CVs as Word files. The client validator
-- (src/lib/constants/uploads.ts) now allows them, but Supabase Storage ALSO
-- enforces the bucket's allowed_mime_types on every upload — so without this the
-- storage PUT rejects a Word CV with a 400 even though the browser accepted it.
-- This must land BEFORE (or together with) the matching client deploy.
--
-- Idempotent: sets the full allowlist outright, so re-running is a no-op.
update storage.buckets
set allowed_mime_types = array[
  'application/pdf',
  'application/msword',                                                       -- .doc
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',  -- .docx
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/heic'
]
where id = 'candidate-files';
