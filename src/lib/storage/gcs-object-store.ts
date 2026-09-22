import "server-only";

import { Storage, type Bucket, type File } from "@google-cloud/storage";
import {
  OBJECT_DATA_CLASSES,
  ObjectStoreError,
  assertBytesWithinConstraints,
  assertDerivativeRef,
  assertGeneration,
  assertObjectRef,
  assertOriginalRef,
  assertSignedUrlTtl,
  assertUploadConstraints,
  type DerivativeObjectRef,
  type ObjectDataClass,
  type ObjectStore,
  type OriginalObjectRef,
  type SignedReadAuthorization,
  type SignedUploadAuthorization,
  type StoredObjectMetadata,
  type StoredObjectRef,
  type UploadConstraints,
} from "./object-store";

export interface GcsObjectStoreConfig {
  /**
   * One bucket per data class this store serves. PARTIAL on purpose: a caller
   * that only handles recruitment photos should not have to invent a bucket
   * name for event artwork to satisfy a type, and a made-up name is worse than
   * an absent one — it would be a real bucket somewhere. A class with no bucket
   * fails loudly at use, not silently at construction.
   */
  readonly buckets: Readonly<Partial<Record<ObjectDataClass, string>>>;
}

type StorageClient = Pick<Storage, "bucket">;

const BUCKET_NAME_PATTERN = /^(?=.{3,63}$)[a-z0-9](?:[a-z0-9._-]*[a-z0-9])$/;

/**
 * GCS adapter for the provider-neutral ObjectStore contract.
 *
 * Bucket names are constructor configuration, never method input. Every
 * operation re-checks public-access prevention and uniform bucket-level access
 * before touching bytes or minting a capability. This is intentionally strict:
 * a misconfigured bucket makes the adapter unavailable rather than widening
 * access.
 */
export class GcsObjectStore implements ObjectStore {
  readonly provider = "GCS" as const;

  private readonly storage: StorageClient;
  private readonly now: () => Date;

  constructor(
    private readonly config: GcsObjectStoreConfig,
    storage: StorageClient = new Storage(),
    now: () => Date = () => new Date(),
  ) {
    this.storage = storage;
    this.now = now;
    // Derived from OBJECT_DATA_CLASSES rather than a hand-written list, which
    // had already drifted: adding a class left this loop silently unaware of it.
    const configuredBuckets = new Set<string>();
    for (const dataClass of OBJECT_DATA_CLASSES) {
      const bucket = config.buckets[dataClass];
      if (bucket === undefined) continue;
      if (typeof bucket !== "string" || !BUCKET_NAME_PATTERN.test(bucket)) {
        throw new ObjectStoreError("STORE_UNAVAILABLE", `invalid bucket configuration for ${dataClass}`);
      }
      if (configuredBuckets.has(bucket)) {
        throw new ObjectStoreError("STORE_UNAVAILABLE", "object data classes require distinct buckets");
      }
      configuredBuckets.add(bucket);
    }
    if (configuredBuckets.size === 0) {
      throw new ObjectStoreError("STORE_UNAVAILABLE", "no object storage buckets are configured");
    }
  }

  createOriginalUploadAuthorization(
    ref: OriginalObjectRef,
    constraints: UploadConstraints,
    ttlSeconds: number,
  ): Promise<SignedUploadAuthorization> {
    assertOriginalRef(ref);
    return this.createUploadAuthorization(ref, constraints, "0", ttlSeconds);
  }

  createDerivativeUploadAuthorization(
    ref: DerivativeObjectRef,
    constraints: UploadConstraints,
    ttlSeconds: number,
  ): Promise<SignedUploadAuthorization> {
    assertDerivativeRef(ref);
    return this.createUploadAuthorization(ref, constraints, "0", ttlSeconds);
  }

  createDerivativeOverwriteAuthorization(
    ref: DerivativeObjectRef,
    constraints: UploadConstraints,
    expectedGeneration: string,
    ttlSeconds: number,
  ): Promise<SignedUploadAuthorization> {
    assertDerivativeRef(ref);
    assertGeneration(expectedGeneration);
    return this.createUploadAuthorization(ref, constraints, expectedGeneration, ttlSeconds);
  }

  async createReadAuthorization(
    ref: StoredObjectRef,
    expectedGeneration: string,
    ttlSeconds: number,
  ): Promise<SignedReadAuthorization> {
    assertObjectRef(ref);
    assertGeneration(expectedGeneration);
    assertSignedUrlTtl(ttlSeconds);
    const expires = this.expiry(ttlSeconds);

    try {
      const file = await this.privateFile(ref, expectedGeneration);
      const [url] = await file.getSignedUrl({
        version: "v4",
        action: "read",
        expires,
        queryParams: { generation: expectedGeneration },
      });
      assertHttpsSignedUrl(url);
      return Object.freeze({
        provider: this.provider,
        method: "GET",
        url,
        objectKey: ref.key,
        generation: expectedGeneration,
        expiresAt: expires.toISOString(),
      });
    } catch (error) {
      throw providerError(error);
    }
  }

  async stat(ref: StoredObjectRef): Promise<StoredObjectMetadata | null> {
    assertObjectRef(ref);
    try {
      const file = await this.privateFile(ref);
      const [metadata] = await file.getMetadata();
      const generation = metadata.generation;
      const sizeBytes = Number(metadata.size);
      if (
        typeof generation !== "string"
        || !/^[1-9][0-9]{0,29}$/.test(generation)
        || !Number.isSafeInteger(sizeBytes)
        || sizeBytes < 0
      ) {
        throw new ObjectStoreError("INVALID_PROVIDER_RESPONSE", "GCS returned invalid object metadata");
      }
      return Object.freeze({
        generation,
        sizeBytes,
        contentType: typeof metadata.contentType === "string" ? metadata.contentType : null,
      });
    } catch (error) {
      if (isNotFound(error)) return null;
      throw providerError(error);
    }
  }

  async read(ref: StoredObjectRef, expectedGeneration: string): Promise<Buffer | null> {
    assertObjectRef(ref);
    assertGeneration(expectedGeneration);
    try {
      const file = await this.privateFile(ref, expectedGeneration);
      const [bytes] = await file.download({ validation: "crc32c" });
      if (!Buffer.isBuffer(bytes)) {
        throw new ObjectStoreError("INVALID_PROVIDER_RESPONSE", "GCS returned invalid object bytes");
      }
      return bytes;
    } catch (error) {
      if (isNotFound(error)) return null;
      throw providerError(error);
    }
  }

  writeOriginal(
    ref: OriginalObjectRef,
    bytes: Buffer,
    constraints: UploadConstraints,
  ): Promise<void> {
    assertOriginalRef(ref);
    return this.write(ref, bytes, constraints, "0");
  }

  writeDerivative(
    ref: DerivativeObjectRef,
    bytes: Buffer,
    constraints: UploadConstraints,
  ): Promise<void> {
    assertDerivativeRef(ref);
    return this.write(ref, bytes, constraints, "0");
  }

  overwriteDerivative(
    ref: DerivativeObjectRef,
    bytes: Buffer,
    constraints: UploadConstraints,
    expectedGeneration: string,
  ): Promise<void> {
    assertDerivativeRef(ref);
    assertGeneration(expectedGeneration);
    return this.write(ref, bytes, constraints, expectedGeneration);
  }

  async delete(ref: StoredObjectRef, expectedGeneration: string): Promise<boolean> {
    assertObjectRef(ref);
    assertGeneration(expectedGeneration);
    try {
      const file = await this.privateFile(ref, expectedGeneration);
      await file.delete({ ifGenerationMatch: expectedGeneration });
      return true;
    } catch (error) {
      if (isNotFound(error)) return false;
      throw providerError(error);
    }
  }

  private async createUploadAuthorization(
    ref: StoredObjectRef,
    constraints: UploadConstraints,
    generationMatch: string,
    ttlSeconds: number,
  ): Promise<SignedUploadAuthorization> {
    assertObjectRef(ref);
    assertUploadConstraints(ref, constraints);
    assertSignedUrlTtl(ttlSeconds);
    const expires = this.expiry(ttlSeconds);
    const signedHeaders = Object.freeze({
      "content-type": constraints.contentType,
      "x-goog-content-length-range": `${constraints.minBytes},${constraints.maxBytes}`,
      "x-goog-if-generation-match": generationMatch,
    });

    try {
      const file = await this.privateFile(ref);
      const [url] = await file.getSignedUrl({
        version: "v4",
        action: "write",
        expires,
        contentType: constraints.contentType,
        extensionHeaders: {
          "x-goog-content-length-range": signedHeaders["x-goog-content-length-range"],
          "x-goog-if-generation-match": generationMatch,
        },
      });
      assertHttpsSignedUrl(url);
      return Object.freeze({
        provider: this.provider,
        method: "PUT",
        url,
        objectKey: ref.key,
        expiresAt: expires.toISOString(),
        generationMatch,
        headers: signedHeaders,
        constraints: Object.freeze({ ...constraints }),
      });
    } catch (error) {
      throw providerError(error);
    }
  }

  private async write(
    ref: StoredObjectRef,
    bytes: Buffer,
    constraints: UploadConstraints,
    generationMatch: string,
  ): Promise<void> {
    assertObjectRef(ref);
    assertUploadConstraints(ref, constraints);
    assertBytesWithinConstraints(bytes, constraints);
    try {
      const file = await this.privateFile(ref);
      await file.save(bytes, {
        resumable: false,
        validation: "crc32c",
        contentType: constraints.contentType,
        metadata: { cacheControl: "private, no-store" },
        preconditionOpts: { ifGenerationMatch: generationMatch },
      });
    } catch (error) {
      throw providerError(error);
    }
  }

  private async privateFile(ref: StoredObjectRef, generation?: string): Promise<File> {
    const bucket = this.bucketFor(ref);
    await assertPrivateBucket(bucket);
    return bucket.file(
      ref.key,
      generation
        ? { generation, preconditionOpts: { ifGenerationMatch: generation } }
        : undefined,
    );
  }

  private bucketFor(ref: StoredObjectRef): Bucket {
    const bucket = this.config.buckets[ref.dataClass];
    if (bucket === undefined) {
      // Refusing beats reaching for another class's bucket, which is how a
      // poster read path would end up pointed at tenancy evidence.
      throw new ObjectStoreError(
        "STORE_UNAVAILABLE",
        `this store has no bucket for ${ref.dataClass}`,
      );
    }
    return this.storage.bucket(bucket);
  }

  private expiry(ttlSeconds: number): Date {
    return new Date(this.now().getTime() + ttlSeconds * 1000);
  }
}

async function assertPrivateBucket(bucket: Bucket): Promise<void> {
  try {
    const [metadata] = await bucket.getMetadata();
    const iam = metadata.iamConfiguration;
    if (
      iam?.publicAccessPrevention !== "enforced"
      || iam.uniformBucketLevelAccess?.enabled !== true
    ) {
      throw new ObjectStoreError(
        "BUCKET_NOT_PRIVATE",
        "GCS bucket must enforce public-access prevention and uniform access",
      );
    }
  } catch (error) {
    throw providerError(error);
  }
}

function assertHttpsSignedUrl(value: unknown): asserts value is string {
  if (typeof value !== "string") {
    throw new ObjectStoreError("INVALID_PROVIDER_RESPONSE", "GCS returned an invalid signed URL");
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch (error) {
    throw new ObjectStoreError("INVALID_PROVIDER_RESPONSE", "GCS returned an invalid signed URL", {
      cause: error,
    });
  }
  if (
    parsed.protocol !== "https:"
    || parsed.hostname !== "storage.googleapis.com"
    || parsed.username
    || parsed.password
    || !parsed.searchParams.has("X-Goog-Signature")
  ) {
    throw new ObjectStoreError("INVALID_PROVIDER_RESPONSE", "GCS returned an unsafe signed URL");
  }
}

function isNotFound(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  return code === 404 || code === "404";
}

function providerError(error: unknown): ObjectStoreError {
  if (error instanceof ObjectStoreError) return error;
  return new ObjectStoreError("STORE_UNAVAILABLE", "object storage operation failed", {
    cause: error,
  });
}
