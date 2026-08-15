# Production AI pipeline — verification record and activation blockers

Date: 2026-08-13. Project `theta-ember-502723-q0`, site `accqui.com`.

This is what was observed in production, not what was intended. Where a check
could not be run, it says so and why.

---

## 1. The state of production, measured

Read-only count over the live database (`kslhjgbvivxtgbeikpsr`, the same project
Netlify production uses):

```
properties 0   inspections 0   inspection_rooms 0   occupancies 0
property_media 0   derivatives 0   processing_jobs 0
property_ai_runs 0   property_ai_observations 0
property_findings 0   beta_testers 0
auth users 200
```

**The property-first system has never been used in production.** 200 real users
exist, all from the earlier talent product. Zero properties means zero
inspections, zero evidence and therefore nothing an AI run could analyse.

Production environment (Netlify, production context) contains exactly one
AI-related variable: `AI_DISPATCH_PULL_SECRET`. There is no
`PROPERTY_AI_ENABLED`, no `PROPERTY_AI_PROVIDER`, no
`PROPERTY_AI_VERTEX_PROJECT`, no `PROPERTY_AI_CALLBACK_URL`, no
`PROPERTY_MOVE_IN_CAPTURE_ENABLED` and no `PROPERTY_MEDIA_PROCESSING_ENABLED`.

## 2. Infrastructure — verified live

| Resource | State |
|---|---|
| `accqui-ai-dispatcher` | Deployed. `roles/run.invoker` granted to the dispatcher SA and `ola@accqui.com` only — **no `allUsers`**. An unauthenticated GET `/health` was logged as `403`. |
| `accqui-property-ai` (worker) | Deployed. Invoker: dispatcher SA + `ola@accqui.com`. **No `allUsers`.** |
| `accqui-media-processor` | Deployed. Invoker: media-dispatcher SA only. |
| Cloud Scheduler | `accqui-ai-dispatch-tick`, `europe-west2`, `* * * * *`, ENABLED, OIDC as the dispatcher SA, target `…/tick`. |
| Secret Manager | One secret, `accqui-ai-dispatch-pull`. `secretAccessor` → dispatcher SA **only**. |
| Artifact Registry | One repo, `accqui-media` (Docker). |
| GCS | Only `…_cloudbuild`. **No AI bucket** — matches the design. |
| Pub/Sub | None. |
| Service-account keys | **0** user-managed keys across all four Accqui service accounts. |

Note on "private": all three services have `ingress: all`, so the URLs are
network-reachable, but none grants `roles/run.invoker` to `allUsers`. Authorisation,
not network topology, is what makes them private — and the observed `403` proves
it holds.

### IAM, least privilege

Project-level bindings for Accqui service accounts, in full:

```
accqui-property-ai : roles/aiplatform.user
```

That is the entire list. The dispatcher SA holds **no project-level role at
all**; its capability is exactly three resource-level grants — read one Secret
Manager secret, invoke the two Cloud Run services, and make ordinary outbound
HTTPS. It has no Vertex access, no storage access, no IAM access and no Supabase
credential. The worker has Vertex and nothing else — no Secret Manager, no
storage, no IAM.

`ola@accqui.com` **cannot** impersonate either dispatcher service account
(`iam.serviceAccounts.getAccessToken` denied). That is correct and was left
alone.

## 3. Scheduler and dispatch — verified live

`lastAttemptTime: 2026-08-13T12:43:02Z`, `status: {}` — an empty status is
Cloud Scheduler's success signal.

Dispatcher request log over 30 minutes: `200` every minute, with two
instructive exceptions.

- **`403` at 12:39:02** — the unauthenticated `/health` probe. Refused.
- **`502` at 12:26 and 12:27**, carrying `event=pull_failed status=502` then
  `event=tick_error message=pull failed: 502`. This was the Netlify production
  deploy window. The pipeline recovered on its own at 12:28.

That second case is the whole point of the dispatcher hardening: a pull failure
surfaced as a visible non-2xx instead of a silent `{pulled:0,dispatched:0}`.
The failure mode that hides for weeks did not hide for two minutes.

Authenticated `POST /tick` on an empty queue:

```
{"ok":true,"pulled":0,"dispatched":0}   HTTP 200
```

## 4. Endpoint security — verified black-box against production

| Probe | Result |
|---|---|
| `POST /…/pull` no secret | `401` |
| `POST /…/pull` wrong secret | `401` |
| `POST /…/pull` empty secret | `401` |
| `POST /…/pull` random 43-char secret | `401` |
| `POST /…/failure` no secret | `401` |
| `POST /…/property-ai-callback` valid-shaped body, wrong token | `401 {"error":"unauthorized"}` |
| same body, a *different* wrong token | `401 {"error":"unauthorized"}` — byte-identical |
| same body, no token header at all | `401 {"error":"unauthorized"}` |

An unknown run id with a bad token is indistinguishable from a bad token alone.
**The callback is not a run-id oracle.**

## 5. Defects found and fixed

### The kill switch only stopped the door, not the conveyor

`isPropertyAiEnabled()` is referenced in exactly three files: `ai-beta.ts:33`
(visibility), `ai-service.ts:134` (run creation) and `ai-room-view.ts:98` (the
room read). **None is on the dispatch path.** `ai-remote.ts` hardcoded
`imageEnabled: true, videoEnabled: true` into the dispatch context build, and
`pullDispatchableRuns` selects on `status='QUEUED' AND provider='gemini'` with
no flag predicate.

Consequence: turning `PROPERTY_AI_ENABLED` off stopped new runs being
*requested*, and did nothing about runs already QUEUED. They were still claimed,
frozen, dispatched, billed at Gemini, and their callbacks still committed
observations — with the feature nominally off.

Fixed at `claimAiRunForDispatch`, the single choke point the production pull and
the dev dispatcher share. Refusing *before* the claim leaves the run QUEUED and
untouched: no attempt burned, no `dispatched_at`, no callback token, nothing
frozen — so the reaper has nothing to fail as UNKNOWN, and flipping the flag
back on resumes the same run. Covered by an integration test against the live
database that asserts the refusal, the untouched row, the empty freeze table,
**and** the resume.

One thing checked before shipping that refusal: `claimAiRunForDispatch` is
shared with `scripts/ai-dev-dispatch.ts`, and a refusal there could have wedged
a run. It does not — the dev script logs `claim refused: <code>` and exits 1
without calling `failRun`, so no `FAILED` row is written and the fingerprint
slot stays free. Production's `pullDispatchableRuns` likewise discards the code
and skips the candidate quietly.

### The pull batch returned six

`MAX_PULL_BATCH = 3` is documented as "small on purpose. A dispatcher tick
should not be able to drain the queue." The clamp was spent on the candidate
query — `.limit(min(limit, MAX) * 2)` — while the loop guard still compared
`envelopes.length >= limit` against the **caller's** number. `{"limit": 100}`
therefore walked all 6 candidates and returned 6: double the documented ceiling.
The pull route passes the caller's `limit` through with no validation.

The unit test asserted the constant, which was never wrong, rather than the
behaviour, which was. Clamp once; use the clamped value for both; test the
arithmetic against the inputs an attacker sends, including `NaN` and `Infinity`,
which `typeof x === "number"` admits.

## 6. Defects found and NOT fixed — these block controlled beta

Each needs a product decision or work beyond this milestone's scope.

1. **The beta cohort predicate reads a column nothing writes.**
   `isAiBetaVisible` matches `beta_testers.user_id` (`ai-beta.ts:38`), but every
   writer upserts on `email` and never sets `user_id`, and `/beta/page.tsx`
   reads by email. As shipped, `isAiBetaVisible()` returns **false for every
   real tester** — including a founder account added through the product. The
   same gap also breaks a tester's own status page.

2. **Beta membership is not a server boundary.** `requestRoomAnalysis` never
   calls `isAiBetaVisible`. This is deliberate — `ai-beta.ts` says hiding the
   button is "a courtesy, not a boundary" — but it means that with the global
   flag on, *any* signed-in user with a valid occupancy can invoke the action.
   "Controlled beta" is therefore the global flag plus UI curation, not a cohort
   restriction. Requirement "ordinary renter: AI **inactive**" is not met by the
   current design; "AI hidden" is.

3. **`reapStaleAiRuns` has no production caller.** It is referenced only by the
   integration test. The at-most-once spend guarantee leans on the reaper to
   fail a dispatched-but-silent run as UNKNOWN; nothing schedules it.

4. **Conflicting-replay detection compares observation COUNT only**
   (`ai-remote.ts:270-271`). A same-length, different-content replay against a
   SUCCEEDED run returns `200 replayed:true` instead of `409`.

5. **A FAILED run permanently occupies its fingerprint slot.** The logical-run
   unique index is total, not partial, and nothing generates a new fingerprint,
   so the "Try again" button on a failed run is a silent no-op.

6. **Room-status mismatch.** `shouldOfferAnalysis` allows `IN_PROGRESS` or
   `NEEDS_REVIEW`; the server allows `NEEDS_REVIEW` only. A renter with an
   `IN_PROGRESS` room sees an enabled "Analyse this room" and gets
   `ROOM_NOT_READY`.

7. **A rate-limit refusal is reported as `PROVIDER_UNAVAILABLE`.** `AiRejection`
   has no `RATE_LIMITED` member, so throttling and a dead provider are
   indistinguishable to callers and to telemetry. The limiter also runs before
   authorisation on client-supplied ids.

8. **Two claims in the code comments overstate the boundary.** `pull/route.ts`
   says a leaked pull secret "does not let them read evidence"; the envelope
   carries signed reads to the analysis derivatives and the plaintext callback
   token for the runs pulled. And `worker-contract.ts` lists property and
   inspection ids as "deliberately absent"; they are absent as *fields* but
   present in every signed `downloadUrl` path.

## 7. What could not be verified, and why

| Check | Blocker |
|---|---|
| Production product E2E (analyse → queue → dispatch → Gemini → callback → observation → accept → finding) | Production has **no property, inspection, occupancy or evidence**, capture is off, and media processing is off. Creating evidence requires passing the server-authoritative proximity gate at a real address and capturing through `getUserMedia` — there is deliberately no gallery path. This needs a person at a property. |
| Input freeze, same-fingerprint cost control, new-evidence reanalysis, private/shared room isolation, zero-observation UX, LIMITED coaching, accept/edit/reject/withdraw, reload, background flow, live rate limit | All depend on the E2E above. Each is covered against the live database by `tests/integration/ai-remote-execution.test.ts` and `property-ai.test.ts` (39 tests, passing), which is *not* the same as production-shaped. |
| `verify-0036-rls.sql`, `verify-0037-rls.sql` | No `psql` on this machine and the Supabase CLI needs `supabase login` — an interactive flow. Both were run and verified when the migrations were applied. |
| `media-processing-callback` integration (17 tests) | `ola@accqui.com` lacks `roles/iam.serviceAccountTokenCreator` on `accqui-media-dispatcher`, so the test cannot mint the impersonated identity token. Granting it would be loosening IAM; not done. This is 0033 media processing, not the 0037 AI chain. |
| Live Gemini token usage and cost | No live Gemini call was made, so there is nothing to measure. No price is invented. |

## 8. Activation was NOT performed

`PROPERTY_AI_ENABLED` and friends were **not** set, and no `beta_testers` row
was created. Setting them today would enable a pipeline with nothing to analyse,
governed by a cohort gate that matches nobody (blocker 1) and does not bind the
server anyway (blocker 2).

The minimum set, when activation is right, is larger than the four names usually
quoted. App-side (Netlify production): `PROPERTY_AI_ENABLED=true`,
**at least one** of `PROPERTY_AI_IMAGE_ENABLED` / `PROPERTY_AI_VIDEO_ENABLED`
(both AND with the master flag; with neither, a run is refused
`NO_ELIGIBLE_MEDIA` — a confusing message for a configuration problem),
`PROPERTY_AI_PROVIDER=gemini`, `PROPERTY_AI_VERTEX_PROJECT`, and
`PROPERTY_AI_CALLBACK_URL` — required, and now **fails closed like every other
variable here**: `claimAiRunForDispatch` validates it *before* the atomic claim
and refuses `PROVIDER_UNAVAILABLE` (TRANSIENT), so the run stays QUEUED and
dispatches once the value is set. It previously **threw** *after* the claim, which
left the run RUNNING with `dispatched_at` set — the reaper then failed it
`UNKNOWN`/DETERMINISTIC and the run's fingerprint slot was burned for good, so the
renter could never have that evidence analysed again. Empty and whitespace-only
count as unset, and the refusal is `console.warn`ed because the dispatch pull
skips a non-ok claim silently. Upstream,
`PROPERTY_MOVE_IN_CAPTURE_ENABLED` and `PROPERTY_MEDIA_PROCESSING_ENABLED` must
be on or no eligible evidence exists to analyse. Worker-side the project variable
is `VERTEX_PROJECT`, a **different name** from the app's.

`PROPERTY_AI_VIDEO_ENABLED` alone yields zero media: video eligibility needs an
`ANALYSIS_VIDEO` derivative from the media-processing chain. Photo analysis
derivatives are written in-process by sharp and do not depend on Cloud Run.

## 9. Cleanup, verified rather than assumed

The integration suites create real properties, inspections, occupancies, capture
sessions, media rows, storage objects and AI runs in the **production** Supabase
project. After the full run, the same audit that produced the §1 baseline was
re-run:

```
every counted table: 0
property-evidence bucket: 0 files
```

That includes the file walk, not just the top-level listing — an intermediate
check taken while the suite was still running showed two `original.webm` objects
and their live database rows, which is exactly what an in-flight fixture looks
like and exactly why the check has to be run after the suite, not during it.
`media-processing-callback` fails 17 tests and still cleans up after itself.

No temporary IAM was granted, no temporary secret created, no tunnel opened.

## 10. Quality

**REAL-INTERIOR RECALL ESTABLISHED: NO.**

The evaluation fixtures are synthetic ffmpeg geometry. The clean-room
false-positive result transfers; the detection rate does not. A working
production pipeline is not a quality result, and nothing here changes that.
