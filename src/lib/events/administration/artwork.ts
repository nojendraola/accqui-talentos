// Official event artwork: Cloud Storage, with a development stand-in.
//
// ── TWO ADAPTERS, CHOSEN EXPLICITLY ────────────────────────────────────────
// `EVENTS_ARTWORK_STORE` names the adapter EXACTLY — "gcs" or "development" —
// with no trimming, no case folding, no default and no fallback between them.
// A machine configured for Cloud Storage that cannot reach it REFUSES; it does
// not quietly write to a directory, because "the upload worked" would then mean
// two different things depending on a variable nobody re-read. The development
// adapter additionally cannot be constructed in production at all.
//
// ── IT REUSES THE OBJECT STORE, IT DOES NOT ADD ONE ────────────────────────
// `src/lib/storage` already owns bytes-in-a-bucket for this codebase: a
// provider-neutral contract, keys built by the SERVER from a data class and
// database UUIDs, generation-guarded writes, and a mode selector that will not
// move private bytes in production without an explicit acknowledgement. Artwork
// is a new data class on that contract (EVENTS_ARTWORK, its own bucket) and
// nothing more. No second storage layer, no asset-management platform.
//
// ── WHY A FAILED UPLOAD CANNOT BREAK EXISTING ARTWORK ──────────────────────
// Every upload writes a NEW object under a fresh UUID, with generation-match 0,
// so it can only ever create. It never touches the object the event currently
// points at. The database pointer moves only after the bytes are stored, in the
// event's own guarded update, so an upload that fails anywhere leaves the old
// artwork displayed and the row unchanged. There is no in-place overwrite path
// and none may be added.
//
// ── WHAT IS REAL AND WHAT IS SIMULATED, stated once, plainly ───────────────
// REAL: the data model. `ticketing.events.artwork_object` holds an object NAME,
// never bytes and never a signed URL, exactly as it will when the object lives
// in Cloud Storage (`001_events_foundation.sql`: "A signed URL expires; a row
// that stored one would rot. The read path mints a URL."). The name is chosen
// by the SERVER from the event id and the bytes' own digest, so a caller cannot
// point one event's artwork row at another event's object, and cannot traverse
// out of the prefix it is allowed to write.
//
// SIMULATED, in the development adapter only: the storage itself. Bytes go to a
// directory named by EVENTS_DEV_ARTWORK_DIR and are served back by a
// development-only route on this same origin. No bucket, no IAM, no signed URL.
//
// STILL UNPROVEN, and not to be reported otherwise: the GCS adapter has been
// exercised against a FAKE object store implementing the same contract, not
// against Google Cloud Storage. No bucket exists, no service identity has been
// granted anything, and nothing in this codebase holds a Cloud Storage
// credential. What a hosted test needs is written down in
// `docs/architecture/events-artwork-storage.md`; none of it has been created.
//
// ── WHY BYTES AT ALL, RATHER THAN A TEXT FIELD ─────────────────────────────
// Because "create an event with its official artwork" is the workflow being
// built, and a staff member cannot perform it by typing an opaque object name
// that nothing would resolve. A stand-in that exercises the real shape — server
// chooses the path, row stores the name, read path mints a URL — is what makes
// the eventual swap to Cloud Storage a change of one module.

import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { isEventsSurfaceEnabled, isPreviewEnabled } from "@/lib/events/preview-fixtures";
import {
  GcsObjectStore,
  MAX_SIGNED_URL_TTL_SECONDS,
  createOriginalObjectRef,
  type ObjectFormat,
  type ObjectStore,
  type OriginalObjectRef,
} from "@/lib/storage";

export class ArtworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ArtworkError";
  }
}

/** What a browser may upload. A short allow-list of raster formats, matched on
 *  the declared type AND on the file's own leading bytes, because the declared
 *  type is chosen by the caller. */
const FORMATS = [
  { type: "image/png", extension: "png", magic: [0x89, 0x50, 0x4e, 0x47], format: "PNG" },
  { type: "image/jpeg", extension: "jpg", magic: [0xff, 0xd8, 0xff], format: "JPEG" },
  { type: "image/webp", extension: "webp", magic: [0x52, 0x49, 0x46, 0x46], format: "WEBP" },
] as const satisfies readonly {
  type: string; extension: string; magic: readonly number[]; format: ObjectFormat;
}[];

const MAX_BYTES = 5 * 1024 * 1024;

/** An object name this module could have produced: the fixed prefix, a UUID
 *  event id, a 64-character digest and a known extension. Anything else is
 *  refused before it reaches the filesystem, so `..`, an absolute path and a
 *  name pointing at another event are all unrepresentable rather than filtered. */
const OBJECT_NAME =
  /^events\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/[0-9a-f]{64}\.(png|jpg|webp)$/;

/** The two adapters, named exactly. No default: an unset variable means no
 *  artwork storage at all, which the screens already handle. */
export type ArtworkAdapter = "gcs" | "development";

export function artworkAdapter(
  env: Readonly<Record<string, string | undefined>> = process.env,
): ArtworkAdapter | null {
  if (!isEventsSurfaceEnabled()) return null;
  const configured = env.EVENTS_ARTWORK_STORE;
  if (configured === "gcs") return "gcs";
  if (configured === "development") {
    // Cannot be constructed in production, whatever the variable says.
    if (env.NODE_ENV === "production") return null;
    return "development";
  }
  return null;
}

/** The object store for artwork. Its own bucket, so a read path for a public
 *  poster can never be pointed at a private data class. */
function gcsArtworkStore(
  env: Readonly<Record<string, string | undefined>> = process.env,
): ObjectStore {
  const bucket = env.ACCQUI_GCS_EVENTS_ARTWORK_BUCKET?.trim();
  if (!bucket) throw new ArtworkError("Artwork storage is not configured.");
  return new GcsObjectStore({ buckets: { EVENTS_ARTWORK: bucket } });
}

/** Injected by tests with a fake implementing the same contract. */
let artworkStoreFactory: (() => ObjectStore) | null = null;
export function __setArtworkObjectStoreForTests(factory: (() => ObjectStore) | null): void {
  artworkStoreFactory = factory;
}
function objectStore(): ObjectStore {
  return artworkStoreFactory ? artworkStoreFactory() : gcsArtworkStore();
}

export function artworkStoreDir(): string | null {
  if (!isPreviewEnabled()) return null;
  const dir = process.env.EVENTS_DEV_ARTWORK_DIR?.trim();
  return dir ? path.resolve(dir) : null;
}

export function artworkStoreAvailable(): boolean {
  const adapter = artworkAdapter();
  if (adapter === "gcs") return true;
  if (adapter === "development") return artworkStoreDir() !== null;
  return false;
}

/** The canonical object-store key for artwork, built by `createOriginalObjectRef`:
 *  `v1/events-artwork/<eventId>/<objectId>/original.<ext>`. Pinned here as a
 *  pattern because the READ path must be able to refuse a name nothing in this
 *  module could have produced, without trusting the caller's string. */
const CANONICAL_KEY = new RegExp(
  "^v1/events-artwork/"
  + "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/"
  + "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/"
  + "original\\.(png|jpg|webp)$",
);

export function isArtworkObjectName(name: string): boolean {
  // Both shapes are readable. The development adapter's content-addressed name
  // predates this and still points at artwork on existing previews; refusing it
  // would blank a picture that is sitting there working.
  return CANONICAL_KEY.test(name) || OBJECT_NAME.test(name);
}

/** Where a page links to see the artwork. Same-origin and development-only;
 *  the Cloud Storage version of this mints a short-lived signed URL instead. */
export function artworkUrl(objectName: string): string | null {
  return isArtworkObjectName(objectName) ? `/api/events-artwork/${objectName}` : null;
}

/**
 * Store one uploaded image and return the object NAME to record on the event.
 *
 * The name is `events/<eventId>/<sha256-of-the-bytes>.<ext>`. Content-addressed,
 * so re-uploading the same image is idempotent and a replaced image never
 * overwrites the bytes another row still points at.
 */
export async function storeArtwork(eventId: string, file: File): Promise<string> {
  const adapter = artworkAdapter();
  if (!adapter) throw new ArtworkError("Artwork storage is not configured on this deployment.");
  const bytes = await validatedArtwork(eventId, file);
  return adapter === "gcs"
    ? storeArtworkInObjectStore(eventId, bytes)
    : storeArtworkOnDisk(eventId, bytes);
}

interface ValidatedArtwork {
  readonly bytes: Buffer;
  readonly format: (typeof FORMATS)[number];
}

/**
 * Everything that must be true of the bytes before any adapter sees them.
 *
 * The declared content type is chosen by the caller, so it is checked against
 * the file's own leading bytes as well; a `.png` full of something else is
 * refused whatever the browser said it was.
 */
async function validatedArtwork(eventId: string, file: File): Promise<ValidatedArtwork> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(eventId)) {
    throw new ArtworkError("Artwork can only be attached to an existing event.");
  }
  if (file.size === 0) throw new ArtworkError("That file is empty.");
  if (file.size > MAX_BYTES) {
    throw new ArtworkError(`Artwork must be ${MAX_BYTES / 1024 / 1024} MB or smaller.`);
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  // Re-checked against the BYTES, not only the declared size: a caller controls
  // `file.size` as much as it controls `file.type`.
  if (bytes.length === 0) throw new ArtworkError("That file is empty.");
  if (bytes.length > MAX_BYTES) {
    throw new ArtworkError(`Artwork must be ${MAX_BYTES / 1024 / 1024} MB or smaller.`);
  }
  const format = FORMATS.find((f) =>
    f.type === file.type && f.magic.every((byte, i) => bytes[i] === byte));
  if (!format) {
    throw new ArtworkError("Artwork must be a PNG, JPEG or WebP image.");
  }
  return { bytes, format };
}

/**
 * Cloud Storage. A FRESH object id every time, written with generation-match 0,
 * so this call can only create — it can never overwrite the object the event is
 * currently showing. If it throws, the event keeps the artwork it had.
 */
async function storeArtworkInObjectStore(
  eventId: string,
  { bytes, format }: ValidatedArtwork,
): Promise<string> {
  const ref: OriginalObjectRef = createOriginalObjectRef({
    dataClass: "EVENTS_ARTWORK",
    scopeId: eventId,
    objectId: randomUUID(),
    format: format.format,
  });
  await objectStore().writeOriginal(ref, bytes, {
    contentType: format.type,
    minBytes: 1,
    maxBytes: MAX_BYTES,
  });
  if (!isArtworkObjectName(ref.key)) {
    // The key this module just built must satisfy the same pattern the read
    // path enforces, or neither is trustworthy.
    throw new ArtworkError("Could not store that artwork.");
  }
  return ref.key;
}

/** The development stand-in, unchanged: content-addressed bytes on disk. */
async function storeArtworkOnDisk(
  eventId: string,
  { bytes, format }: ValidatedArtwork,
): Promise<string> {
  const dir = artworkStoreDir();
  if (!dir) throw new ArtworkError("Artwork storage is not configured on this preview.");
  const digest = createHash("sha256").update(bytes).digest("hex");
  const objectName = `events/${eventId}/${digest}.${format.extension}`;
  // Belt and braces: the name this module just built must satisfy the same
  // pattern the read path enforces, or neither is trustworthy.
  if (!isArtworkObjectName(objectName)) throw new ArtworkError("Could not store that artwork.");

  const target = path.join(dir, objectName);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, bytes);
  return objectName;
}

/** Read stored bytes back, for the development read route. Returns null rather
 *  than throwing for anything missing, so the route answers one 404 for "no
 *  such object" and "not a name we could have written" alike. */
export async function readArtwork(objectName: string): Promise<{ bytes: Buffer; type: string } | null> {
  const dir = artworkStoreDir();
  if (!dir || !isArtworkObjectName(objectName)) return null;
  const target = path.join(dir, objectName);
  // The regex already makes traversal unrepresentable; this re-checks the
  // resolved path anyway, because a guarantee that rests on one regex being
  // right for ever is not a guarantee.
  if (!target.startsWith(`${dir}${path.sep}`)) return null;
  const extension = path.extname(target).slice(1);
  const format = FORMATS.find((f) => f.extension === extension);
  if (!format) return null;
  try {
    return { bytes: await readFile(target), type: format.type };
  } catch {
    return null;
  }
}

/**
 * A short-lived, generation-pinned URL for artwork held in Cloud Storage.
 *
 * Minted per request and never stored: a signed URL expires, and a row that
 * kept one would rot — the same reason the event row holds a NAME. The exact
 * generation is read first, so a URL always refers to the bytes that were
 * there when it was made, and never to whatever is there later.
 *
 * Returns null for anything this module could not have written, for the
 * development name shape, and for an object that is not there — the caller
 * turns all three into the same 404 rather than a probe for what exists.
 */
export async function artworkSignedUrl(objectName: string): Promise<string | null> {
  if (artworkAdapter() !== "gcs" || !CANONICAL_KEY.test(objectName)) return null;
  const parts = objectName.split("/");
  const format = FORMATS.find((f) => objectName.endsWith(`.${f.extension}`));
  if (!format || parts.length !== 5) return null;

  const ref = createOriginalObjectRef({
    dataClass: "EVENTS_ARTWORK",
    scopeId: parts[2] as string,
    objectId: parts[3] as string,
    format: format.format,
  });
  // Rebuilt from the parsed parts and compared, so a name that merely LOOKS
  // canonical cannot address an object this module would not have chosen.
  if (ref.key !== objectName) return null;

  try {
    const store = objectStore();
    const metadata = await store.stat(ref);
    if (!metadata) return null;
    const authorization = await store.createReadAuthorization(
      ref,
      metadata.generation,
      Math.min(300, MAX_SIGNED_URL_TTL_SECONDS),
    );
    return authorization.url;
  } catch {
    // An unavailable store is not a missing object, but the customer-facing
    // answer is the same: no picture, and the page still renders.
    return null;
  }
}
