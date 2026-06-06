# Deploying Accqui TalentOS to Vercel

The app is a standard Next.js 15 project — Vercel auto-detects everything.

## 1. Connect the repo (one-time)

1. Go to <https://vercel.com/new>
2. Import **nojendraola/accqui-talentos** (authorise the Vercel GitHub app if asked)
3. Framework preset: **Next.js** (auto-detected). Leave build/output settings default.
4. **Before clicking Deploy**, add the Environment Variables below.

## 2. Environment variables

Add these in Vercel → Project → Settings → Environment Variables (Production +
Preview). Copy the values from your local `.env.local` (never commit them).

| Name | Notes |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://kslhjgbvivxtgbeikpsr.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_…` (safe to expose) |
| `SUPABASE_SERVICE_ROLE_KEY` | secret — server only |
| `ANTHROPIC_API_KEY` | secret — AI review |
| `RESEND_API_KEY` | secret — email |
| `RESEND_FROM_EMAIL` | `Accqui <onboarding@resend.dev>` until accqui.com is verified in Resend |
| `CAL_API_KEY` | secret — interviews |
| `CAL_EVENT_TYPE_ID` | optional |
| `CAL_BOOKING_URL` | optional — your public cal.com booking link; enables self-serve booking on /book |
| `NEXT_PUBLIC_SITE_URL` | set to the deployed URL, e.g. `https://join.accqui.com` |

## 3. Deploy

Click **Deploy**. ~2 minutes later you get a `*.vercel.app` URL.

## 4. Custom domains (optional)

In Vercel → Settings → Domains, add:
- `join.accqui.com` → the public app (landing, /join, /portal, /feedback, /beta)
- `admin.accqui.com` → optional alias (the /admin routes work on any host)

Add the CNAME records Vercel shows you at your DNS provider (GoDaddy).
The marketing site at `accqui.com` is a separate Netlify deploy — unaffected.

## 5. Supabase Auth config (REQUIRED for /portal + /admin login)

Supabase → [Auth → URL Configuration](https://supabase.com/dashboard/project/kslhjgbvivxtgbeikpsr/auth/url-configuration):
- **Site URL:** your deployed URL (and `http://localhost:3000` for local dev)
- **Redirect URLs — add:**
  - `http://localhost:3000/auth/callback`
  - `https://join.accqui.com/auth/callback` (or your vercel.app URL + `/auth/callback`)

Without this, magic-link sign-in (portal + admin) will reject the redirect.

## 6. After first deploy

- Sign in once at `/portal` with `ola@accqui.com` or `nojendraola@gmail.com` —
  both are auto-elevated to super_admin, so you can reach `/admin`.
- Set `RESEND_FROM_EMAIL` to a verified domain address once accqui.com is
  verified in Resend (Resend → Domains).

## CLI alternative

```sh
npm i -g vercel
cd ~/Projects/accqui-talentos
vercel        # interactive: links the project, first deploy (preview)
vercel --prod # production deploy
```
You'll still add the env vars (via the dashboard or `vercel env add`).
