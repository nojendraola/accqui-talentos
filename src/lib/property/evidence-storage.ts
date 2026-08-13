// The evidence object store, behind a narrow seam. SERVER-ONLY.
//
// ── WHY A SEAM, AND WHY A SMALL ONE ────────────────────────────────────────
// Prompt 5's investigation established that the current runtime can commit
// original video but cannot decode it, so a decode-capable worker — and with it
// very likely a second object store — arrives with the analysis derivative.
// When that happens, the property domain must not have to change.
//
// So this is deliberately a handful of capabilities, not a cloud-abstraction
// framework. It exists to stop Supabase Storage SDK calls spreading through
// actions and components, and for no other reason. Anything a single provider
// happens to support but the interface cannot express is a sign the interface is
// right and the caller is reaching too far.

import { supabaseAdmin } from "@/lib/supabase/admin";
import { PROPERTY_EVIDENCE_BUCKET } from "./media";
import { isBrowserReadableDerivative, type EvidenceDerivativeKind } from "./media-access";
import type { StorageProvider } from "./video";

/** One short-lived authorisation to write ONE predetermined object key. */
export interface UploadAuthorization {
  provider: StorageProvider;
  bucket: string;
  path: string;
  token: string;
  /**
   * The full signed destination.
   *
   * Browsers use `uploadToSignedUrl(path, token, …)` and only need the token;
   * an out-of-process writer like the media worker has no Supabase SDK and PUTs
   * to this URL directly. Both address exactly one predetermined key.
   */
  signedUrl: string;
}

export interface ObjectStat {
  sizeBytes: number;
  /** The provider's declared type. NEVER trust this — probe the bytes. */
  declaredContentType: string | null;
}

export interface EvidenceObjectStorage {
  readonly provider: StorageProvider;
  /**
   * Mint a write authorisation for exactly one ORIGINAL key.
   *
   * Implementations MUST NOT enable upsert: refusing a second write to an
   * existing key is what stops a replayed token swapping committed bytes.
   */
  createUploadAuthorization(path: string): Promise<UploadAuthorization | null>;
  /**
   * Mint a write authorisation for exactly one DERIVATIVE key.
   *
   * Separate method, not a boolean, so an original can never be minted
   * overwritable by passing the wrong argument — the distinction that protects
   * evidence is structural rather than a parameter someone has to get right.
   *
   * Derivatives ARE overwritable because they are regenerable and outside the
   * integrity claim. Measured against the live bucket (§21): upsert has to be
   * baked into the TOKEN — `x-upsert: true` on the PUT is ignored, and minting
   * without upsert is refused outright once the object exists, so a retry after
   * a partial success could never have uploaded at all.
   */
  createDerivativeUploadAuthorization(path: string): Promise<UploadAuthorization | null>;
  statObject(path: string): Promise<ObjectStat | null>;
  readObject(path: string): Promise<Buffer | null>;
  createReadAuthorization(path: string, ttlSeconds: number): Promise<string | null>;
  /**
   * Mint a read for a DERIVATIVE, and only for a browser-facing kind.
   *
   * Separate from `createReadAuthorization` on purpose. That one is the internal
   * capability — the media worker's input, the callback's verification read —
   * and it takes any path because internal callers legitimately need the
   * original and the analysis copy. This one is what a user-facing path may
   * call, and it refuses the internal kinds outright.
   *
   * The KIND is the argument, not a permission flag, so a caller cannot ask for
   * "the object at this path" and have it work. Passing PHOTO_ANALYSIS or
   * VIDEO_ANALYSIS here returns null however well-authorised the caller is.
   */
  createDerivativeReadAuthorization(
    kind: EvidenceDerivativeKind,
    path: string,
    ttlSeconds: number,
  ): Promise<string | null>;
  deleteObject(path: string): Promise<boolean>;
  writeDerivative(path: string, bytes: Buffer, contentType: string): Promise<boolean>;
}

class SupabaseEvidenceStorage implements EvidenceObjectStorage {
  readonly provider: StorageProvider = "SUPABASE";

  private bucket() {
    return supabaseAdmin().storage.from(PROPERTY_EVIDENCE_BUCKET);
  }

  async createUploadAuthorization(path: string): Promise<UploadAuthorization | null> {
    // No upsert option is passed, so the token cannot overwrite an existing
    // object. Verified against the live bucket: a replay returns
    // "The resource already exists", and a different key returns
    // "Invalid signature".
    return this.mint(path, false);
  }

  async createDerivativeUploadAuthorization(path: string): Promise<UploadAuthorization | null> {
    return this.mint(path, true);
  }

  private async mint(path: string, upsert: boolean): Promise<UploadAuthorization | null> {
    const { data, error } = await this.bucket().createSignedUploadUrl(
      path,
      upsert ? { upsert: true } : undefined,
    );
    if (error || !data) {
      console.error("[evidence-storage] upload mint failed:", error?.message);
      return null;
    }
    return {
      provider: this.provider,
      bucket: PROPERTY_EVIDENCE_BUCKET,
      path,
      token: data.token,
      signedUrl: new URL(data.signedUrl, process.env.NEXT_PUBLIC_SUPABASE_URL ?? "https://localhost").toString(),
    };
  }

  async statObject(path: string): Promise<ObjectStat | null> {
    const slash = path.lastIndexOf("/");
    const prefix = slash > 0 ? path.slice(0, slash) : "";
    const name = slash > 0 ? path.slice(slash + 1) : path;
    const { data, error } = await this.bucket().list(prefix, { search: name, limit: 1 });
    if (error || !data || data.length === 0) return null;
    const entry = data.find((e) => e.name === name);
    if (!entry) return null;
    const meta = entry.metadata as { size?: number; mimetype?: string } | null;
    return {
      sizeBytes: Number(meta?.size ?? 0),
      declaredContentType: meta?.mimetype ?? null,
    };
  }

  /**
   * Read the whole object.
   *
   * The Supabase client has no streaming download, so the object is buffered
   * once. That is why the video ceiling is bounded at 100 MB — a limit chosen so
   * this stays a single bounded allocation. When streaming is genuinely needed
   * (larger media, or hashing during transcode), it belongs in the worker that
   * already has to hold the bytes anyway.
   */
  async readObject(path: string): Promise<Buffer | null> {
    const { data, error } = await this.bucket().download(path);
    if (error || !data) return null;
    return Buffer.from(await data.arrayBuffer());
  }

  async createReadAuthorization(path: string, ttlSeconds: number): Promise<string | null> {
    const { data, error } = await this.bucket().createSignedUrl(path, ttlSeconds);
    if (error || !data) return null;
    return data.signedUrl;
  }

  async createDerivativeReadAuthorization(
    kind: EvidenceDerivativeKind,
    path: string,
    ttlSeconds: number,
  ): Promise<string | null> {
    // The gate, restated at the seam rather than trusted from the caller. Two
    // independent refusals for the same thing is the point: a future helper that
    // forgets the guard still cannot mint an internal derivative read.
    if (!isBrowserReadableDerivative(kind)) {
      console.error("[evidence-storage] refused a read for an internal derivative kind");
      return null;
    }
    if (!path) return null;
    return this.createReadAuthorization(path, ttlSeconds);
  }

  async deleteObject(path: string): Promise<boolean> {
    const { error } = await this.bucket().remove([path]);
    return !error;
  }

  async writeDerivative(path: string, bytes: Buffer, contentType: string): Promise<boolean> {
    // Derivatives ARE upsertable, unlike originals: they are regenerable and
    // outside the integrity claim, so a retrying worker must be able to rewrite
    // one without creating a duplicate object.
    const { error } = await this.bucket().upload(path, bytes, { contentType, upsert: true });
    return !error;
  }
}

const supabaseStorage = new SupabaseEvidenceStorage();

/**
 * The store for new evidence. System configuration, never a client choice.
 *
 * A future `GoogleCloudEvidenceStorage` slots in here; existing rows keep
 * reading through the provider recorded on the row rather than by guessing from
 * the object path.
 */
export function evidenceStorage(): EvidenceObjectStorage {
  return supabaseStorage;
}

/** Resolve the store a stored row was written to. */
export function evidenceStorageFor(provider: string | null): EvidenceObjectStorage {
  // Only one provider exists today; an unknown value must not silently fall
  // through to the wrong store, so it fails loudly at the call site instead.
  if (provider && provider !== "SUPABASE") {
    throw new Error(`no evidence storage implementation for provider ${provider}`);
  }
  return supabaseStorage;
}
