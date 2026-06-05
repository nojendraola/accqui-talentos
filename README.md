# Accqui TalentOS

The internal operating system for everyone building Accqui with us — applicants,
contributors, beta testers, ambassadors, and the community.

Spec: `Accqui_TalentOS_PRD_v1` + Volumes 1–6 (in iCloud).

## Stack

- **Next.js 15** (App Router, TypeScript, React 19, Turbopack)
- **Tailwind v4** (config-less, CSS variables in `globals.css`)
- **Supabase** (`Accqui_hiring` project: auth, Postgres, Storage)
- **Anthropic Claude** — AI review engine (Phase 1E)
- **Resend** — transactional email (Phase 1B onwards)
- **Cal.com** — interview scheduling (Phase 1F)
- **Vercel** — hosting

## Two visual identities

Switch via `data-brand` on a wrapper element. Defaults to `mission`.

| Brand | Used by | Palette | Type |
|---|---|---|---|
| `mission` | `/join`, `/portal` (public) | Paper · Ink · Ochre · Rust | DM Serif Display + Inter |
| `admin` | `/admin` (internal) | Navy · Cream · Gold | Inter |

All tokens defined in `src/app/globals.css`.

## Build roadmap

```
 0  Foundations              ✅ DONE (this commit)
1A  Database schema          ✅ DONE
1B  Public Join + applicant portal
1C  Admin dashboard + pipeline
1D  AI review engine (Claude)
1E  Interview system (Cal.com)
 2  Community + Beta + Research
3+  Contributors, Ambassadors, Intelligence dashboards
```

## Setup

```sh
# 1. Install
npm install

# 2. Fill in .env.local — at minimum:
#    SUPABASE_SERVICE_ROLE_KEY (for admin server actions)
#    Other keys (Anthropic, Resend, Cal.com) added as we wire each phase.

# 3. Dev server
npm run dev
```

App runs at <http://localhost:3000>.

## Database

Schema lives in the `Accqui_hiring` Supabase project (ID `kslhjgbvivxtgbeikpsr`).

Tables:
- `profiles` · `applicants` · `candidate_answers` · `uploads` · `candidate_scores`
- `interviews` · `beta_testers` · `contributors` · `ambassadors`
- `research_responses` · `feature_requests` · `notifications` · `audit_logs`
- `waitlist` (kept from marketing-site signups)

All tables have RLS enabled. Anon can INSERT into `applicants`, `candidate_answers`,
`uploads`, `beta_testers`, `research_responses`, `feature_requests`, `waitlist`.
Admins read everything via the `is_admin()` SECURITY DEFINER function.

Regenerate TypeScript types with the Supabase MCP tool (or `supabase gen types`)
and overwrite `src/lib/supabase/types.ts`.

## Project layout

```
src/
  app/                 Next.js App Router (routes live here)
    layout.tsx         Root layout, fonts, mission brand by default
    page.tsx           / — placeholder landing
    globals.css        Brand tokens (mission + admin)
  lib/
    supabase/
      client.ts        Browser client (anon key)
      server.ts        Server Component client (anon key + cookies)
      admin.ts         Server-only admin client (service-role, bypasses RLS)
      types.ts         Auto-generated Database type
  middleware.ts        Refreshes Supabase auth cookies on every request
```

## Notes for future contributors

- Next.js 15 ≠ Next.js 14. See `AGENTS.md` for the warning.
- `cookies()` and `headers()` are async in Next 15.
- Always use the right Supabase client: `client` (browser), `server`
  (RSC/route handlers), `admin` (only when bypassing RLS).
