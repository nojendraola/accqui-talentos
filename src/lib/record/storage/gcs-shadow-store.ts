import "server-only";

import {
  RecordPhotoStorageError,
  type RecordPhotoObjectMetadata,
  type RecordPhotoShadowStore,
} from "./contract";
import type { ObjectStore, OriginalObjectRef } from "@/lib/storage";

/**
 * Read-only projection over the shared GCS ObjectStore.
 *
 * This class deliberately exposes no upload, write, overwrite or delete
 * method. The migration service therefore cannot accidentally dual-write.
 */
export class GcsRecordPhotoShadowStore implements RecordPhotoShadowStore {
  readonly provider = "GCS" as const;

  constructor(private readonly store: ObjectStore) {
    if (store.provider !== "GCS") {
      throw new RecordPhotoStorageError(
        "SHADOW_CONFIGURATION_INVALID",
        "record photo shadow provider is invalid",
      );
    }
  }

  async statObject(ref: OriginalObjectRef): Promise<RecordPhotoObjectMetadata | null> {
    try {
      const metadata = await this.store.stat(ref);
      return metadata
        ? Object.freeze({
            sizeBytes: metadata.sizeBytes,
            contentType: metadata.contentType,
          })
        : null;
    } catch (error) {
      throw safeProviderError(error);
    }
  }

  async readObject(ref: OriginalObjectRef): Promise<Buffer | null> {
    try {
      const metadata = await this.store.stat(ref);
      return metadata ? await this.store.read(ref, metadata.generation) : null;
    } catch (error) {
      throw safeProviderError(error);
    }
  }
}

function safeProviderError(error: unknown): RecordPhotoStorageError {
  if (error instanceof RecordPhotoStorageError) return error;
  return new RecordPhotoStorageError(
    "STORE_UNAVAILABLE",
    "record photo shadow is unavailable",
    { cause: error },
  );
}
