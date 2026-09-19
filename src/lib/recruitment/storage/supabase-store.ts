import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import {
  RecruitmentStorageError,
  type RecruitmentObjectDescriptor,
  type RecruitmentObjectMetadata,
  type RecruitmentUploadAuthorization,
  type RecruitmentUploadStore,
} from "./contract";

export class SupabaseRecruitmentUploadStore implements RecruitmentUploadStore {
  readonly provider = "SUPABASE" as const;

  constructor(private readonly client: SupabaseClient<Database>) {}

  async createUploadAuthorization(
    object: RecruitmentObjectDescriptor,
  ): Promise<RecruitmentUploadAuthorization> {
    try {
      const { data, error } = await this.client.storage
        .from(object.bucket)
        .createSignedUploadUrl(object.path);
      if (error || !data?.token) {
        throw new RecruitmentStorageError(
          "STORE_UNAVAILABLE",
          "upload authorisation is unavailable",
        );
      }
      return Object.freeze({
        provider: this.provider,
        path: object.path,
        token: data.token,
      });
    } catch (error) {
      throw safeProviderError(error);
    }
  }

  async writeOriginal(
    object: RecruitmentObjectDescriptor,
    bytes: Buffer,
  ): Promise<void> {
    if (!Buffer.isBuffer(bytes) || bytes.byteLength !== object.sizeBytes) {
      throw new RecruitmentStorageError("INVALID_UPLOAD", "upload bytes are invalid");
    }
    try {
      const { error } = await this.client.storage
        .from(object.bucket)
        .upload(object.path, bytes, {
          contentType: object.contentType,
          upsert: false,
        });
      if (error) {
        throw new RecruitmentStorageError("STORE_UNAVAILABLE", "upload failed");
      }
    } catch (error) {
      throw safeProviderError(error);
    }
  }

  async statObject(
    object: RecruitmentObjectDescriptor,
  ): Promise<RecruitmentObjectMetadata | null> {
    const slash = object.path.lastIndexOf("/");
    const prefix = object.path.slice(0, slash);
    const name = object.path.slice(slash + 1);
    try {
      const { data, error } = await this.client.storage
        .from(object.bucket)
        .list(prefix, { search: name, limit: 2 });
      if (error || !data) {
        throw new RecruitmentStorageError("STORE_UNAVAILABLE", "object metadata is unavailable");
      }
      const exact = data.filter((entry) => entry.name === name);
      if (exact.length === 0) return null;
      if (exact.length !== 1) {
        throw new RecruitmentStorageError(
          "INVALID_PROVIDER_RESPONSE",
          "object metadata is ambiguous",
        );
      }
      const metadata = exact[0]?.metadata as
        | { size?: unknown; mimetype?: unknown }
        | null
        | undefined;
      const sizeBytes = Number(metadata?.size);
      if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0) {
        throw new RecruitmentStorageError(
          "INVALID_PROVIDER_RESPONSE",
          "object metadata is invalid",
        );
      }
      return Object.freeze({
        sizeBytes,
        contentType:
          typeof metadata?.mimetype === "string" ? metadata.mimetype : null,
      });
    } catch (error) {
      throw safeProviderError(error);
    }
  }
}

function safeProviderError(error: unknown): RecruitmentStorageError {
  if (error instanceof RecruitmentStorageError) return error;
  return new RecruitmentStorageError(
    "STORE_UNAVAILABLE",
    "recruitment storage operation failed",
    { cause: error },
  );
}
