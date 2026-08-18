# Documents upload-reliability audit (files up to 25 MB)

25 MB is above the threshold where Supabase recommends **resumable (TUS)** uploads over a
single signed PUT. This audits whether the D1 upload contract can support signed TUS/resumable
uploads against the direct Storage hostname, with an explicit expiry and `upsert=false`, and
checks the reliability properties. **No iOS uploader is built in this unit** — this is a contract
audit; the mobile client is a later slice.

## The contract as it stands

`authorizeDocumentUpload` returns an `UploadTarget`: `{ bucket, path, token, signedUrl,
uploadExpiresAt, finalisationDeadline }` (see `src/lib/property/document-storage.ts`,
`createUploadAuthorization`, which mints via Supabase `createSignedUploadUrl` **without upsert**).

- `token` is Supabase Storage's **signed upload token**, scoped to exactly one object key.
- `signedUrl` is the one-shot PUT URL (its origin is the direct Storage hostname).
- `path` is server-chosen from validated UUIDs; the same key is used in quarantine and clean.

## Does it support resumable/TUS? — YES, with no breaking change

Supabase's resumable endpoint is `${SUPABASE_URL}/storage/v1/upload/resumable` (TUS 1.0). A client
uploads resumably by pointing a TUS client at that endpoint with:

- `Authorization: Bearer <token>` — **the exact `token` the contract already returns**;
- the bucket + object name in the TUS metadata — **the `bucket` + `path` already returned**;
- `x-upsert: false` — matching the no-upsert mint (an original is write-once).

So the contract **already exposes everything a TUS client needs** (token + bucket + path). The
`signedUrl` remains available for the simple one-shot PUT of a small file. The only addition made
here is documentation: the `UploadTarget` OpenAPI schema now states the token is usable with the
resumable endpoint. The direct Storage hostname is the origin of `signedUrl` (and equals
`NEXT_PUBLIC_SUPABASE_URL`), so the client derives it without a new field.

## Reliability requirements — status

| Requirement | Status | Where |
|---|---|---|
| Unique, immutable object path per document | ✅ | `documentObjectPath` (validated UUIDs) + `property_documents_object_path_uq` + the path is in the guard's frozen set |
| No overwriting originals | ✅ | `createSignedUploadUrl` minted **without upsert**; a second write to an existing key is refused |
| Interrupted-upload recovery | ✅ | TUS is resumable by protocol; **and** an idempotent re-authorise returns the same document, and `alreadyUploaded` short-circuits when bytes already exist; the reaper reclaims abandoned AUTHORISED/UPLOADED rows |
| Bounded retries with idempotent finalisation | ✅ | `finalise` is a CAS on `status='AUTHORISED'` (a re-call returns the current state); re-authorise with the same `Idempotency-Key` → `REPLAYED` |
| Checksum + byte-size + MIME-signature from STORED bytes | ✅ | `finalise` downloads the stored object, computes SHA-256, checks size, and sniffs the MIME signature (never the declared Content-Type) |
| Expired-upload + conflict as stable codes | ✅ | `WINDOW_CLOSED` (past `finalisationDeadline`), `UPLOAD_MISSING` (no bytes); `uploadExpiresAt` is the client-facing window. The **explicit** server expiry is `finalisationDeadline` — the signed token's own TTL is not the security boundary (finalisation refusing late bytes is) |
| No service-role credential exposed to the client | ✅ | the returned `token` is a one-key signed upload token, never the service-role key; downloads use a separate short-lived signed READ url against the clean bucket, READY-only |

## Conclusion

The upload contract is **resumable-ready**: a TUS client uses the already-returned `token` +
`bucket` + `path` against the direct Storage resumable endpoint with `upsert=false`, and every
reliability property (immutable unique path, no overwrite, interrupted-upload recovery, idempotent
bounded finalisation, stored-byte integrity verification, stable expiry/conflict codes, no
service-role leak) holds under the existing D1 lifecycle. No contract change was required beyond
documenting the resumable path on `UploadTarget`.
