# Deploying Accqui TalentOS to Netlify

The app deploys to **Netlify** as a Next.js 15 (App Router) project. The
`netlify.toml` in the repo root tells Netlify to use the
`@netlify/plugin-nextjs` adapter — that adapter is what makes server
components, server actions, route handlers and the dynamic OG image work on
Netlify's runtime. Without it, deploys fall back to publish dir `.` and fail.

| | |
|---|---|
| **Site ID** | `8fce58ac-544d-4e6c-bc58-5baaf3e6cd6c` |
| **Production URL** | <https://accqui.com> |
| **Framework** | Next.js 16 (App Router), React 19 |
| **Node** | 22 (pinned in `netlify.toml`) |
| **Build command** | `npm run build` (from `netlify.toml`) |
| **Publish dir** | `.next` (from `netlify.toml`) |
| **Build plugin** | `@netlify/plugin-nextjs` |

## 1. Connect the repo (one-time)

1. Go to <https://app.netlify.com/start>
2. Import **nojendraola/accqui-talentos** (authorise the Netlify GitHub app if
   asked).
3. Netlify reads `netlify.toml` for the build command, publish dir, Node
   version, and the Next.js plugin — leave the detected settings as-is.
4. **Before the first deploy**, add the Environment Variables below.

## 2. Environment variables

Add these in Netlify → Site configuration → Environment variables (scope:
Production + Deploy previews). Copy the values from your local `.env.local`
(never commit them).

| Name | Notes |
|---|---|
| `NEXT_PUBLIC_SITE_URL` | the deployed URL, e.g. `https://accqui.com` |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://kslhjgbvivxtgbeikpsr.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_…` (safe to expose) |
| `REWARDS_API_BASE_URL` | server-only exact Rewards API origin; use the staging Cloud Run URL for deploy previews |
| `REWARDS_VISIT_CHECKIN_ENABLED` | server-only member check-in switch; exact `true` enables the form, otherwise off; the API independently requires `visits` in its Supabase write allow-list |
| `SUPABASE_SERVICE_ROLE_KEY` | secret — server only |
| `REWARDS_PARTNER_INVITATIONS_ENABLED` | server-only acceptance switch; exact `true` enables, otherwise off |
| `REWARDS_PARTNER_PROVISIONING_ENABLED` | server-only admin creation switch; exact `true` enables, otherwise off; disabling it does not disable revocation |
| `REWARDS_PARTNER_INVITE_PEPPER` | secret — server only, at least 32 characters; rotation invalidates pending invitation links |
| `RESEND_API_KEY` | secret — email |
| `ANTHROPIC_API_KEY` | secret — AI review |
| `RESEND_FROM_EMAIL` | `Accqui <hello@mail.accqui.com>` — the VERIFIED sending subdomain (confirmed 19 Sep 2026). Must be set: the code default is `hello@accqui.com`, the apex, which is not verified |
| `CAL_API_KEY` | secret — interviews (optional) |
| `CAL_EVENT_TYPE_ID` | optional |
| `CAL_BOOKING_URL` | optional — your public cal.com booking link; enables self-serve booking on /book |

For the Rewards identity rollout, keep deploy-preview values scoped to the
Accqui Product Staging Supabase project. Do not replace the production website
project globally. The Rewards API must accept the same project origin, and its
Supabase write-capability list remains empty until staged reconciliation passes.
Keep both partner invitation switches false until the API and Supabase migrations,
service-role-only RPC grants, exact dual-store fixtures, revocation and rollback
have passed in staging. Apply the administrator migration before deploying or
enabling its endpoints because it closes authenticated profile-role escalation.
Keep `REWARDS_VISIT_CHECKIN_ENABLED` false until one-use code expiry, replay,
cross-member isolation, ledger reconciliation and rollback pass against staging.

## 3. Deploy

Every push to `main` triggers a production deploy automatically (Netlify's
GitHub integration). To deploy manually, use the CLI in §7, or trigger a
build hook (Netlify → Site configuration → Build & deploy → Build hooks).

## 4. Custom domains

In Netlify → Domain management, `accqui.com` is the production domain. Add the
DNS records Netlify shows you at your DNS provider (GoDaddy) if not already
pointed.

## 5. Supabase Auth config (REQUIRED for /portal + /admin login)

Supabase → [Auth → URL Configuration](https://supabase.com/dashboard/project/kslhjgbvivxtgbeikpsr/auth/url-configuration):
- **Site URL:** the deployed URL (and `http://localhost:3000` for local dev)
- **Redirect URLs — add:**
  - `http://localhost:3000/auth/callback`
  - `https://accqui.com/auth/callback`

Without this, magic-link sign-in (portal + admin) will reject the redirect.

## 6. After first deploy

- Sign in once at `/portal` with `ola@accqui.com` or `nojendraola@gmail.com` —
  both are auto-elevated to super_admin, so you can reach `/admin`.
- `RESEND_FROM_EMAIL` must be an address on the verified sending subdomain,
  `mail.accqui.com` (Resend → Domains, confirmed 19 September 2026). Leaving it
  unset falls back to `hello@accqui.com` on the apex domain, which is not
  verified and will be rejected. Replies route to the monitored
  `hello@accqui.com` mailbox regardless.

## 7. CLI alternative

```sh
npm i -g netlify-cli
cd ~/Projects/accqui-talentos
netlify link --id 8fce58ac-544d-4e6c-bc58-5baaf3e6cd6c   # link this folder to the site
netlify deploy            # deploy a draft/preview
netlify deploy --prod     # production deploy
```

You'll still set env vars via the dashboard or `netlify env:set NAME value`.

---

> The marketing site at `accqui.com` and this app share the domain via Netlify
> routing. Supabase project `kslhjgbvivxtgbeikpsr` backs auth, applicants, and
> portal data.
