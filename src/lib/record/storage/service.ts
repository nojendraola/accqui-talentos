import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";
import { GcsObjectStore, type OriginalObjectRef } from "@/lib/storage";
import {
  RecordPhotoStorageError,
  canonicalContentType,
  validateStoredPhotoBytes,
  type RecordPhotoAuthoritativeStore,
  type RecordPhotoObject,
  type RecordPhotoObjectKey,
  type RecordPhotoObjectMetadata,
  type RecordPhotoShadowStore,
  type RecordPhotoUploadAuthorization,
} from "./contract";
import { GcsRecordPhotoShadowStore } from "./gcs-shadow-store";
import { SupabaseRecordPhotoStore } from "./supabase-store";

export type RecordPhotoStorageMode = "supabase" | "shadow";
type Environment = Readonly<Record<string, string | undefined>>;

export type RecordPhotoStorageParityStatus =
  | "MATCH"
  | "MISMATCH"
  | "SHADOW_MISSING"
  | "SHADOW_UNAVAILABLE"
  | "SHADOW_UNSUPPORTED_FORMAT";

/** Identifier-free by construction. */
export interface RecordPhotoStorageParityEvent {
  readonly domain: "RENTER_PHOTO";
  readonly operation: "STAT";
  readonly status: RecordPhotoStorageParityStatus;
  readonly authoritativeProvider: "SUPABASE";
  readonly shadowProvider: "GCS";
}

export type RecordPhotoStorageParityLogger = (
  event: RecordPhotoStorageParityEvent,
) => void;

export class RecordPhotoStorageService {
  constructor(
    private readonly authoritative: RecordPhotoAuthoritativeStore,
    private readonly shadow: RecordPhotoShadowStore | null,
    private readonly parityLogger: RecordPhotoStorageParityLogger = defaultParityLogger,
  ) {
    if (authoritative.provider !== "SUPABASE") {
      throw new RecordPhotoStorageError("WRITE_REFUSED", "Supabase must remain authoritative");
    }
    if (shadow && shadow.provider !== "GCS") {
      throw new RecordPhotoStorageError(
        "SHADOW_CONFIGURATION_INVALID",
        "record photo shadow provider is invalid",
      );
    }
  }

  createUploadAuthorization(
    object: RecordPhotoObject,
  ): Promise<RecordPhotoUploadAuthorization> {
    return this.authoritative.createUploadAuthorization(object);
  }

  async verifyUploadedObject(object: RecordPhotoObject): Promise<Buffer> {
    const metadata = await this.authoritative.statObject(object);
    if (!metadata || !sameMetadata(object, metadata)) throw invalidResponse();
    const bytes = await this.authoritative.readObject(object);
    if (!bytes) throw invalidResponse();
    validateStoredPhotoBytes(bytes, object.contentType, object.sizeBytes);
    return bytes;
  }

  async observeShadow(
    object: RecordPhotoObject,
    ref: OriginalObjectRef | null,
  ): Promise<void> {
    if (!this.shadow) return;
    if (!ref) {
      this.emit("SHADOW_UNSUPPORTED_FORMAT");
      return;
    }
    try {
      const shadow = await this.shadow.statObject(ref);
      this.emit(shadow === null ? "SHADOW_MISSING" : metadataParity(object, shadow));
    } catch {
      this.emit("SHADOW_UNAVAILABLE");
    }
  }

  deleteObject(object: RecordPhotoObjectKey): Promise<boolean> {
    return this.authoritative.deleteObject(object);
  }

  private emit(status: RecordPhotoStorageParityStatus): void {
    this.parityLogger(Object.freeze({
      domain: "RENTER_PHOTO",
      operation: "STAT",
      status,
      authoritativeProvider: "SUPABASE",
      shadowProvider: "GCS",
    }));
  }
}

export function resolveRecordPhotoStorageMode(
  environment: Environment = process.env,
): RecordPhotoStorageMode {
  const mode = environment.ACCQUI_RECORD_PHOTO_STORAGE_MODE?.trim() || "supabase";
  if (mode === "supabase") return mode;
  if (mode !== "shadow") throw invalidShadow();
  assertExactShadowRuntime(environment);
  return mode;
}

export function createRecordPhotoStorage(options: Readonly<{
  env?: Environment;
  supabase?: RecordPhotoAuthoritativeStore;
  gcs?: RecordPhotoShadowStore;
  parityLogger?: RecordPhotoStorageParityLogger;
  supabaseClient?: SupabaseClient<Database>;
}> = {}): RecordPhotoStorageService {
  const env = options.env ?? process.env;
  const authoritative = options.supabase ?? new SupabaseRecordPhotoStore(
    options.supabaseClient ?? supabaseAdmin(),
  );
  if (resolveRecordPhotoStorageMode(env) === "supabase") {
    return new RecordPhotoStorageService(authoritative, null, options.parityLogger);
  }
  const target = exactTarget(env.ACCQUI_DEPLOYMENT_ENVIRONMENT?.trim());
  const shadow = options.gcs ?? new GcsRecordPhotoShadowStore(new GcsObjectStore({
    buckets: {
      RECRUITMENT: target.recruitment,
      PROPERTY_EVIDENCE: target.property,
      COMMUNITY_CONTENT: target.community,
    },
  }));
  return new RecordPhotoStorageService(authoritative, shadow, options.parityLogger);
}

function assertExactShadowRuntime(environment: Environment): void {
  if (
    environment.ACCQUI_RECORD_PHOTO_GCS_SHADOW_ENABLED !== "true"
    || environment.ACCQUI_RECORD_PHOTO_GCS_WRITES_ENABLED === "true"
    || environment.GOOGLE_CLOUD_PROJECT?.trim() !== "accqui-rewards-production"
  ) {
    throw invalidShadow();
  }
  const deployment = environment.ACCQUI_DEPLOYMENT_ENVIRONMENT?.trim();
  const target = exactTarget(deployment);
  const runtime = environment.ACCQUI_PLATFORM_SQL_USER
    ?.trim()
    .replace(/\.gserviceaccount\.com$/u, "");
  if (
    environment.ACCQUI_GCS_PROPERTY_EVIDENCE_BUCKET?.trim() !== target.property
    || environment.ACCQUI_GCS_COMMUNITY_CONTENT_BUCKET?.trim() !== target.community
    || runtime !== target.runtime
    || (deployment === "production"
      && environment.ACCQUI_RECORD_PHOTO_PRODUCTION_GCS_SHADOW_APPROVED !== "true")
  ) {
    throw invalidShadow();
  }
}

function exactTarget(deployment: string | undefined): Readonly<{
  recruitment: string;
  property: string;
  community: string;
  runtime: string;
}> {
  if (deployment === "staging") {
    return {
      recruitment: "accqui-platform-staging-recruitment-351995872901",
      property: "accqui-platform-staging-property-351995872901",
      community: "accqui-platform-staging-community-351995872901",
      runtime: "accqui-platform-runtime-stg@accqui-rewards-production.iam",
    };
  }
  if (deployment === "production") {
    return {
      recruitment: "accqui-platform-production-recruitment-351995872901",
      property: "accqui-platform-production-property-351995872901",
      community: "accqui-platform-production-community-351995872901",
      runtime: "accqui-platform-runtime-prod@accqui-rewards-production.iam",
    };
  }
  throw invalidShadow();
}

function sameMetadata(
  object: RecordPhotoObject,
  metadata: RecordPhotoObjectMetadata,
): boolean {
  return metadata.sizeBytes === object.sizeBytes
    && canonicalContentType(metadata.contentType ?? "") === object.contentType;
}

function metadataParity(
  object: RecordPhotoObject,
  shadow: RecordPhotoObjectMetadata,
): RecordPhotoStorageParityStatus {
  return sameMetadata(object, shadow) ? "MATCH" : "MISMATCH";
}

function invalidResponse(): RecordPhotoStorageError {
  return new RecordPhotoStorageError(
    "INVALID_PROVIDER_RESPONSE",
    "stored photo does not match the authorised upload",
  );
}

function invalidShadow(): RecordPhotoStorageError {
  return new RecordPhotoStorageError(
    "SHADOW_CONFIGURATION_INVALID",
    "record photo GCS shadow target is invalid",
  );
}

function defaultParityLogger(event: RecordPhotoStorageParityEvent): void {
  console.info("[record-photo-storage-parity]", JSON.stringify(event));
}
