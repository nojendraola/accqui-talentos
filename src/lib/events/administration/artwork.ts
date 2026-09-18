// Official event artwork — a DEVELOPMENT STAND-IN FOR CLOUD STORAGE.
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
// SIMULATED: the storage itself. Bytes go to a directory on this machine, named
// by EVENTS_DEV_ARTWORK_DIR, and are served back by a development-only route on
// this same origin. There is no bucket, no IAM, no signed URL, no lifecycle
// policy, no CDN and no Cloud Storage credential anywhere in this codebase.
// Nothing here is evidence that hosted artwork storage works, and it must never
// be reported as such. The real one is plan item 3's "Artwork storage (Cloud
// Storage)", and it is not built.
//
// ── WHY BYTES AT ALL, RATHER THAN A TEXT FIELD ─────────────────────────────
// Because "create an event with its official artwork" is the workflow being
// built, and a staff member cannot perform it by typing an opaque object name
// that nothing would resolve. A stand-in that exercises the real shape — server
// chooses the path, row stores the name, read path mints a URL — is what makes
// the eventual swap to Cloud Storage a change of one module.

import "server-only";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { isPreviewEnabled } from "@/lib/events/preview-fixtures";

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
  { type: "image/png", extension: "png", magic: [0x89, 0x50, 0x4e, 0x47] },
  { type: "image/jpeg", extension: "jpg", magic: [0xff, 0xd8, 0xff] },
  { type: "image/webp", extension: "webp", magic: [0x52, 0x49, 0x46, 0x46] },
] as const;

const MAX_BYTES = 5 * 1024 * 1024;

/** An object name this module could have produced: the fixed prefix, a UUID
 *  event id, a 64-character digest and a known extension. Anything else is
 *  refused before it reaches the filesystem, so `..`, an absolute path and a
 *  name pointing at another event are all unrepresentable rather than filtered. */
const OBJECT_NAME =
  /^events\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/[0-9a-f]{64}\.(png|jpg|webp)$/;

export function artworkStoreDir(): string | null {
  if (!isPreviewEnabled()) return null;
  const dir = process.env.EVENTS_DEV_ARTWORK_DIR?.trim();
  return dir ? path.resolve(dir) : null;
}

export function artworkStoreAvailable(): boolean {
  return artworkStoreDir() !== null;
}

export function isArtworkObjectName(name: string): boolean {
  return OBJECT_NAME.test(name);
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
  const dir = artworkStoreDir();
  if (!dir) throw new ArtworkError("Artwork storage is not configured on this preview.");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(eventId)) {
    throw new ArtworkError("Artwork can only be attached to an existing event.");
  }
  if (file.size === 0) throw new ArtworkError("That file is empty.");
  if (file.size > MAX_BYTES) {
    throw new ArtworkError(`Artwork must be ${MAX_BYTES / 1024 / 1024} MB or smaller.`);
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  const format = FORMATS.find((f) =>
    f.type === file.type && f.magic.every((byte, i) => bytes[i] === byte));
  if (!format) {
    throw new ArtworkError("Artwork must be a PNG, JPEG or WebP image.");
  }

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
