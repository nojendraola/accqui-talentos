# Web sign-in on Firebase Authentication, behind Firebase Hosting

Status: **proposed**, 26 September 2026. Nothing in this document is deployed.
Decision owner: Accqui owner (proposes ACC-018 in `docs/DECISIONS.md`, superseding the first half of ACC-010).

## Why

1. **No sign-in has persisted through accqui.com since the move to Firebase Hosting on 16 September 2026.**
   - accqui.com resolves to Firebase Hosting, which rewrites every request to Cloud Run `accqui-web-production`.
   - Firebase Hosting forwards only one cookie to Cloud Run, the one named exactly `__session`, and drops all others.
   - The web app keeps its Supabase session in `sb-<ref>-auth-token` (chunked as `.0`, `.1` when large) plus `sb-<ref>-auth-token-code-verifier` for Google's PKCE flow. None of these reach the app.
   - Evidence from 26 September:
     - Google sign-in returns to `/auth/callback`, the code exchange fails, and the user lands on `/auth/signin?error=auth`.
     - Password sign-in succeeds at Supabase, but the next request arrives signed out.
     - No signed-in `/admin` or `/offers-desk` page has been served through accqui.com since 16 September. The only successes were on the Cloud Run address.
2. **Email sign-up is broken.** Supabase's confirmation email is rejected by Resend with `550 The accqui.com domain is not verified`, and Supabase then cancels the sign-up. The app's own Resend sends are unaffected.
3. **Owner decision (26 September): keep Firebase Hosting, and move web sign-in to Firebase Authentication (Identity Platform).**
   - This replaces the load-balancer plan (serving accqui.com straight from Cloud Run).
   - It also replaces any attempt to pack Supabase's cookies into `__session`. That route fails because Google sessions exceed a single 4 KB cookie, and the PKCE verifier needs a second cookie.

**Stopgap until then:** sign-in at the Cloud Run address `https://accqui-web-production-piczaj4d5q-nw.a.run.app`, where cookies are not stripped. PR #133 made Google sign-in complete there. It is temporary, and removed in phase 4.

## Target design

| Concern | Design |
| --- | --- |
| **User pool** | A new Identity Platform **production tenant** for the main surface, following the careers/rewards isolation design. Do not reuse `Accqui-Staging-fwi9x`. A separate tenant keeps web users apart from existing Firebase mobile identities; linking the two stays an explicit, verified bridge (ACC-010), never an email match. |
| **Providers** | Email and password, and Google. Google uses Google Identity Services with a **new OAuth client** whose authorised JavaScript origins are `https://accqui.com` and, during the transition, the Cloud Run address. |
| **Browser sign-in** | Already built: `src/lib/auth/identity-platform-browser.ts` calls Identity Toolkit REST (`accounts:signInWithPassword`, `accounts:signInWithIdp`) with the tenant's browser API key. It has no Firebase SDK redirect handler, so it has no `authDomain` dependency. If the SDK is ever added, Firebase Hosting serves `/__/auth/*` itself, before rewrites. |
| **Server session** | Already built: `createIdentityPlatformSession()` mints an 8-hour Identity Platform session cookie with the Admin SDK on the runtime identity. **Change:** on the main surface in production the cookie must be named exactly `__session`, not `__Host-accqui_identity_session`. It is HttpOnly, Secure, SameSite=Lax and Path=/, and has no `__Host-` prefix because Firebase requires the exact name. It is a single signed JWT of about 1–1.5 KB, so it never chunks. Firebase adds `__session` to its CDN cache key, so cached pages never cross users. |
| **CSRF** | **Change:** `canCreateIdentityPlatformSession()` currently double-submits a separate CSRF cookie against an `x-csrf-token` header. That cookie will never reach the app behind Firebase. Replace it with the Origin and `Sec-Fetch-Site` checks already in `hasAllowedIdentityPlatformOrigin()`. The session endpoint also requires a fresh Identity Platform ID token (recent sign-in ≤ 5 minutes, already enforced). Server Actions keep Next.js's Origin check. |
| **Emails** | Identity Platform sends verification and password-reset emails itself, with templates and an action URL on accqui.com. This removes the dependency on Supabase's SMTP settings. The app's Resend sending is unchanged. |
| **User identity in the app** | `currentBrowserIdentity()` is already provider-neutral: it returns `userId` and `verifiedEmail` from either provider. Imported users keep their **existing UID** (their Supabase `auth.users.id`), so every table keyed by user id keeps working unchanged. |

## The real size: data access that needs a Supabase session

Today, pages and actions read data as the signed-in Supabase user, so row-level security (RLS) with `auth.uid()` decides what they see. After the switch there is no Supabase session. Counted on `main` at `2b13be9`:

- **42 files** call `supabaseServer()`, the cookie-session client.
  - **23 of them read tables, storage or RPCs through it**: the admin pages (applications, interviews, community, contributors, ambassadors, intelligence, bugs, dashboard), `api/candidate/feedback`, `api/record/pdf`, `join/apply/draft-actions`, the partner invitation and portal actions, `portal/data/actions`, the `record` actions and photo actions, `lib/auth/actor.ts`, `lib/rewards/account-deletion.ts` and `lib/rewards/partner-access.ts`.
  - The rest use it only for `auth.getUser()`, sign-in or sign-out.
- **8 browser components** use `supabaseBrowser()`: `join/MediaCapture`, `join/UploadField`, `portal/HashSessionHandler`, `property/LiveCamera`, `property/LiveVideoWalkthrough`, `record/PhotoUploader`, `record/RecordBuilder` and `waitlist/ReviewPhotoUploader`.
- `src/proxy.ts` refreshes the Supabase session on every request. In Identity Platform mode it already returns early.

**Decision needed: how those reads are authorised.**
- **(b) Recommended: service role plus an explicit in-code check keyed on `currentBrowserIdentity().userId`.**
  - This is how every write already works (see AGENTS.md, "Writes"), and it removes the dependency on Supabase sessions entirely.
  - Browser uploads move to server-minted signed upload URLs, which the Move-In capture paths already use.
  - Each read gets an ownership or role check with a unit test. A missed check is the main risk, so this is migrated one feature at a time, with review.
- **(a) Supabase trusts a server-minted JWT carrying `sub = uid` and `role = authenticated`,** so RLS keeps working unchanged.
  - Firebase *session cookies* are not ID tokens: a different issuer, and Supabase's Firebase third-party integration does not accept them. So the server would have to sign Supabase JWTs itself with Supabase's signing key.
  - Less code to move, but it keeps two identity systems coupled, puts a token-signing key in the web runtime, and ties the web to Supabase Auth's token format.

Dual mode (Identity Platform plus a mirrored Supabase session) is **ruled out**: its Supabase cookie hits the same Firebase wall.

## Moving the 307 accounts

- Import each Supabase `auth.users` row into the new tenant **with the same UID**, as `browserIdentityIdsMatch()` already assumes. Carry the email, the email-verified flag, and the **bcrypt password hash** (Identity Platform imports `BCRYPT`; Supabase stores `$2a$10$…`). For Google-linked users (`auth.identities.provider = 'google'`), add `providerUserInfo` for `google.com` with the Google subject id.
- **Password hashes are sensitive.** The export needs the owner's explicit approval, and it streams directly from the database into the import call. Never print it, never write it to the repository or the scratchpad, and never leave a file behind. Verify it by counts: users, verified users, users with a password, and Google links.
- Rehearse on staging with synthetic accounts first, then with a production copy in a throwaway tenant, before the real import.

## Phases and acceptance gates

**Phase 0: owner setup.** No traffic changes. These commands are blocked for the agent until the owner runs or allows them.
1. Create the production tenant (main surface) and enable the email/password and Google providers.
2. Create the Google OAuth client, with the authorised origins above.
3. Add authorised domains: `accqui.com`, plus the Cloud Run address during the transition.
4. Grant the web runtime service account permission to create and verify session cookies, on this tenant only.
5. Add secrets: the tenant browser API key, the tenant id and the GIS client id.
6. Choose the email sender and the templates for Identity Platform.

**Phase 1: code, deployed dark behind the existing flags** (`ACCQUI_BROWSER_IDENTITY_MODE`, `ACCQUI_IDENTITY_PLATFORM_SERVER_SESSIONS_ENABLED`).
- A `__session` cookie name for the main surface.
- CSRF without a second cookie.
- Data access migrated as decided above, one feature at a time, with tests.
- Uploads moved to signed URLs.
- `HashSessionHandler` retired, or replaced with the Identity Platform email-action flow.
- **Gate:** the unit tests plus a Playwright journey on a preview behind Firebase Hosting (a Firebase preview channel pinned to a Cloud Run tag) covering:
  - sign-up with a verification email;
  - password sign-in;
  - Google sign-in;
  - password reset;
  - admin;
  - the offers desk;
  - vouchers matched by verified email;
  - Move-In record upload;
  - sign-out.

**Phase 2: import.** Staging rehearsal, then production.
- **Gate:** the counts reconcile, and a sample of real owner and staff accounts sign in with their existing passwords and with Google.

**Phase 3: switch.**
- Set the two flags on production and deploy.
- Anyone signed in on the Cloud Run address is signed out once. Nobody is signed in through accqui.com today, so no working session is lost.
- **Rollback:** unset the flags and route traffic back to the previous revision. The Supabase accounts are untouched until phase 4.

**Phase 4: clean-up**, after two weeks stable.
- Remove `PRODUCTION_DIRECT_ORIGIN` (PR #133) and the Supabase auth dependencies.
- Decide whether Supabase `auth.users` becomes a read-only archive or is deleted, under the retention policy.

## Estimate

| Phase | Effort |
| --- | --- |
| Phase 0 | About an hour of owner console work |
| Phase 1 | 2–4 days, depending mostly on the data-access decision |
| Phase 2 | Half a day to a day |
| Phase 3 | An hour, plus monitoring |

## Out of scope

- Events booking sign-in, which uses its own staff and buyer sessions.
- The careers and rewards surfaces, which have their own tenants in the isolation design.
- Firebase mobile identities: linking stays an explicit, verified bridge.
