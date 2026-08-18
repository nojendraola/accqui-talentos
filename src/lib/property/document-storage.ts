// The Tenancy Documents object store, behind a narrow seam. SERVER-ONLY.
//
// Mirrors `evidence-storage.ts`, but a document has TWO private buckets and a
// promotion between them: the ORIGINAL is uploaded to `property-documents-
// quarantine`, scanned there, and only a CLEAN result copies the immutable bytes
// into `property-documents-clean`. A download URL is only ever minted against the
// CLEAN bucket, and only for a READY row — no clean copy exists before then.
//
// Neither bucket has a storage.objects policy (0042), so the browser can reach an
// object only through a short-lived server-minted signed URL. The upload
// authorisation DOES expose bucket+path (the browser's `uploadToSignedUrl` needs
// them); the guarantee is narrower and structural — the path is server-chosen
// from validated UUIDs, scoped to one key, and minted WITHOUT upsert so a replay
// cannot swap committed bytes.

import "server-only";

import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  DOCUMENT_CLEAN_BUCKET,
  DOCUMENT_QUARANTINE_BUCKET,
} from "./documents";
import type { StorageProvider } from "./video";

/** One short-lived authorisation to write ONE predetermined quarantine key. */
export interface DocumentUploadAuthorization {
  provider: StorageProvider;
  bucket: string;
  path: string;
  token: string;
  signedUrl: string;
}

export interface DocumentObjectStat {
  sizeBytes: number;
  /** The provider's declared type. NEVER trust this — probe the bytes. */
  declaredContentType: string | null;
}

export interface StoredObjectRef {
  /** Relative key within the bucket (e.g. `properties/<p>/documents/<d>/original.pdf`). */
  path: string;
  /** True for a file, false for a sub-folder (Supabase lists both). */
  isFile: boolean;
}

export interface DocumentObjectStorage {
  readonly provider: StorageProvider;
  /**
   * Mint a write authorisation for exactly one ORIGINAL key in QUARANTINE.
   * Upsert is never enabled: a second write to an existing key is refused, which
   * is what stops a replayed token swapping committed bytes.
   */
  createUploadAuthorization(path: string): Promise<DocumentUploadAuthorization | null>;
  /** Stat the quarantine object (declared size/type — verify against the bytes). */
  statQuarantineObject(path: string): Promise<DocumentObjectStat | null>;
  /** Buffer the whole quarantine object, for finalisation hashing + scan input. */
  readQuarantineObject(path: string): Promise<Buffer | null>;
  /**
   * Copy the immutable original from QUARANTINE into CLEAN at the same key. No
   * upsert on the clean write: a clean object is written exactly once, on the
   * one CLEAN promotion. Returns false on any failure (promotion must fail
   * closed — the caller does NOT transition to READY).
   */
  promoteToClean(path: string): Promise<boolean>;
  /** Mint a short-lived READ url against CLEAN. Provider-enforced TTL. */
  createCleanReadAuthorization(path: string, ttlSeconds: number): Promise<string | null>;
  /** Delete a quarantine object (finalisation cleanup, reaper, purge). */
  deleteQuarantineObject(path: string): Promise<boolean>;
  /** Delete a clean object (purge). */
  deleteCleanObject(path: string): Promise<boolean>;
  /** List quarantine objects under a prefix, for the orphan sweep. Bounded. */
  listQuarantine(prefix: string, limit: number, offset: number): Promise<StoredObjectRef[]>;
}

class SupabaseDocumentStorage implements DocumentObjectStorage {
  readonly provider: StorageProvider = "SUPABASE";

  private quarantine() {
    return supabaseAdmin().storage.from(DOCUMENT_QUARANTINE_BUCKET);
  }

  private clean() {
    return supabaseAdmin().storage.from(DOCUMENT_CLEAN_BUCKET);
  }

  async createUploadAuthorization(path: string): Promise<DocumentUploadAuthorization | null> {
    const { data, error } = await this.quarantine().createSignedUploadUrl(path);
    if (error || !data) {
      console.error("[document-storage] upload mint failed:", error?.message);
      return null;
    }
    return {
      provider: this.provider,
      bucket: DOCUMENT_QUARANTINE_BUCKET,
      path,
      token: data.token,
      signedUrl: new URL(
        data.signedUrl,
        process.env.NEXT_PUBLIC_SUPABASE_URL ?? "https://localhost",
      ).toString(),
    };
  }

  async statQuarantineObject(path: string): Promise<DocumentObjectStat | null> {
    const slash = path.lastIndexOf("/");
    const prefix = slash > 0 ? path.slice(0, slash) : "";
    const name = slash > 0 ? path.slice(slash + 1) : path;
    const { data, error } = await this.quarantine().list(prefix, { search: name, limit: 1 });
    if (error || !data || data.length === 0) return null;
    const entry = data.find((e) => e.name === name);
    if (!entry) return null;
    const meta = entry.metadata as { size?: number; mimetype?: string } | null;
    return { sizeBytes: Number(meta?.size ?? 0), declaredContentType: meta?.mimetype ?? null };
  }

  async readQuarantineObject(path: string): Promise<Buffer | null> {
    const { data, error } = await this.quarantine().download(path);
    if (error || !data) return null;
    return Buffer.from(await data.arrayBuffer());
  }

  private async statCleanObject(path: string): Promise<{ sizeBytes: number } | null> {
    const slash = path.lastIndexOf("/");
    const prefix = slash > 0 ? path.slice(0, slash) : "";
    const name = slash > 0 ? path.slice(slash + 1) : path;
    const { data, error } = await this.clean().list(prefix, { search: name, limit: 1 });
    if (error || !data) return null;
    const entry = data.find((e) => e.name === name);
    if (!entry) return null;
    const meta = entry.metadata as { size?: number } | null;
    return { sizeBytes: Number(meta?.size ?? 0) };
  }

  async promoteToClean(path: string): Promise<boolean> {
    const bytes = await this.readQuarantineObject(path);
    if (!bytes) return false;
    // No upsert — a clean original is write-once. A first write succeeds; a retry
    // (the promote RPC failed after the copy) is refused because the object
    // exists. That refusal is IDEMPOTENT, not a failure: verify the committed
    // object's size matches the bytes we hold and treat it as promoted, so the
    // retry proceeds to promote_property_document and reaches READY rather than
    // looping on PROMOTE_FAILED.
    const { error } = await this.clean().upload(path, bytes, { upsert: false });
    if (!error) return true;
    const existing = await this.statCleanObject(path);
    return existing !== null && existing.sizeBytes === bytes.length;
  }

  async createCleanReadAuthorization(path: string, ttlSeconds: number): Promise<string | null> {
    if (!path) return null;
    const { data, error } = await this.clean().createSignedUrl(path, ttlSeconds);
    if (error || !data) return null;
    return data.signedUrl;
  }

  async deleteQuarantineObject(path: string): Promise<boolean> {
    const { error } = await this.quarantine().remove([path]);
    return !error;
  }

  async deleteCleanObject(path: string): Promise<boolean> {
    const { error } = await this.clean().remove([path]);
    return !error;
  }

  async listQuarantine(prefix: string, limit: number, offset: number): Promise<StoredObjectRef[]> {
    const { data, error } = await this.quarantine().list(prefix, { limit, offset });
    if (error || !data) return [];
    return data
      .filter((e) => e.name)
      .map((e) => ({
        path: prefix ? `${prefix}/${e.name}` : e.name,
        // Supabase gives files a `metadata` object and folders none.
        isFile: Boolean(e.metadata),
      }));
  }
}

const supabaseDocumentStorage = new SupabaseDocumentStorage();

/** The store for tenancy documents. System configuration, never a client choice. */
export function documentStorage(): DocumentObjectStorage {
  return supabaseDocumentStorage;
}
