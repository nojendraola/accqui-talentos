# Production Vertical Slice 1 — Activation Runbook

**Slice 1** = the onboarding spine: Google sign-in → session restoration → legal consent → renter
profile → add home → configure rooms + privacy → reach the Move-In Hub.

**Status (2026-08-18):** the slice is **code-complete and wired end-to-end** on both the backend
(`/v1`) and iOS, and passes 341 iOS + 1017 backend unit tests plus the app-target `xcodebuild`. It is
**not yet live-activatable**: four prerequisites below are owned by you (founder/operator), not the
code. This runbook is the exact sequence to clear them. Nothing here is applied automatically — no
migration, deploy, or config change was made by the engineer who wrote it.

> **Golden rule:** do every step on a **staging** target first, verify, then repeat on production.
> There is currently **no staging environment**, and Netlify PR deploy previews reuse the production
> Supabase service-role key — so "just try it on a preview" writes to real data. Fix that first (B3).

---

## The four activation blockers (owner: you)

| ID | Blocker | Why it blocks a live Slice 1 |
|----|---------|------------------------------|
| **B1** | Migrations **0039, 0040, 0041** unapplied on the target DB (live ledger ends at `0038 user_consents`) | `withReadyActor` calls `account_setup_state` (0040) on every protected route; `/v1/me` + `/v1/consents` call `current_consents`/`record_consents_idempotent` (0040); `/rooms` calls `add_property_rooms_idempotent` (0039); the Move-In Hub per-room count calls `accepted_photo_counts` (0041). Until applied, every `/v1` route **except `GET /v1/capabilities`** returns `INTERNAL 500`. |
| **B2** | Approved **Terms of Use + Privacy Notice** content not bundled in the app | `LiveLegalDocuments()` returns `nil` by design, so the consent screen shows `legalDocumentsUnavailable` and records nothing — `setup.consentRequired` never clears. |
| **B3** | **No staging environment**; PR previews carry production service-role creds | Nowhere to validate a migration or a native flow before it reaches real users. |
| **B4** | **iOS live config + Supabase Google provider** not set up | Without both `ClientConfiguration.fromBundle()` and `authRedirectURL()`, the app runs on fixtures and never calls `/v1`. |

(The fifth audit blocker, B5 — app-target build never run — was cleared this session: `xcodebuild
-scheme Accqui` **succeeds**.)

---

## B3 — Stand up a staging environment (do this first)

1. **Staging Supabase project.** Create a separate project (do **not** reuse `Accqui_hiring`). Load
   the current property schema into it. The cleanest path is to restore a schema-only dump of the
   applied prod schema (through `0038`), because `supabase db reset` from `0000` does not apply
   cleanly (a known baseline forward-reference in `0000`). Options, in order of preference:
   - Supabase **branching** off the prod project (gives an isolated copy), or
   - `pg_dump --schema-only` of prod → restore into the new project, then continue at B1.
2. **Staging Netlify context.** Add a `staging` deploy context (or a second site) whose env points at
   the staging Supabase project — its own `NEXT_PUBLIC_SUPABASE_URL`, publishable key, and a
   **staging** `SUPABASE_SERVICE_ROLE_KEY`. Ensure **deploy previews do NOT inherit the production
   service-role key** (scope prod-only secrets to the production context).
3. **iOS `.staging` build** points at the staging API + Supabase (see B4).

---

## B1 — Apply migrations 0039 → 0040 → 0041 (staging, then prod)

**Prove them locally first (no DB touched):**

```bash
bash scripts/db-verify/run-slice1.sh
```

This spins throwaway Postgres containers and proves 0038→0041 apply cleanly, that
`add_property_rooms_idempotent` is idempotent (CREATED → REPLAYED without double-insert →
KEY_CONFLICT) and self-assigns PRIVATE rooms, that `accepted_photo_counts` scopes PRIVATE rooms to
the viewer and excludes PENDING/VIDEO, and that both are `service_role`-only. It never connects to a
remote database.

**Apply order (strict — later migrations depend on earlier):** `0039` → `0040` → `0041`. `0038` is
already applied on the live project. Applying `0040` before `0039` fails (`0040` composes on the
`0039` chain); applying either before `0038` fails.

**On the target DB (staging first):**
- Snapshot / enable PITR before applying.
- Apply the three files in order via your normal migration path (Supabase CLI `supabase db push`, or
  the SQL editor running each file verbatim, in order).
- Post-apply, confirm with each migration's own trailing `-- VERIFICATION` block (e.g.
  `select proname, proacl from pg_proc where proname='add_property_rooms_idempotent';` → service_role
  only) and run `scripts/verify-0040-consent.sql` / `scripts/verify-0041-photo-counts.sql` against a
  scratch copy if desired.
- **PostgREST cache:** after creating the functions, PostgREST reloads its schema cache before
  `db.rpc()` resolves. Until it does, `/v1` calls to the new RPCs are `READ_FAILED` (fail-closed).
  Wait for the reload (or trigger it) before smoke-testing.

**Rollback (forward-only migrations):** each is additive. To undo on staging, drop what it created:
`0041` → `drop function accepted_photo_counts`; `0040` → drop `record_consents_idempotent`,
`current_consents`, `account_setup_state`, table `account_idempotency_records`, and the added
`event_sequence`/index; `0039` → drop `add_property_rooms_idempotent` and table
`api_idempotency_records`. Prefer restoring the pre-apply snapshot on production.

> Applying 0039–0041 makes the 11 already-built `/v1` endpoints runnable. If/when you also activate
> Documents (a later slice), apply `0042 → 0043 → 0044` the same way — proven by
> `scripts/db-verify/run.sh`.

---

## B4 — iOS live config + Supabase Google provider

**1. Populate `App/Config/Accqui.local.xcconfig`** (git-ignored; template in
`Accqui.local.xcconfig.example`). `ClientConfiguration.fromBundle()` reads three Info.plist keys and
`authRedirectURL()` reads the URL scheme — the live path activates only when **all four** are present
(otherwise the app runs on fixtures):

| xcconfig key | Value | Notes |
|---|---|---|
| `ACCQUI_API_BASE_URL` | `https://<staging-host>` | The app appends `/api/v1`. Staging host for the `.staging` build. |
| `ACCQUI_SUPABASE_URL` | `https://<staging-ref>.supabase.co` | The staging project's URL. |
| `ACCQUI_SUPABASE_PUBLISHABLE_KEY` | the staging **publishable** (anon) key | **Never** the service-role key — `DependencyContainer` traps at launch if the value contains `service_role`. |
| `ACCQUI_URL_SCHEME` | e.g. `accqui` | Becomes the OAuth callback `accqui://auth-callback`. |

**2. Configure the Supabase **Google** provider** on the staging project (Auth → Providers → Google):
client ID/secret from a Google OAuth client, and add the redirect URL(s) — the app's
`accqui://auth-callback` scheme and the Supabase callback. Apple stays **disabled**
(`appleSignInAvailable = false`); see the App Store note below.

**3. Build the app** and confirm it is NOT on fixtures: it should resolve `.staging` and hit `/v1`
(the composition root selects live only when config + redirect are both present and
`-AccquiUseFixtures` is absent).

---

## B2 — Bundle the approved legal documents

The live provider now **loads** an approved set from the app bundle; it ships no content, so it stays
fail-closed until you add the resource. Provide founder/legal-approved Terms + Privacy as a bundle
resource **`LegalDocuments.json`** in the `App` target, in this shape:

```json
{
  "isApprovedForProduction": true,
  "termsOfUse": {
    "title": "Terms of Use",
    "version": "2026-08-16",
    "statusLabel": "In force from 16 August 2026",
    "isApproved": true,
    "sections": [
      { "heading": "<heading>", "paragraphs": ["<approved paragraph>", "..."] }
    ]
  },
  "privacyNotice": {
    "title": "Privacy Notice",
    "version": "2026-08-16",
    "statusLabel": "In force from 16 August 2026",
    "isApproved": true,
    "sections": [ { "heading": "<heading>", "paragraphs": ["<approved paragraph>"] } ]
  }
}
```

**Version pinning is a three-way lock, by design.** The document `version` MUST equal
**all three** of: the backend `CONSENT_DOCUMENT_VERSIONS` (`src/lib/account/consent.ts`, currently
`2026-08-16`), the iOS `LiveLegalDocuments.requiredConsentVersion`, and the value in
`LegalDocuments.json`. A mismatch fails closed at load (before the renter reads and accepts), rather
than after acceptance when the server would refuse with `CONSENT_VERSION_SUPERSEDED`. Bumping legal
documents means changing all three together in one release. The consent version string must also
point at legal text that actually exists — writing that text is the gating artifact.

`isApprovedForProduction`, both `isApproved` flags, and both versions must all be right, or the live
gate returns `nil` and consent stays unavailable. This is intentional: a live build must never
present or record consent against draft or mismatched text.

---

## Go-live checklist

- [ ] **B3** staging Supabase + Netlify context exist; previews no longer carry the prod service-role key.
- [ ] `bash scripts/db-verify/run-slice1.sh` is green.
- [ ] **B1** `0039 → 0040 → 0041` applied to **staging**; per-migration `-- VERIFICATION` blocks pass; PostgREST cache reloaded.
- [ ] **B4** `Accqui.local.xcconfig` (staging) populated; Supabase **Google** provider + redirect configured.
- [ ] **B2** approved `LegalDocuments.json` bundled; version `2026-08-16` matches backend + iOS constants; the legal text it references exists.
- [ ] iOS `.staging` build: full journey works end-to-end against staging (sign-in → consent → profile → add home → rooms+privacy → Move-In Hub) — this converts the 11 `/v1` endpoints from IMPLEMENTED-UNVERIFIED to VERIFIED.
- [ ] Repeat **B1** on production (snapshot first); smoke-test `GET /v1/capabilities` then the ready path.
- [ ] **App Store (separate track):** the build ships **Google only**; App Store Guideline **4.8**
      requires Sign in with Apple when another third-party/social login is offered. Apple is built and
      capability-disabled — decide before submission: enable Apple (config + a flag flip) or accept
      that a Google-only build risks rejection. Also add code signing + `PrivacyInfo.xcprivacy` +
      in-app account deletion (Guideline 5.1.1(v)) before TestFlight/submission.

---

*Do not deploy, push, merge, or apply migrations to a remote project without explicit approval.
Migrations must be proven on staging before production.*
