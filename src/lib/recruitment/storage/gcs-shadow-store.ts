import "server-only";

import { Storage, type Bucket } from "@google-cloud/storage";
import {
  RecruitmentStorageError,
  type RecruitmentObjectDescriptor,
  type RecruitmentObjectMetadata,
  type RecruitmentUploadAuthorization,
  type RecruitmentUploadStore,
} from "./contract";

type StorageClient = Pick<Storage, "bucket">;

/**
 * Read-only recruitment shadow. It intentionally cannot mint uploads or write
 * bytes: Supabase remains the sole writer for this migration slice.
 */
export class GcsRecruitmentShadowStore implements RecruitmentUploadStore {
  readonly provider = "GCS" as const;

  private readonly bucket: Bucket;

  constructor(
    bucketName: string,
    storage: StorageClient = new Storage(),
  ) {
    if (!/^(?=.{3,63}$)[a-z0-9](?:[a-z0-9._-]*[a-z0-9])$/.test(bucketName)) {
      throw new RecruitmentStorageError(
        "SHADOW_CONFIGURATION_INVALID",
        "GCS recruitment bucket is invalid",
      );
    }
    this.bucket = storage.bucket(bucketName);
  }

  createUploadAuthorization(
    object: RecruitmentObjectDescriptor,
  ): Promise<RecruitmentUploadAuthorization> {
    void object;
    return Promise.reject(writeRefused());
  }

  writeOriginal(
    object: RecruitmentObjectDescriptor,
    bytes: Buffer,
  ): Promise<void> {
    void object;
    void bytes;
    return Promise.reject(writeRefused());
  }

  async statObject(
    object: RecruitmentObjectDescriptor,
  ): Promise<RecruitmentObjectMetadata | null> {
    try {
      await assertPrivateBucket(this.bucket);
      const [metadata] = await this.bucket.file(object.path).getMetadata();
      const sizeBytes = Number(metadata.size);
      if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0) {
        throw new RecruitmentStorageError(
          "INVALID_PROVIDER_RESPONSE",
          "GCS object metadata is invalid",
        );
      }
      return Object.freeze({
        sizeBytes,
        contentType:
          typeof metadata.contentType === "string" ? metadata.contentType : null,
      });
    } catch (error) {
      if (isNotFound(error)) return null;
      if (error instanceof RecruitmentStorageError) throw error;
      throw new RecruitmentStorageError(
        "STORE_UNAVAILABLE",
        "GCS recruitment shadow is unavailable",
        { cause: error },
      );
    }
  }
}

async function assertPrivateBucket(bucket: Bucket): Promise<void> {
  const [metadata] = await bucket.getMetadata();
  const iam = metadata.iamConfiguration;
  if (
    iam?.publicAccessPrevention !== "enforced"
    || iam.uniformBucketLevelAccess?.enabled !== true
  ) {
    throw new RecruitmentStorageError(
      "SHADOW_CONFIGURATION_INVALID",
      "GCS recruitment bucket must be private",
    );
  }
}

function writeRefused(): RecruitmentStorageError {
  return new RecruitmentStorageError(
    "WRITE_REFUSED",
    "GCS recruitment writes are disabled",
  );
}

function isNotFound(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  return code === 404 || code === "404";
}
