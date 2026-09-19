import "server-only";

import { createHash } from "node:crypto";
import {
  MAX_OBJECT_BYTES,
  MAX_SIGNED_URL_TTL_SECONDS,
  OBJECT_FORMATS,
  createDerivativeObjectRef,
  createGcsObjectStoreFromEnv,
  createOriginalObjectRef,
  selectObjectStores,
  uploadConstraintsFor,
  type ObjectFormat,
  type ObjectStore,
  type StoredObjectMetadata,
  type StoredObjectRef,
} from "@/lib/storage";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  PROPERTY_EVIDENCE_BUCKET,
  PROPERTY_PHOTO_MAX_BYTES,
  PROPERTY_PHOTO_UPLOAD_TTL_MINUTES,
} from "./media";
import { isBrowserReadableDerivative, type EvidenceDerivativeKind } from "./media-access";
import { PROPERTY_VIDEO_MAX_BYTES, type StorageProvider } from "./video";

/** One short-lived authorisation to write ONE predetermined object key. */
export interface UploadAuthorization {
  provider: StorageProvider;
  bucket: string;
  path: string;
  token: string;
  /** Provider-native signed destination for server and worker uploads. */
  signedUrl: string;
}

export interface ObjectStat {
  sizeBytes: number;
  /** The provider's declared type. NEVER trust this — probe the bytes. */
  declaredContentType: string | null;
}

export interface EvidenceObjectStorage {
  readonly provider: StorageProvider;
  createUploadAuthorization(path: string): Promise<UploadAuthorization | null>;
  createDerivativeUploadAuthorization(path: string): Promise<UploadAuthorization | null>;
  statObject(path: string): Promise<ObjectStat | null>;
  readObject(path: string): Promise<Buffer | null>;
  createReadAuthorization(path: string, ttlSeconds: number): Promise<string | null>;
  createDerivativeReadAuthorization(
    kind: EvidenceDerivativeKind,
    path: string,
    ttlSeconds: number,
  ): Promise<string | null>;
  deleteObject(path: string): Promise<boolean>;
  writeDerivative(path: string, bytes: Buffer, contentType: string): Promise<boolean>;
}

export type EvidenceParityOperation =
  | "STAT"
  | "READ"
  | "SIGNED_READ"
  | "DERIVATIVE_SIGNED_READ"
  | "DERIVATIVE_WRITE"
  | "DELETE";

export type EvidenceParityStatus =
  | "MATCH"
  | "MISMATCH"
  | "PRIMARY_MISSING"
  | "SHADOW_MISSING"
  | "SHADOW_UNAVAILABLE"
  | "PRIMARY_WRITE_FAILED"
  | "SHADOW_WRITE_FAILED";

/** Deliberately identifier-free: no paths, keys, UUIDs, URLs or error text. */
export interface EvidenceParityEvent {
  readonly domain: "PROPERTY_EVIDENCE";
  readonly operation: EvidenceParityOperation;
  readonly status: EvidenceParityStatus;
  readonly authoritativeProvider: "SUPABASE";
  readonly shadowProvider: "GCS";
}

export type EvidenceParityLogger = (event: EvidenceParityEvent) => void;

export class SupabaseEvidenceStorage implements EvidenceObjectStorage {
  readonly provider = "SUPABASE" as const;

  private bucket() {
    return supabaseAdmin().storage.from(PROPERTY_EVIDENCE_BUCKET);
  }

  createUploadAuthorization(path: string): Promise<UploadAuthorization | null> {
    return this.mint(path, false);
  }

  createDerivativeUploadAuthorization(path: string): Promise<UploadAuthorization | null> {
    return this.mint(path, true);
  }

  private async mint(path: string, upsert: boolean): Promise<UploadAuthorization | null> {
    const { data, error } = await this.bucket().createSignedUploadUrl(
      path,
      upsert ? { upsert: true } : undefined,
    );
    if (error || !data) {
      console.error("[evidence-storage] Supabase upload authorisation failed");
      return null;
    }
    return {
      provider: this.provider,
      bucket: PROPERTY_EVIDENCE_BUCKET,
      path,
      token: data.token,
      signedUrl: new URL(
        data.signedUrl,
        process.env.NEXT_PUBLIC_SUPABASE_URL ?? "https://localhost",
      ).toString(),
    };
  }

  async statObject(path: string): Promise<ObjectStat | null> {
    const slash = path.lastIndexOf("/");
    const prefix = slash > 0 ? path.slice(0, slash) : "";
    const name = slash > 0 ? path.slice(slash + 1) : path;
    const { data, error } = await this.bucket().list(prefix, { search: name, limit: 1 });
    if (error || !data || data.length === 0) return null;
    const entry = data.find((candidate) => candidate.name === name);
    if (!entry) return null;
    const metadata = entry.metadata as { size?: number; mimetype?: string } | null;
    return {
      sizeBytes: Number(metadata?.size ?? 0),
      declaredContentType: metadata?.mimetype ?? null,
    };
  }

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
    if (!isBrowserReadableDerivative(kind)) {
      console.error("[evidence-storage] refused an internal derivative read");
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
    const { error } = await this.bucket().upload(path, bytes, { contentType, upsert: true });
    return !error;
  }
}

/** Property-domain translation onto the strict provider-neutral GCS contract. */
export class GcsEvidenceStorage implements EvidenceObjectStorage {
  readonly provider = "GCS" as const;

  constructor(
    private readonly store: ObjectStore,
    private readonly bucketName: string,
  ) {
    if (store.provider !== "GCS" || !bucketName) {
      throw new Error("invalid GCS property evidence configuration");
    }
  }

  async createUploadAuthorization(path: string): Promise<UploadAuthorization | null> {
    try {
      const ref = propertyEvidenceRef(path);
      if (ref.purpose !== "ORIGINAL") return null;
      const authorization = await this.store.createOriginalUploadAuthorization(
        ref,
        uploadConstraintsFor(ref, { maxBytes: originalMaximum(ref.format) }),
        PROPERTY_PHOTO_UPLOAD_TTL_MINUTES * 60,
      );
      return this.uploadAuthorization(path, authorization.url);
    } catch {
      return null;
    }
  }

  async createDerivativeUploadAuthorization(path: string): Promise<UploadAuthorization | null> {
    try {
      const ref = propertyEvidenceRef(path);
      if (ref.purpose !== "DERIVATIVE") return null;
      const constraints = uploadConstraintsFor(ref, { maxBytes: MAX_OBJECT_BYTES });
      const existing = await this.store.stat(ref);
      const authorization = existing
        ? await this.store.createDerivativeOverwriteAuthorization(
            ref,
            constraints,
            existing.generation,
            MAX_SIGNED_URL_TTL_SECONDS,
          )
        : await this.store.createDerivativeUploadAuthorization(
            ref,
            constraints,
            MAX_SIGNED_URL_TTL_SECONDS,
          );
      return this.uploadAuthorization(path, authorization.url);
    } catch {
      return null;
    }
  }

  async statObject(path: string): Promise<ObjectStat | null> {
    try {
      const metadata = await this.store.stat(propertyEvidenceRef(path));
      return metadata ? publicStat(metadata) : null;
    } catch {
      return null;
    }
  }

  async readObject(path: string): Promise<Buffer | null> {
    try {
      const ref = propertyEvidenceRef(path);
      const metadata = await this.store.stat(ref);
      return metadata ? await this.store.read(ref, metadata.generation) : null;
    } catch {
      return null;
    }
  }

  async createReadAuthorization(path: string, ttlSeconds: number): Promise<string | null> {
    try {
      const ref = propertyEvidenceRef(path);
      const metadata = await this.store.stat(ref);
      if (!metadata) return null;
      const boundedTtl = Math.min(ttlSeconds, MAX_SIGNED_URL_TTL_SECONDS);
      return (await this.store.createReadAuthorization(ref, metadata.generation, boundedTtl)).url;
    } catch {
      return null;
    }
  }

  async createDerivativeReadAuthorization(
    kind: EvidenceDerivativeKind,
    path: string,
    ttlSeconds: number,
  ): Promise<string | null> {
    if (!isBrowserReadableDerivative(kind)) return null;
    try {
      const ref = propertyEvidenceRef(path);
      if (ref.purpose !== "DERIVATIVE") return null;
      return this.createReadAuthorization(path, ttlSeconds);
    } catch {
      return null;
    }
  }

  async deleteObject(path: string): Promise<boolean> {
    try {
      const ref = propertyEvidenceRef(path);
      const metadata = await this.store.stat(ref);
      return metadata ? await this.store.delete(ref, metadata.generation) : true;
    } catch {
      return false;
    }
  }

  async writeDerivative(path: string, bytes: Buffer, contentType: string): Promise<boolean> {
    try {
      const ref = propertyEvidenceRef(path);
      if (
        ref.purpose !== "DERIVATIVE"
        || OBJECT_FORMATS[ref.format].contentType !== contentType
      ) {
        return false;
      }
      const constraints = uploadConstraintsFor(ref, { maxBytes: MAX_OBJECT_BYTES });
      const existing = await this.store.stat(ref);
      if (existing) {
        await this.store.overwriteDerivative(ref, bytes, constraints, existing.generation);
      } else {
        await this.store.writeDerivative(ref, bytes, constraints);
      }
      return true;
    } catch {
      return false;
    }
  }

  private uploadAuthorization(path: string, signedUrl: string): UploadAuthorization {
    return {
      provider: this.provider,
      bucket: this.bucketName,
      path,
      // GCS signs the URL itself; it has no separate Supabase-style token.
      token: "",
      signedUrl,
    };
  }
}

/**
 * Supabase remains authoritative. GCS is observed or mirrored without fallback,
 * so a shadow outage cannot change a user-visible result.
 */
export class DualReadEvidenceStorage implements EvidenceObjectStorage {
  readonly provider = "SUPABASE" as const;

  constructor(
    private readonly authoritative: EvidenceObjectStorage,
    private readonly shadow: EvidenceObjectStorage,
    private readonly log: EvidenceParityLogger = defaultParityLogger,
  ) {
    if (authoritative.provider !== "SUPABASE" || shadow.provider !== "GCS") {
      throw new Error("dual-read evidence storage requires Supabase then GCS");
    }
  }

  createUploadAuthorization(path: string): Promise<UploadAuthorization | null> {
    return this.authoritative.createUploadAuthorization(path);
  }

  createDerivativeUploadAuthorization(path: string): Promise<UploadAuthorization | null> {
    return this.authoritative.createDerivativeUploadAuthorization(path);
  }

  async statObject(path: string): Promise<ObjectStat | null> {
    const primary = await this.authoritative.statObject(path);
    await this.observe(
      "STAT",
      async () => statParity(primary, await this.shadow.statObject(path)),
    );
    return primary;
  }

  async readObject(path: string): Promise<Buffer | null> {
    const primary = await this.authoritative.readObject(path);
    await this.observe(
      "READ",
      async () => bytesParity(primary, await this.shadow.readObject(path)),
    );
    return primary;
  }

  async createReadAuthorization(path: string, ttlSeconds: number): Promise<string | null> {
    const result = await this.authoritative.createReadAuthorization(path, ttlSeconds);
    const primary = await this.authoritative.statObject(path);
    await this.observe(
      "SIGNED_READ",
      async () => statParity(primary, await this.shadow.statObject(path)),
    );
    return result;
  }

  async createDerivativeReadAuthorization(
    kind: EvidenceDerivativeKind,
    path: string,
    ttlSeconds: number,
  ): Promise<string | null> {
    const result = await this.authoritative.createDerivativeReadAuthorization(kind, path, ttlSeconds);
    if (!result) return null;
    const primary = await this.authoritative.statObject(path);
    await this.observe(
      "DERIVATIVE_SIGNED_READ",
      async () => statParity(primary, await this.shadow.statObject(path)),
    );
    return result;
  }

  async deleteObject(path: string): Promise<boolean> {
    const primary = await this.authoritative.deleteObject(path);
    if (!primary) {
      this.emit("DELETE", "MISMATCH");
      return false;
    }
    try {
      const shadow = await this.shadow.deleteObject(path);
      this.emit("DELETE", shadow ? "MATCH" : "MISMATCH");
    } catch {
      this.emit("DELETE", "SHADOW_UNAVAILABLE");
    }
    return primary;
  }

  async writeDerivative(path: string, bytes: Buffer, contentType: string): Promise<boolean> {
    const primary = await this.authoritative.writeDerivative(path, bytes, contentType);
    if (!primary) {
      this.emit("DERIVATIVE_WRITE", "PRIMARY_WRITE_FAILED");
      return false;
    }
    try {
      const shadow = await this.shadow.writeDerivative(path, bytes, contentType);
      this.emit("DERIVATIVE_WRITE", shadow ? "MATCH" : "SHADOW_WRITE_FAILED");
    } catch {
      this.emit("DERIVATIVE_WRITE", "SHADOW_WRITE_FAILED");
    }
    return true;
  }

  private async observe(
    operation: EvidenceParityOperation,
    comparison: () => Promise<EvidenceParityStatus>,
  ): Promise<void> {
    try {
      this.emit(operation, await comparison());
    } catch {
      this.emit(operation, "SHADOW_UNAVAILABLE");
    }
  }

  private emit(operation: EvidenceParityOperation, status: EvidenceParityStatus): void {
    this.log(Object.freeze({
      domain: "PROPERTY_EVIDENCE",
      operation,
      status,
      authoritativeProvider: "SUPABASE",
      shadowProvider: "GCS",
    }));
  }
}

export function createEvidenceStorage(input: {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly supabase?: EvidenceObjectStorage;
  readonly gcs?: EvidenceObjectStorage;
  readonly parityLogger?: EvidenceParityLogger;
} = {}): EvidenceObjectStorage {
  const env = input.env ?? process.env;
  const selection = selectObjectStores<EvidenceObjectStorage>({
    env,
    factories: {
      supabase: () => input.supabase ?? supabaseStorage,
      gcs: () => input.gcs ?? createGcsEvidenceStorage(env),
    },
  });
  if (selection.mode === "dual-read") {
    if (!selection.shadow) throw new Error("dual-read object storage requires a shadow");
    return new DualReadEvidenceStorage(
      selection.authoritative,
      selection.shadow,
      input.parityLogger,
    );
  }
  return selection.authoritative;
}

const supabaseStorage = new SupabaseEvidenceStorage();

/** The store for new evidence. System configuration, never a client choice. */
export function evidenceStorage(): EvidenceObjectStorage {
  return createEvidenceStorage();
}

/** Resolve the store recorded on a historical row; never guess from its path. */
export function evidenceStorageFor(provider: string | null): EvidenceObjectStorage {
  if (!provider || provider === "SUPABASE") return supabaseStorage;
  if (provider === "GCS") {
    return createEvidenceStorage({
      env: { ...process.env, ACCQUI_OBJECT_STORE_MODE: "gcs" },
    });
  }
  throw new Error("no evidence storage implementation for the recorded provider");
}

function createGcsEvidenceStorage(
  env: Readonly<Record<string, string | undefined>>,
): GcsEvidenceStorage {
  const bucket = env.ACCQUI_GCS_PROPERTY_EVIDENCE_BUCKET?.trim();
  if (!bucket) throw new Error("GCS property evidence storage is not configured");
  return new GcsEvidenceStorage(createGcsObjectStoreFromEnv(env), bucket);
}

function defaultParityLogger(event: EvidenceParityEvent): void {
  console.info("[object-store-parity]", JSON.stringify(event));
}

function publicStat(metadata: StoredObjectMetadata): ObjectStat {
  return {
    sizeBytes: metadata.sizeBytes,
    declaredContentType: metadata.contentType,
  };
}

function statParity(left: ObjectStat | null, right: ObjectStat | null): EvidenceParityStatus {
  if (left === null && right === null) return "MATCH";
  if (left === null) return "PRIMARY_MISSING";
  if (right === null) return "SHADOW_MISSING";
  return left.sizeBytes === right.sizeBytes
    && left.declaredContentType === right.declaredContentType
    ? "MATCH"
    : "MISMATCH";
}

function bytesParity(left: Buffer | null, right: Buffer | null): EvidenceParityStatus {
  if (left === null && right === null) return "MATCH";
  if (left === null) return "PRIMARY_MISSING";
  if (right === null) return "SHADOW_MISSING";
  if (left.byteLength !== right.byteLength) return "MISMATCH";
  return createHash("sha256").update(left).digest("hex")
    === createHash("sha256").update(right).digest("hex")
    ? "MATCH"
    : "MISMATCH";
}

function originalMaximum(format: ObjectFormat): number {
  return format === "JPEG" ? PROPERTY_PHOTO_MAX_BYTES : PROPERTY_VIDEO_MAX_BYTES;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const PROPERTY_PATH = new RegExp(
  `^properties/(${UUID})/inspections/(${UUID})/media/(${UUID})/([^/]+)$`,
);

/** Convert only the server-generated property path vocabulary to strict refs. */
export function propertyEvidenceRef(path: string): StoredObjectRef {
  const match = PROPERTY_PATH.exec(path);
  if (!match) throw new Error("property evidence path is invalid");
  const [, propertyId, , mediaId, leaf] = match;
  if (!propertyId || !mediaId || !leaf) throw new Error("property evidence path is invalid");

  const originalFormat: Partial<Record<string, ObjectFormat>> = {
    "original.jpg": "JPEG",
    "original.webm": "WEBM",
    "original.mp4": "MP4",
  };
  const format = originalFormat[leaf];
  if (format) {
    return createOriginalObjectRef({
      dataClass: "PROPERTY_EVIDENCE",
      scopeId: propertyId,
      objectId: mediaId,
      format,
    });
  }

  const fixedDerivatives: Partial<Record<string, { variant: string; format: ObjectFormat }>> = {
    "thumbnail.webp": { variant: "thumbnail", format: "WEBP" },
    "analysis.jpg": { variant: "analysis", format: "JPEG" },
  };
  const fixed = fixedDerivatives[leaf];
  const poster = /^(poster-v[1-9][0-9]*)\.webp$/.exec(leaf);
  const analysis = /^(analysis-v[1-9][0-9]*)\.mp4$/.exec(leaf);
  const variant = fixed?.variant ?? poster?.[1] ?? analysis?.[1];
  const selectedFormat = fixed?.format ?? (poster ? "WEBP" : analysis ? "MP4" : undefined);
  if (!variant || !selectedFormat) throw new Error("property evidence path is invalid");
  return createDerivativeObjectRef({
    dataClass: "PROPERTY_EVIDENCE",
    scopeId: propertyId,
    objectId: mediaId,
    format: selectedFormat,
    variant,
  });
}
