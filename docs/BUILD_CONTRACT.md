# TalentOS Build Contract (read this first)

You are building one feature of the Accqui TalentOS app. Multiple agents are
working in parallel on **distinct file paths**. Follow this contract exactly so
everything integrates cleanly.

## HARD RULES (do not violate)

1. **Do NOT run** `npm install`, `npm run build`, `npm run dev`, or any
   Supabase migration. Dependencies are already installed. The orchestrator
   verifies the build centrally. You may run `npx tsc --noEmit` to check your
   own types, but nothing that mutates package.json or the database.
2. **Only create/edit the files listed in your task.** Do not touch
   `src/components/join/ApplicationWizard.tsx`, `package.json`,
   `src/app/layout.tsx`, `src/app/globals.css`, or any other agent's files.
3. **Do not invent new dependencies.** Use only what's installed:
   next@15, react@19, @supabase/supabase-js, @supabase/ssr, resend,
   @anthropic-ai/sdk. No UI libraries (no shadcn, no MUI) — hand-roll with
   Tailwind v4 utility classes + the CSS variables below.

## Next.js 15 gotchas (this is NOT Next 14)

- `cookies()` and `headers()` from `next/headers` are **async** — `await` them.
- Route handlers: `export async function GET/POST(req: Request)`.
- Server Components are the default. Add `"use client"` only to files that use
  hooks/state/browser APIs.
- Params in pages are async: `{ params }: { params: Promise<{ id: string }> }`,
  then `const { id } = await params`.
- Use `next/link` for internal links, `next/navigation` (`redirect`,
  `useRouter`) appropriately (redirect in server, useRouter in client).

## Supabase clients (already built — import, don't recreate)

- `import { supabaseBrowser } from "@/lib/supabase/client"` — client components.
- `import { supabaseServer } from "@/lib/supabase/server"` — Server Components /
  Route Handlers / Server Actions (respects the user session via cookies).
  It is **async**: `const supabase = await supabaseServer()`.
- `import { supabaseAdmin } from "@/lib/supabase/admin"` — server-only, bypasses
  RLS. Use ONLY where access is already gated by verified admin role.
- Generated DB types: `import type { Database } from "@/lib/supabase/types"`.

Project: `Accqui_hiring`, URL `https://kslhjgbvivxtgbeikpsr.supabase.co`,
publishable key `sb_publishable_AIldYkNur4gqtDTiPUwgmw_WPP8rIO5` (already in
`.env.local` as NEXT_PUBLIC_SUPABASE_*; never hardcode in components, read from
the client utilities).

## Brand / design tokens

Two themes via `data-brand` on a wrapper. Public routes (`/join`, `/portal`)
default to **mission**. Admin routes (`/admin`) must wrap their tree in
`<div data-brand="admin">` (or set it in the admin layout's root element).

**Mission palette (CSS vars, already defined globally):**
- `--brand-paper` #F4EFE2 · `--brand-paper-2` #E8E0CC · `--brand-cream` #FBF8EF
- `--brand-ink` #1C160E · `--brand-gray` #5C5343
- `--brand-forest` #2D4A2B · `--brand-ochre` #C49A4C · `--brand-rust` #A8472C
- Fonts: `var(--font-dm-serif)` for display headings, Inter (default) for body.
- Mission is **hard-edged** (no border radius), uses 2–3px solid ink borders,
  uppercase tracked labels, DM Serif Display headlines with italic accents in rust/ochre.

**Admin palette (set under `data-brand="admin"`):**
- `--brand-navy` #0C2348 · `--brand-gold` #C9A55A · `--brand-cream-admin` #F5F1EA
- Admin is **rounded** (radius 8/12/16/24), Inter throughout, calmer/premium —
  think Linear/Notion. Sidebar nav + content area.

Reference the existing Mission components for exact styling conventions:
- `src/app/page.tsx` + `src/app/marketing.css` (the landing)
- `src/components/join/Step1BasicInfo.tsx` (form styling)
- `src/components/join/fields.tsx` (field primitives — REUSE THESE)

## Step contract (Steps 2–6 only)

Each step is a client component with this exact signature:

```tsx
import type { StepProps } from "./types";
export function StepNName(props: StepProps) { ... }
```

`StepProps` (in `src/components/join/types.ts`):
- `applicantId: string`
- `answers: AnswerMap` (Record<string,string>)
- `setAnswer: (key: string, value: string) => void`  — autosaves (debounced)
- `onNext: () => void` · `onBack: () => void`
- `saving: SaveStatus`

Compose the UI with the **StepShell** wrapper and field primitives from
`src/components/join/fields.tsx`:
- `StepShell` (header + footer nav; props: stepNumber, totalSteps=6, title,
  subtitle?, saving, onBack, onNext, nextLabel?, canGoBack?, children)
- `Field` (label/helper/error wrapper)
- `TextInput`, `TextAreaField`, `YesNoField`, `SingleSelectField`,
  `MultiSelectField` (all take `value: string` + `onChange: (v:string)=>void`;
  MultiSelect/array answers serialise via `readArray`/`writeArray` from types.ts)

Read each answer via `props.answers[questionKey] ?? ""` and write via
`props.setAnswer(questionKey, value)`. Question keys + prompts for the
research steps are defined in `src/lib/constants/research-questions.ts` —
import and map over them; do not hardcode question text that already lives there.

Validation: do it inside the step before calling `onNext()`. Keep it gentle
(only block on genuinely required questions). Show inline errors via `Field`'s
`error` prop.

## Database tables you may read/write (all RLS-enabled)

- `applicants` (the draft row; columns incl. role_interests text[], consent_*,
  status, draft, submitted_at, data_retention_until, gdpr_consent_at)
- `candidate_answers` (applicant_id, step, question_key, answer) — Steps 2–6
- `research_responses` (applicant_id, category, question_key, answer, consent)
- `uploads` (applicant_id, user_id, kind, bucket, path, filename, mime_type, size_bytes)
- `beta_testers` (email, full_name, level, ...)
- `candidate_scores` (AI review output)
- `interviews`, `notifications`, `audit_logs`, `profiles`

Storage buckets (private): `candidate-files` (25MB; pdf/png/jpeg/webp/heic),
`audio-submissions` (50MB; webm/mpeg/wav/mp4/ogg),
`video-submissions` (200MB; webm/mp4/quicktime/x-matroska). Upload limits
mirrored in `src/lib/constants/uploads.ts`. Storage RLS requires the object
path to start with the auth user's id folder (`auth.uid()/...`) — but the
public application flow is anonymous (no auth yet). For the anonymous draft
flow, store uploads under the **applicant id** folder and record rows in
`uploads`; the storage policies currently require an authed folder, so for the
anonymous MVP, upload via a server action using `supabaseAdmin()` (service role)
that writes to `applicant-uploads/<applicantId>/<filename>` — note this in a
comment so the orchestrator can reconcile the bucket policy.

## Write pattern (IMPORTANT — updated)

The Supabase MCP is currently unavailable, so **no new tables/columns/enums
can be created** — build ONLY on the existing schema listed above.

For any write to an RLS-protected table from a public/anonymous context,
follow the established pattern: **write via a server action using
`supabaseAdmin()` (service role), with server-side validation**, rather than
writing from the browser with the anon client. See
`src/app/join/apply/draft-actions.ts` for the reference implementation
(validate inputs, scope to allowed rows, return `{ ok, error? }`). Browser
code calls the server action. This is more secure and avoids needing new
anon RLS policies (which we can't add right now anyway).

Admin reads use `supabaseServer()` (RLS admin policies via is_admin() allow
admins to read everything). Admin writes use a server action that re-verifies
admin role before using `supabaseAdmin()`.

## Style of code

- TypeScript strict. No `any` unless unavoidable (justify with a comment).
- Server Actions in a `"use server"` file (`actions.ts`) co-located with the route.
- Keep components focused and readable. Comment non-obvious decisions.
- Match the existing voice in copy: calm, considered, human, British spelling,
  no corporate/HR jargon (Volume 6 microcopy principle).
- Accessibility: labelled inputs, focus states, `aria-*` where useful,
  respects reduced motion (global CSS already handles the media query).

When done, briefly list every file you created/edited and any integration notes
the orchestrator needs (e.g. "ApplicationWizard must import Step2AboutYou and
render it for step===2").

---

# ADDENDUM — Voice + Interview Intelligence + Candidate Feedback (this wave)

This wave adds: voice‑to‑text on application answers, interview transcripts +
AI summaries + scorecards, an admin‑approved candidate‑feedback engine with a
safety gate, a portal feedback view, a Notion transcript import, and an
interview‑intelligence dashboard. The points below SUPERSEDE the older notes
where they conflict.

## Schema is NOW migrated (supersedes "no new tables")

`supabase/migrations/0003_voice_interview_feedback.sql` is written and
`src/lib/supabase/types.ts` is **already hand‑synced** to match. You MAY use the
new tables/columns below. **Do NOT write further migrations or edit types.ts.**
If you need a column that doesn't exist, STOP and tell the orchestrator.

- `candidate_answers` new cols: `input_method` ('typed'|'voice'|'mixed', default
  'typed'), `transcript_confidence`, `voice_provider`, `audio_file_id`,
  `edited_after_transcription`, `original_transcript`, `voice_consent_given`,
  `voice_consent_at`, `audio_storage_consent_given`, `audio_storage_consent_at`.
  `answer` stays the canonical saved text.
- `interviews` new cols: `transcript_text`, `transcript_source`
  ('manual_paste'|'file_upload'|'notion'|'meeting_integration'),
  `transcript_file_id`, `notion_source_url`, `ai_summary`, `ai_strengths`(jsonb),
  `ai_weaknesses`(jsonb), `ai_risk_flags`(jsonb), `ai_recommended_next_step`,
  `ai_suggested_follow_up_questions`(jsonb), `ai_interview_score`,
  `interviewer_notes`, `reviewed_by`, `reviewed_at`,
  `interview_recording_consent`, `interview_transcript_consent`,
  `feedback_processing_consent`, `consent_timestamp`, `feedback_generated`,
  `feedback_sent`, `feedback_report_id`.
- New tables (see types.ts for exact shapes): `candidate_audio_submissions`,
  `interview_scorecards`, `candidate_feedback_reports`.
- New PRIVATE buckets: `candidate-audio`, `candidate-interview-transcripts`,
  `candidate-interview-files`.

## Roles (binary in DB → spec's 4 tiers)

DB `profiles.role` is `admin` | `super_admin` (+ non‑admin roles). Map: Founder &
Super Admin → `super_admin`; Admin & Hiring Admin → `admin`.

Use the shared guard module **`@/lib/admin/guards`** (provided by orchestrator):
```ts
import { authorizeAdmin, authorizeSuperAdmin } from "@/lib/admin/guards";
// In a route handler:
const auth = await authorizeAdmin();           // admin OR super_admin
if (!auth.ok) return Response.json({ error: auth.error }, { status: auth.status });
const { userId, email, role } = auth.ctx;
```
- generate summary / edit feedback / save transcript / scorecard / decision → `authorizeAdmin`.
- **feedback APPROVE and SEND → `authorizeSuperAdmin` ONLY.**

## Shared libs (provided by the orchestrator — import, don't recreate)

```ts
// @/lib/audit
logAudit({ action, entityType, entityId?, actorId?, actorEmail?,
           applicantId?, interviewId?, metadata? }): Promise<void>  // best-effort

// @/lib/ai/interview-summary  (INTERNAL/admin only — never shown to candidates)
interface InterviewSummaryResult { summary; strengths[]; weaknesses[];
  risk_flags[]; recommended_next_step; suggested_follow_up_questions[]; score /*0-100*/ }
summariseInterview(input): Promise<{ result; model; promptTokens; completionTokens }>

// @/lib/ai/candidate-feedback  (CANDIDATE-facing — safe, constructive)
interface CandidateFeedbackResult { feedback_summary; thank_you_message;
  what_went_well[]; strengths[]; improvement_areas[]; role_specific_feedback;
  communication_feedback; suggested_next_steps[]; recommended_learning_areas[];
  recommended_resources[]; future_fit_note; encouragement; email_version }
generateCandidateFeedback(input): Promise<{ result; model; promptTokens; completionTokens }>

// @/lib/ai/feedback-safety  (the guardrail — must pass before send)
interface SafetyResult { safe: boolean; issues[]; flagged_phrases[]; suggested_rewrites[] }
validateCandidateFeedback(text): Promise<SafetyResult>

// @/lib/voice/voiceTranscriptionService  (client-safe orchestrator + providers)
// @/lib/transcripts/transcriptImportService  (server: manual | file | notion)

// @/lib/email/resend  (env-gated no-op without RESEND_API_KEY)
sendCandidateInterviewFeedback(to, fullName, roleAppliedFor, sections): Promise<void>
```

## Zod is now installed (zod@4) — REQUIRED for new API routes

Validate every new route's JSON/FormData input with zod:
```ts
import { z } from "zod";
const Body = z.object({ interviewId: z.string().uuid(), transcript: z.string().min(1) });
const parsed = Body.safeParse(await req.json());
if (!parsed.success) return Response.json({ error: "Invalid input." }, { status: 400 });
```

## New env vars (all optional; browser‑speech needs none)

`WISPR_API_KEY`, `WISPR_API_URL`, `VOICE_TRANSCRIPTION_PROVIDER` (default
`browser`), `VOICE_MAX_DURATION_SECONDS` (300), `VOICE_AUDIO_STORAGE_ENABLED`
(`false`), `NOTION_API_KEY` (transcript import). Read via `process.env.*` on the
server only. NEVER expose a secret to a client component.

## Audit action names to emit (spec 5.4)

Voice: `voice.consent_given`, `voice.transcription_requested`,
`voice.transcription_completed`, `voice.transcription_failed`,
`voice.answer_saved`, `voice.audio_deleted`.
Interview: `interview.transcript_saved`, `interview.ai_summary_generated`,
`interview.scorecard_saved`, `interview.decision_changed`.
Feedback: `feedback.generated`, `feedback.edited`, `feedback.safety_checked`,
`feedback.approved`, `feedback.sent`, `feedback.blocked_by_safety`,
`feedback.viewed_by_candidate`.

## NON‑NEGOTIABLES (enforce server‑side, not just UI)

1. AI is **advisory only** — it never sets a final hiring decision, never
   auto‑accepts/rejects, and the internal summary is **never** shown to candidates.
2. Candidate feedback is **never auto‑sent**. A super_admin must APPROVE then
   SEND, and `safety_status` must be `'passed'` before send is allowed.
3. Voice is **optional** — typing is always available; never block on voice.
   Candidate can always edit the transcript before it saves.
4. Candidates never see: internal AI summaries, scorecards, admin/interviewer
   notes, risk flags, internal scores, or other‑candidate comparisons.
5. Secrets stay server‑side. Provider abstractions hide API keys behind routes.

## React lint: `react-hooks/set-state-in-effect` is ON and strict

NEVER call a `setState` directly in a `useEffect` body. Drive state from event
handlers; for external state use `useSyncExternalStore` (see
`src/components/CookieBanner.tsx`); for async work use an async IIFE inside the
effect that sets state in a callback (see `src/components/NotificationBell.tsx`).
`VoiceAnswerInput` must follow this — recording timers go in handlers with
cleanup, not raw effects.
