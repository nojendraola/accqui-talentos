# Web sign-in on Firebase Authentication, behind Firebase Hosting

Status: **accepted by the owner, in progress**, 26 September 2026. Phase 0 has partly started (see below); nothing is deployed and traffic is unchanged.
Decision owner: Accqui owner (proposes ACC-018 in `docs/DECISIONS.md`, superseding the first half of ACC-010).

## Why

1. **No sign-in has persisted through accqui.com since the move to Firebase Hosting on 16 September 2026.**
   - accqui.com resolves to Firebase Hosting, which rewrites every request to Cloud Run `accqui-web-production`.
   - Firebase Hosting forwards only one cookie to Cloud Run, the one named exactly `__session`, and drops all others.
   - The web app keeps its Supabase session in `sb-<ref>-auth-token` (chunked as `.0`, `.1` when large) plus `sb-<ref>-auth-token-code-verifier` for Google's PKCE flow. None of these reach the app.
   - **Proof (26 September).** The same expired Supabase session cookie was sent twice.
     - **Straight to Cloud Run:** the app saw it, failed to refresh it, and answered `Set-Cookie: sb-…-auth-token=; Max-Age=0`.
     - **Through accqui.com:** the app answered with no `Set-Cookie` at all, because the cookie never reached it.
   - **What people saw:** Google sign-in returned to `/auth/signin?error=auth`. Password sign-in succeeded at Supabase, but the next request arrived signed out.
   - **Caveat:** Cloud Run request logs show the Cloud Run hostname for requests proxied by Firebase too, so logs alone cannot tell accqui.com traffic from direct traffic.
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

## Owner decisions (26 September 2026, afternoon)

1. **Data access:** by the server itself, option (b). The service role plus an explicit in-code check keyed on the signed-in identity.
2. **Password hashes:** export approved, for the import only. Streamed, with no copies, and taken in Phase 2 immediately before cutover so the snapshot cannot drift.
3. **Setup commands:** the agent may run the Identity Platform setup.
4. **Emails:** Accqui-branded.

## Progress

**Phase 0, done 26 September**:
- **Tenant `Accqui-Web-kh3gz`** created in `accqui-rewards-production`:
  - email/password on;
  - email-link sign-in off;
  - **end-user sign-up and self-deletion disabled**, so only the server creates accounts (see the registry invariant below).
- **Server API key** `Accqui web sign-in (server)`, restricted to `identitytoolkit.googleapis.com`. Stored as the secret `accqui-web-identity-platform-server-key-production`, never printed.
- **Authorized domains:** `accqui-web-production-piczaj4d5q-nw.a.run.app` added at project level. Additive only; the existing five are unchanged.
- **Not touched:** the project-level sign-in settings, the project-level user, and the `Accqui-Staging-fwi9x` tenant.

**Phase 0, still open**:
- **Owner, console only (there is no API for it):** create a Google OAuth client, Web application type, with authorised JavaScript origins `https://accqui.com` and `https://accqui-web-production-piczaj4d5q-nw.a.run.app`. The client ID is public; the secret is not needed.
- **Deferred until the acceptance run, so no standing privilege is created early:** grant the runtime identity `accqui-web-production@accqui-rewards-production.iam.gserviceaccount.com`:
  - Firebase Authentication admin on the project, to create users and session cookies and to generate email action links;
  - Service Account Token Creator on itself, so `createCustomToken` can sign without a key;
  - Secret Accessor on the server key secret.

## Design changes found while starting

1. **Registry invariant.** Every web-tenant UID is a UUID that also exists in Supabase `auth.users`.
   - **Why:** 44 foreign keys reference `auth.users(id)` (`user_id`, `created_by`, `issued_by` and others), and the `on_auth_user_created` trigger creates each `profiles` row. Keeping `auth.users` as the user registry keeps all of them valid with **no schema change**.
   - **Imported users** keep their UUID.
   - **New users** are created by the server: first a Supabase registry row with a new UUID and no password, then the Identity Platform user with the same UID.
   - **Session creation fails closed** if a UID is not a UUID or has no registry row.
   - **`verifiedEmail` comes only from Identity Platform's `email_verified` claim.**
2. **Sign-in runs in server actions, not the browser.**
   - Password sign-in: `accounts:signInWithPassword` with the server key.
   - Google: the browser gets a Google ID token from Google Identity Services, and the server verifies it (`google-auth-library`, audience = the OAuth client ID). It then finds the user by Google subject, else links a **Google-verified** email to the existing user, else creates a new registry user. Finally it mints a custom token and exchanges it (`accounts:signInWithCustomToken`) for the ID token that `createSessionCookie` needs.
   - The response sets `__session`. Server Actions keep Next.js's Origin check, so there is **no CSRF cookie and no session endpoint**. The browser never needs an Identity Platform API key.
3. **Emails go through the app's working Resend path.** The Admin SDK generates the verification and password-reset action links, and the app sends them with new Accqui-branded templates in `EMAIL_TEMPLATES`. Identity Platform's own sender would be unbranded, and a custom SMTP sender would hit the same Resend-domain rejection as Supabase.
4. **The Rewards API. Owner chose option (i) on 26 September: the Rewards service also accepts Identity Platform tokens from the web tenant.**
   - **What already exists.** The Rewards service (repository `accqui-mobile`, `backend/src/runtime/auth.ts` on `main`) has a population-aware Identity Platform verifier, `createIdentityPlatformVerifier(projectId, tenantId)`, which refuses tokens from any other tenant. It sits beside the Supabase verifier, and each token is routed by its issuer.
   - **Requirements for the Rewards change** (a separate PR in `accqui-mobile`, with its own tests and staging acceptance; it is a financial service):
     - **R1. Member continuity.**
       - Web ledgers are keyed `supabase:<uuid>` (`memberSubjectRef`). A web-tenant identity must resolve to that same key, which the registry invariant makes safe because the UID is the Supabase UUID. Mobile Firebase UIDs stay unprefixed, and they are never UUIDs, so the two namespaces cannot collide.
       - A test must show the same member before and after the switch, and that a mobile token with the same subject resolves differently.
     - **R2. Web gating still applies.**
       - `requireSupabaseWriteCapability`, the web account-deletion gate and every `provider === 'supabase'` branch are web-account policy (ACC-014 kill switches). Web-tenant identities must be classified as web accounts, never as mobile Firebase ones.
       - The classification comes from the token's tenant, not from the provider name.
     - **R3. The real sign-in time.**
       - The web server holds a session cookie, not an ID token. To call Rewards it mints a custom token and exchanges it for a 1-hour ID token, cached per user for about 50 minutes.
       - That ID token's `auth_time` is the minting time, so the custom token carries the session's real `auth_time` as a developer claim. The Rewards service uses that claim, for web-tenant tokens only, in `assertRecentAuthentication`.
       - Email verification comes from the `email_verified` claim, which is required for mutations as today.
     - **R4. Two Identity Platform populations.** Mobile, which is project-level today, and the web tenant `Accqui-Web-kh3gz`. `IDENTITY_PLATFORM_TENANT_ID` is single-valued today, so this becomes explicit configuration and fails closed.
     - **R5. The gateway.** `src/lib/rewards/gateway.ts` sends the minted web-tenant ID token when `ACCQUI_BROWSER_IDENTITY_MODE=identity-platform`, and the Supabase access token otherwise. The Rewards service keeps accepting Supabase tokens until phase 4.
   - **The switch waits for this change** to be deployed to Rewards production and accepted on staging.

## Data-access inventory by query (26 September, from `main` at `2b13be9`)

**48 queries** run on the signed-in Supabase session (`supabaseServer()`), across 21 tables. 54 other queries in the same files already use the service role. Which read policies depend on identity (from `pg_policies`):

| Tables | Read policy | After the switch |
| --- | --- | --- |
| `applicants`, `candidate_answers`, `candidate_feedback_reports`, `interviews`, `uploads`, `ambassadors`, `beta_testers`, `bug_reports`, `contributors`, `profiles` | the owner (`auth.uid()`) **or** `is_admin()` | breaks: must move |
| `audit_logs`, `candidate_scores`, `interview_scorecards` | `is_admin()` only | breaks: must move |
| `move_in_records`, `move_in_rooms`, `move_in_photos` (frozen V1) | the owner via `move_in_records.user_id` | breaks: must move |
| `community_events`, `community_posts`, `feature_requests` | public (`true`) | unaffected |
| `email_sends`, `rewards_partner_access` | no read policy for signed-in users | move with their feature |

**Where they are:**
- **Nearly all** are in the admin pages: applications, their detail and in-progress views, interviews and their intelligence view, the intelligence dashboard, ambassadors, contributors, bugs and community.
- **The rest:**
  - `app/record/photo-actions.ts`;
  - `app/api/candidate/feedback/route.ts`;
  - `lib/rewards/partner-access.ts`;
  - `lib/rewards/account-deletion.ts`.

**Migration rules:**
- **One small data-access module per feature.** Every exported read resolves `currentBrowserIdentity()` or `requireAdmin()` itself and filters inside the query. Callers never pass an identity in, so no page can reach a read without its check.
- **The admin layout is not a security boundary.** Layouts do not re-run on client navigation, and today RLS is the backstop. Each admin read therefore checks admin itself.
- **Leave the RLS policies in place.** Reads move to the service role.
- **Verify with an integration test against a local database,** with synthetic users (the owner, another user and an admin) showing the same rows before and after. Unit fakes cannot show row parity.
- **This changes live behaviour even in Supabase mode, because it replaces RLS.** Deploy it in batches, each with an owner click-through checklist, and never on an event night.

## Scope change: careers skipped (owner, 26 September 2026)

**Careers and hiring are out of this migration.** That means the public careers page, the application flow (`/join/apply`), the applicant portal (`/portal`), and the admin pages for applications, interviews and candidates.

- **31 of the 48 session queries go:** those on `applicants`, `candidate_*`, `interviews`, `interview_scorecards`, `uploads`, `audit_logs` and `email_sends`, and those in `admin/applications`, `admin/interviews` and `api/candidate`.
- **17 remain, in 8 files:**
  - `admin/ambassadors`, `admin/bugs`, `admin/contributors`, and the non-careers parts of `admin/intelligence`;
  - `admin/community`, whose tables are public, so no change is needed;
  - `record/photo-actions` (frozen V1);
  - `lib/rewards/partner-access.ts` and `lib/rewards/account-deletion.ts`.
- **Browser clients still to check** (outside careers): `HashSessionHandler`, retired in Identity Platform mode; the Move-In capture (`LiveCamera`, `LiveVideoWalkthrough`), which already uploads to server-minted signed URLs; `record/PhotoUploader`, `record/RecordBuilder` and `waitlist/ReviewPhotoUploader`.
- **At the switch,** careers pages on accqui.com would lose their Supabase session. They are turned off there rather than left half-working, **pending the owner's confirmation**. Careers can move later to its own surface and tenant (the careers/rewards isolation design).

## Bridge until the switch: server-side Supabase sessions (PR #136)

To fix sign-in on accqui.com now, without waiting for this migration, PR #136 keeps the Supabase session in a server-side table. The browser holds only an opaque ID in `__session`, behind `ACCQUI_WEB_SESSION_STORE=true`.

- **At the Firebase switch, `__session` changes meaning:** a store ID becomes an Identity Platform session cookie. Every signed-in person is signed out **once**, a planned and announced event. The Firebase session code must treat a store ID as "no session" and never try to verify it as a JWT; the phase 3 acceptance covers this.
- **After the switch,** the `web_sessions` table and the bridge are removed in phase 4.
- **The two PRs stay separate.** #135 (Firebase, dark) and #136 (the bridge, live) touch different files except `actions.ts`, `templates.ts` and the sign-in pages. Merge #136 first, then rebase #135.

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
