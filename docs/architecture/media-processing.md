# Deterministic media processing (Prompt 6)

Poster frames and a normalised analysis copy for room walkthrough video, produced
by a container that has a video decoder — because the Netlify runtime does not.

No AI. No Gemini. Nothing in this pipeline looks at what is *in* the frame.

## Why Google Cloud exists here at all

Prompt 5 measured the constraint rather than assuming it:

| Option | Result |
| --- | --- |
| `VideoDecoder` (WebCodecs) in the Netlify runtime | absent |
| `sharp` | 0 video formats |
| `ffmpeg-static` bundled into a function | ~78 MB against a 50 MB limit |
| SHA-256 over 100 MB | 34 ms |

The last row is the important one. **Compute was never the constraint — the
absent decoder was.** A serverless function can hash, hold and commit a 100 MB
walkthrough perfectly well; it simply cannot decode a single frame of it. That is
a capability gap, not a performance gap, and it is the only reason a second
runtime exists. Credits were available before this milestone and did not justify
introducing a cloud; the missing decoder does.

Region **europe-west2** (London): the Supabase project is `eu-west-1`, the
product is England-only, and evidence should not leave the jurisdiction it
describes on a routine processing hop.

## Shape

```
finalizeVideo() commits a READY original
        │  (fire-and-forget; a failure here never fails the walkthrough)
        ▼
property_media_processing_jobs        ← QUEUED
        │
   /api/internal/process-media-queue  ← cron: recover, then dispatch
        │
        │  atomic claim: UPDATE … WHERE status='QUEUED' RETURNING
        ▼
dispatcher mints capabilities         ← 1 signed read, 2 signed writes,
        │                                1 job-scoped callback token
        │  Google-signed ID token (audience = service URL)
        ▼
PRIVATE Cloud Run worker              ← no --allow-unauthenticated
        │  download → ffprobe → poster (WebP) → analysis (H.264, -an)
        ▼
signed uploads to the SAME bucket the original lives in
        │
        ▼
/api/internal/media-processing-callback
        │  token hash + expiry + job/media/contract match + exact paths
        │  SHA-256 and size RE-DERIVED from the stored object
        ▼
property_media_derivatives
```

## What Cloud Run is trusted with

Nothing that could reach evidence on its own.

It never receives `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`, a database
password, or any broad storage credential. It receives short-lived signed URLs
for exactly three object keys, and a token that can complete exactly one job.
The dispatch payload carries no address, no name, no coordinates and no occupancy
— a transcoder has no need to know whose home it is looking at.

The worker's own Google identity (`accqui-media-processor@…`) holds **zero IAM
roles**, because it calls no Google API at all.

The dispatcher identity (`accqui-media-dispatcher@…`) holds exactly one binding:
`roles/run.invoker`, on this one service, granted at the **service** level rather
than the project. Verified live: it can invoke the worker, and is denied listing
Cloud Run services, Artifact Registry, GCS, IAM, Secret Manager, Compute, and the
project IAM policy.

## Things that were measured, not assumed

**Signed-upload upsert intent lives in the token, not the request.** `x-upsert:
true` on the PUT is ignored, and minting a token without upsert is refused once
the object exists. Both together meant a retry after a partial success could not
upload at all. Fixed by minting derivative capabilities with `{ upsert: true }`
and originals without — two separate methods on the storage seam, so an original
cannot be made overwritable by passing the wrong argument. Narrowness survives
upsert: a retargeted token is still refused.

**Cloud Run freezes background work by default.** The worker answers 202 and
transcodes afterwards. Under default CPU throttling the request returned 202,
the instance was throttled, and the job produced nothing — no logs, no error, no
derivatives. `--no-cpu-throttling` is load-bearing for this design.

**Storage and callback need separate SSRF allowlists.** A single
`ALLOWED_STORAGE_HOSTS` list applied to both would have rejected every callback
in production, because our own application host is not a storage host.

## The production credential gap

The dispatcher needs a Google credential on Netlify. Netlify has no metadata
server, so Application Default Credentials do not exist there, and the intended
fallback — a dedicated service-account key — **cannot be created**:

```
constraints/iam.managed.disableServiceAccountKeyCreation
```

is enforced org-wide on `accqui.com`. This is a good control and was not
loosened. Until one of the options is chosen,
`PROPERTY_MEDIA_PROCESSING_ENABLED` stays `false` and no walkthrough is affected.

Verification used a keyless impersonated ID token, which exercises the identical
`Bearer` path against the real private service. That capability
(`roles/iam.serviceAccountTokenCreator` for `ola@accqui.com` on the dispatcher SA)
was **revoked** once verification finished, and confirmed denied afterwards —
note that `roles/owner` alone does NOT carry it, so re-running
`tests/integration/media-processing-callback.test.ts` requires re-granting it
first.

## Status after Prompt 6D

0033 is applied and the whole loop is verified DARK: job → dispatch → private
Cloud Run → FFmpeg → signed derivative uploads → the real callback route →
committed derivative rows, with the callback re-deriving each hash from the
stored object. Purge race, replay, conflicting replay, contract mismatch,
path redirection, cross-job token and reaper recovery are all covered by
`tests/integration/media-processing-callback.test.ts` (28/28) and
`scripts/verify-0033-rls.sql` (27/27).

What remains is exactly one thing: **how Netlify authenticates to Cloud Run in
production.** Nothing else blocks turning the flag on.
