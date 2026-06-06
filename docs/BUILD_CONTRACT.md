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
