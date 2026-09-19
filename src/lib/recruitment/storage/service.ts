import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";
import {
  RecruitmentStorageError,
  canonicalContentType,
  createRecruitmentObject,
  recruitmentObjectFromUploadedPath,
  type RecruitmentObjectDescriptor,
  type RecruitmentObjectMetadata,
  type RecruitmentUploadAuthorization,
  type RecruitmentUploadInput,
  type RecruitmentUploadStore,
} from "./contract";
import { GcsRecruitmentShadowStore } from "./gcs-shadow-store";
import { SupabaseRecruitmentUploadStore } from "./supabase-store";

export type RecruitmentStorageMode = "supabase" | "shadow";
type Environment = Readonly<Record<string, string | undefined>>;

export type RecruitmentStorageParityStatus =
  | "MATCH"
  | "MISMATCH"
  | "PRIMARY_MISSING"
  | "SHADOW_MISSING"
  | "SHADOW_UNAVAILABLE";

/** Identifier-free by construction. */
export interface RecruitmentStorageParityEvent {
  readonly domain: "RECRUITMENT_UPLOAD";
  readonly operation: "STAT";
  readonly status: RecruitmentStorageParityStatus;
  readonly authoritativeProvider: "SUPABASE";
  readonly shadowProvider: "GCS";
}

export type RecruitmentStorageParityLogger = (
  event: RecruitmentStorageParityEvent,
) => void;

export class RecruitmentUploadStorageService {
  constructor(
    private readonly authoritative: RecruitmentUploadStore,
    private readonly shadow: RecruitmentUploadStore | null,
    private readonly parityLogger: RecruitmentStorageParityLogger = defaultParityLogger,
  ) {
    if (authoritative.provider !== "SUPABASE") {
      throw new RecruitmentStorageError("WRITE_REFUSED", "Supabase must remain authoritative");
    }
    if (shadow && shadow.provider !== "GCS") {
      throw new RecruitmentStorageError(
        "SHADOW_CONFIGURATION_INVALID",
        "recruitment shadow provider is invalid",
      );
    }
  }

  async createUploadAuthorization(
    input: RecruitmentUploadInput,
  ): Promise<RecruitmentUploadAuthorization> {
    return this.authoritative.createUploadAuthorization(createRecruitmentObject(input));
  }

  async writeOriginal(
    input: RecruitmentUploadInput,
    bytes: Buffer,
  ): Promise<RecruitmentObjectDescriptor> {
    const object = createRecruitmentObject(input);
    await this.authoritative.writeOriginal(object, bytes);
    await this.observe(object);
    return object;
  }

  async observeUploadedObject(
    input: RecruitmentUploadInput & { readonly path: string },
  ): Promise<void> {
    const object = recruitmentObjectFromUploadedPath(input);
    const primary = await this.authoritative.statObject(object);
    if (
      !primary
      || primary.sizeBytes !== object.sizeBytes
      || canonicalContentType(primary.contentType ?? "") !== object.contentType
    ) {
      throw new RecruitmentStorageError(
        "INVALID_PROVIDER_RESPONSE",
        "uploaded object metadata does not match the authorised upload",
      );
    }
    await this.observe(object, primary);
  }

  private async observe(
    object: RecruitmentObjectDescriptor,
    knownPrimary?: RecruitmentObjectMetadata,
  ): Promise<void> {
    if (!this.shadow) return;
    const primary = knownPrimary ?? await this.authoritative.statObject(object);
    try {
      const shadow = await this.shadow.statObject(object);
      this.emit(metadataParity(primary, shadow));
    } catch {
      this.emit("SHADOW_UNAVAILABLE");
    }
  }

  private emit(status: RecruitmentStorageParityStatus): void {
    this.parityLogger(Object.freeze({
      domain: "RECRUITMENT_UPLOAD",
      operation: "STAT",
      status,
      authoritativeProvider: "SUPABASE",
      shadowProvider: "GCS",
    }));
  }
}

export function resolveRecruitmentStorageMode(
  environment: Environment = process.env,
): RecruitmentStorageMode {
  const mode = environment.ACCQUI_RECRUITMENT_STORAGE_MODE?.trim() || "supabase";
  if (mode === "supabase") return mode;
  if (mode !== "shadow") {
    throw new RecruitmentStorageError(
      "SHADOW_CONFIGURATION_INVALID",
      "recruitment storage mode is invalid",
    );
  }
  assertExactShadowRuntime(environment);
  return mode;
}

export function createRecruitmentUploadStorage(options: Readonly<{
  env?: Environment;
  supabase?: RecruitmentUploadStore;
  gcs?: RecruitmentUploadStore;
  parityLogger?: RecruitmentStorageParityLogger;
  supabaseClient?: SupabaseClient<Database>;
}> = {}): RecruitmentUploadStorageService {
  const env = options.env ?? process.env;
  const authoritative = options.supabase ?? new SupabaseRecruitmentUploadStore(
    options.supabaseClient ?? supabaseAdmin(),
  );
  const mode = resolveRecruitmentStorageMode(env);
  if (mode === "supabase") {
    return new RecruitmentUploadStorageService(
      authoritative,
      null,
      options.parityLogger,
    );
  }
  const shadow = options.gcs ?? new GcsRecruitmentShadowStore(
    env.ACCQUI_GCS_RECRUITMENT_BUCKET!.trim(),
  );
  return new RecruitmentUploadStorageService(
    authoritative,
    shadow,
    options.parityLogger,
  );
}

function assertExactShadowRuntime(environment: Environment): void {
  if (
    environment.ACCQUI_RECRUITMENT_GCS_SHADOW_ENABLED !== "true"
    || environment.ACCQUI_RECRUITMENT_GCS_WRITES_ENABLED === "true"
    || environment.GOOGLE_CLOUD_PROJECT?.trim() !== "accqui-rewards-production"
  ) {
    throw invalidShadow();
  }

  const deployment = environment.ACCQUI_DEPLOYMENT_ENVIRONMENT?.trim();
  const bucket = environment.ACCQUI_GCS_RECRUITMENT_BUCKET?.trim();
  const runtime = environment.ACCQUI_PLATFORM_SQL_USER
    ?.trim()
    .replace(/\.gserviceaccount\.com$/u, "");
  const staging =
    deployment === "staging"
    && bucket === "accqui-platform-staging-recruitment-351995872901"
    && runtime === "accqui-platform-runtime-stg@accqui-rewards-production.iam";
  const production =
    deployment === "production"
    && environment.ACCQUI_RECRUITMENT_PRODUCTION_GCS_SHADOW_APPROVED === "true"
    && bucket === "accqui-platform-production-recruitment-351995872901"
    && runtime === "accqui-platform-runtime-prod@accqui-rewards-production.iam";
  if (!staging && !production) throw invalidShadow();
}

function invalidShadow(): RecruitmentStorageError {
  return new RecruitmentStorageError(
    "SHADOW_CONFIGURATION_INVALID",
    "recruitment GCS shadow target is invalid",
  );
}

function metadataParity(
  primary: RecruitmentObjectMetadata | null,
  shadow: RecruitmentObjectMetadata | null,
): RecruitmentStorageParityStatus {
  if (primary === null && shadow === null) return "MATCH";
  if (primary === null) return "PRIMARY_MISSING";
  if (shadow === null) return "SHADOW_MISSING";
  return primary.sizeBytes === shadow.sizeBytes
    && primary.contentType === shadow.contentType
    ? "MATCH"
    : "MISMATCH";
}

function defaultParityLogger(event: RecruitmentStorageParityEvent): void {
  console.info("[recruitment-storage-parity]", JSON.stringify(event));
}
