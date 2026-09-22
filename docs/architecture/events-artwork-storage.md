# Event artwork in Cloud Storage

Official event artwork now has a real storage path. **Nothing hosted has been
created**: no bucket, no IAM binding, no credential, no configuration change.
The GCS adapter has been exercised against a fake implementing the same
contract, and that is the whole of the evidence.

## It reuses the object store rather than adding one

`src/lib/storage` already owns bytes-in-a-bucket for this codebase — a
provider-neutral contract, keys built by the server from a data class and
database UUIDs, generation-guarded writes, and a mode selector that will not
move private bytes in production without an explicit acknowledgement. Artwork is
a new **data class** on that contract and nothing more.

`EVENTS_ARTWORK` gets its **own bucket**, deliberately. It is the only one of
the four classes whose bytes are shown to the public, and a class boundary is
what stops a read path for a poster ever resolving into tenancy evidence. The
bucket map became `Partial`, so a caller that handles only recruitment photos no
longer has to invent a bucket name for artwork to satisfy a type — a made-up
name is worse than an absent one, because it is a real bucket somewhere. A class
with no bucket now fails loudly at use.

The constructor's data-class loop was also hand-written and had already drifted;
it is derived from `OBJECT_DATA_CLASSES` now, which is how the compiler found
every bucket map that needed updating.

## What the staff and customer experience is

Unchanged, on purpose. Staff upload through the same form. Customers see the
same `<img>` pointing at the same `/api/events-artwork/<object>` URL on our own
origin — so no page and no database row ever contains a signed URL, and the
markup does not differ between adapters. With the GCS adapter that route mints a
short-lived, **generation-pinned** read URL per request and redirects to it.

## Why a failed upload cannot break existing artwork

Every upload writes a **new object under a fresh UUID**, with generation-match 0,
so the call can only create. It never touches the object the event is currently
pointing at. The row moves only afterwards, in the event's own
`expectedVersion`-guarded PATCH. So:

| If this fails | What the customer sees |
| --- | --- |
| Validation | the old artwork, unchanged |
| The upload itself | the old artwork, unchanged |
| The PATCH after a successful upload | the old artwork, unchanged — plus an orphan object nothing points at |

There is no in-place overwrite path, and none may be added. Replacement is a new
object plus a pointer move, or it is nothing.

## Two adapters, chosen explicitly

`EVENTS_ARTWORK_STORE` names the adapter **exactly** — `gcs` or `development` —
with no trimming, no case folding, no default and no fallback between them. A
machine configured for Cloud Storage that cannot reach it **refuses**; it does
not quietly write to a directory, because "the upload worked" would then mean
two different things depending on a variable nobody re-read. The development
adapter cannot be constructed when `NODE_ENV=production` whatever the variable
says.

## Validation

PNG, JPEG and WebP only, matched on the declared content type **and** the file's
own leading bytes, because the declared type is chosen by the caller. Size is
re-checked against the actual bytes as well as `file.size`, which a caller
controls just as much. 5 MB maximum. The event id must be a UUID, so an object
key cannot be pointed at another event or outside the prefix.

## What is proved, and what is not

**Proved** (`tests/unit/events-artwork-storage.test.ts`, 10/10, against a FAKE
store): adapter selection including every near-miss spelling; the production
refusal; a server-chosen key of the right shape and data class; a fresh object id
per upload; a failed write reaching the caller as a failure with nothing
recorded; bytes that do not match their declared type; unsupported type, empty
and oversize files; a non-UUID event id; and which object names the read path
will accept, including a traversal attempt and a name in another data class.

**Not proved:** anything about Google Cloud Storage. No real bucket, real IAM,
real signed URL, real CORS or real latency has been exercised. No bucket exists
and no credential is present in this codebase.

## What a hosted staging test needs — NOT CREATED, for approval

Nothing below has been done. It is the request, written down.

### Bucket

| | |
| --- | --- |
| Proposed name | `accqui-events-artwork-stg` |
| Location | `europe-west2` (the region the rest of this platform uses) |
| Storage class | Standard |
| Public access prevention | **enforced** — the code refuses a bucket without it |
| Uniform bucket-level access | **enabled** — likewise refused without it |
| Versioning | on, so a mistaken pointer move stays recoverable |
| Lifecycle | delete noncurrent versions after 30 days |

The bucket is never publicly readable or writable. Customers reach artwork only
through a signed URL our own server mints per request.

### Service identity

The website's existing runtime service account, with **two** roles on this
bucket only:

- `roles/storage.objectCreator` — write new originals, and nothing else. Not
  `objectAdmin`: the code never overwrites or deletes artwork, so the identity
  should not be able to either.
- `roles/storage.objectViewer` — `stat` and read for the signed-URL path.

Signed URLs are v4 and need the signer identity to hold
`roles/iam.serviceAccountTokenCreator` **on itself** so it can call `signBlob`.
**No service-account key is created** — the organisation policy
`constraints/iam.managed.disableServiceAccountKeyCreation` is enforced and must
not be weakened. This is the same unresolved Netlify → Google identity question
that blocks the AI worker; artwork does not solve it and must not be used as a
reason to.

### Configuration

| Variable | Value |
| --- | --- |
| `EVENTS_ARTWORK_STORE` | `gcs` |
| `ACCQUI_GCS_EVENTS_ARTWORK_BUCKET` | the bucket above |
| `ACCQUI_OBJECT_STORE_MODE` | unchanged; artwork does not use the Supabase path |

### Expected cost

Assumptions, stated so they can be disagreed with: 200 events in the first year,
one 2 MB image each, replaced on average once → **~800 MB stored**. Customer
reads are redirects to signed URLs, so bytes leave the bucket, not our server:
at 50,000 artwork views/month at 2 MB that is ~100 GB/month egress.

| Item | Rate (europe-west2, list) | Monthly |
| --- | --- | --- |
| Storage, 0.8 GB Standard | ~$0.023/GB | **~$0.02** |
| Class A ops (writes), ~400/yr | ~$0.005/1,000 | **<$0.01** |
| Class B ops (reads+stat), ~100k | ~$0.0004/1,000 | **~$0.04** |
| Egress to internet, 100 GB | ~$0.12/GB | **~$12** |
| | | **~$12/month** |

Egress dominates and is the only figure worth arguing about; it scales with
views, not with events. A CDN in front would cut it and is **not** proposed here.
These are list prices from public documentation, not a quote, and no spend has
been incurred.

## Limited to artwork

No ticket PDFs, no asset-management platform, no authentication change, no
second storage layer. The customer and staff journeys are untouched.
