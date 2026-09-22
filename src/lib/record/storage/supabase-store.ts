import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import {
  RecordPhotoStorageError,
  type RecordPhotoAuthoritativeStore,
  type RecordPhotoObject,
  type RecordPhotoObjectKey,
  type RecordPhotoObjectMetadata,
  type RecordPhotoUploadAuthorization,
} from "./contract";

export class SupabaseRecordPhotoStore implements RecordPhotoAuthoritativeStore {
  readonly provider = "SUPABASE" as const;

  constructor(private readonly client: SupabaseClient<Database>) {}

  async createUploadAuthorization(
    object: RecordPhotoObject,
  ): Promise<RecordPhotoUploadAuthorization> {
    try {
      const { data, error } = await this.client.storage
        .from(object.bucket)
        .createSignedUploadUrl(object.path);
      if (error || !data?.token) throw unavailable();
      return Object.freeze({
        provider: this.provider,
        path: object.path,
        token: data.token,
      });
    } catch (error) {
      throw safeProviderError(error);
    }
  }

  async statObject(object: RecordPhotoObject): Promise<RecordPhotoObjectMetadata | null> {
    const slash = object.path.lastIndexOf("/");
    const prefix = object.path.slice(0, slash);
    const name = object.path.slice(slash + 1);
    try {
      const { data, error } = await this.client.storage
        .from(object.bucket)
        .list(prefix, { search: name, limit: 2 });
      if (error || !data) throw unavailable();
      const exact = data.filter((entry) => entry.name === name);
      if (exact.length === 0) return null;
      if (exact.length !== 1) throw invalidResponse();
      const metadata = exact[0]?.metadata as
        | { size?: unknown; mimetype?: unknown }
        | null
        | undefined;
      const sizeBytes = Number(metadata?.size);
      if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0) throw invalidResponse();
      return Object.freeze({
        sizeBytes,
        contentType: typeof metadata?.mimetype === "string" ? metadata.mimetype : null,
      });
    } catch (error) {
      throw safeProviderError(error);
    }
  }

  async readObject(object: RecordPhotoObject): Promise<Buffer | null> {
    try {
      const { data, error } = await this.client.storage
        .from(object.bucket)
        .download(object.path);
      if (error) {
        const status = (error as { statusCode?: unknown }).statusCode;
        if (status === 404 || status === "404") return null;
        throw unavailable();
      }
      if (!data) return null;
      return Buffer.from(await data.arrayBuffer());
    } catch (error) {
      throw safeProviderError(error);
    }
  }

  async deleteObject(object: RecordPhotoObjectKey): Promise<boolean> {
    try {
      const { error } = await this.client.storage.from(object.bucket).remove([object.path]);
      return !error;
    } catch {
      return false;
    }
  }
}

function unavailable(): RecordPhotoStorageError {
  return new RecordPhotoStorageError("STORE_UNAVAILABLE", "photo storage is unavailable");
}

function invalidResponse(): RecordPhotoStorageError {
  return new RecordPhotoStorageError(
    "INVALID_PROVIDER_RESPONSE",
    "photo storage returned invalid metadata",
  );
}

function safeProviderError(error: unknown): RecordPhotoStorageError {
  if (error instanceof RecordPhotoStorageError) return error;
  return new RecordPhotoStorageError(
    "STORE_UNAVAILABLE",
    "photo storage operation failed",
    { cause: error },
  );
}
