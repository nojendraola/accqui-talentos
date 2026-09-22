import "server-only";

import { randomUUID } from "node:crypto";
import { UPLOAD_LIMITS } from "@/lib/constants/uploads";

export const RECRUITMENT_UPLOAD_KINDS = [
  "cv",
  "portfolio",
  "evidence",
  "audio",
  "video",
  "voice",
] as const;

export type RecruitmentUploadKind = (typeof RECRUITMENT_UPLOAD_KINDS)[number];
export type RecruitmentStorageProvider = "SUPABASE" | "GCS";

export interface RecruitmentUploadInput {
  readonly applicantId: string;
  readonly kind: RecruitmentUploadKind;
  readonly contentType: string;
  readonly sizeBytes: number;
}

export interface RecruitmentObjectDescriptor extends RecruitmentUploadInput {
  readonly bucket: string;
  readonly path: string;
}

export interface RecruitmentUploadAuthorization {
  /** Supabase remains the only writer in this migration slice. */
  readonly provider: "SUPABASE";
  readonly path: string;
  readonly token: string;
}

export interface RecruitmentObjectMetadata {
  readonly sizeBytes: number;
  readonly contentType: string | null;
}

export interface RecruitmentUploadStore {
  readonly provider: RecruitmentStorageProvider;
  createUploadAuthorization(
    object: RecruitmentObjectDescriptor,
  ): Promise<RecruitmentUploadAuthorization>;
  writeOriginal(
    object: RecruitmentObjectDescriptor,
    bytes: Buffer,
  ): Promise<void>;
  statObject(
    object: RecruitmentObjectDescriptor,
  ): Promise<RecruitmentObjectMetadata | null>;
}

export type RecruitmentStorageErrorCode =
  | "INVALID_UPLOAD"
  | "INVALID_OBJECT_PATH"
  | "STORE_UNAVAILABLE"
  | "WRITE_REFUSED"
  | "INVALID_PROVIDER_RESPONSE"
  | "SHADOW_CONFIGURATION_INVALID";

export class RecruitmentStorageError extends Error {
  readonly code: RecruitmentStorageErrorCode;

  constructor(code: RecruitmentStorageErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "RecruitmentStorageError";
    this.code = code;
  }
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const MIME_EXTENSION: Readonly<Record<string, string>> = Object.freeze({
  "application/pdf": "pdf",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/heic": "heic",
  "audio/webm": "webm",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/mp4": "m4a",
  "audio/ogg": "ogg",
  "video/webm": "webm",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/x-matroska": "mkv",
});

type UploadRule = Readonly<{
  bucket: string;
  maxBytes: number;
  acceptedTypes: readonly string[];
}>;

const RULES: Readonly<Record<RecruitmentUploadKind, UploadRule>> = Object.freeze({
  cv: candidateRule(),
  portfolio: candidateRule(),
  evidence: candidateRule(),
  audio: mediaRule("audio"),
  video: mediaRule("video"),
  voice: Object.freeze({
    bucket: "candidate-audio",
    maxBytes: 25 * 1024 * 1024,
    acceptedTypes: UPLOAD_LIMITS.audio.accept,
  }),
});

export function createRecruitmentObject(
  input: RecruitmentUploadInput,
  dependencies: Readonly<{
    now?: () => number;
    randomId?: () => string;
  }> = {},
): RecruitmentObjectDescriptor {
  const normalized = validateRecruitmentUpload(input);
  const now = dependencies.now?.() ?? Date.now();
  const objectId = dependencies.randomId?.() ?? randomUUID();
  if (!Number.isSafeInteger(now) || now < 0 || !UUID_PATTERN.test(objectId)) {
    throw new RecruitmentStorageError("INVALID_UPLOAD", "upload identity is invalid");
  }
  const extension = extensionFor(normalized.contentType);
  return Object.freeze({
    ...normalized,
    bucket: RULES[normalized.kind].bucket,
    path: `${normalized.applicantId}/${normalized.kind}-${now}-${objectId}.${extension}`,
  });
}

export function recruitmentObjectFromUploadedPath(
  input: RecruitmentUploadInput & { readonly path: string },
): RecruitmentObjectDescriptor {
  const normalized = validateRecruitmentUpload(input);
  const extension = extensionFor(normalized.contentType);
  const pattern = new RegExp(
    `^${normalized.applicantId}/${normalized.kind}-[0-9]{1,16}-[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\.${extension}$`,
  );
  if (typeof input.path !== "string" || !pattern.test(input.path)) {
    throw new RecruitmentStorageError(
      "INVALID_OBJECT_PATH",
      "uploaded object path is invalid",
    );
  }
  return Object.freeze({
    ...normalized,
    bucket: RULES[normalized.kind].bucket,
    path: input.path,
  });
}

export function validateRecruitmentUpload(
  input: RecruitmentUploadInput,
): RecruitmentUploadInput {
  if (!input || typeof input !== "object") {
    throw new RecruitmentStorageError("INVALID_UPLOAD", "upload input is invalid");
  }
  if (!UUID_PATTERN.test(input.applicantId)) {
    throw new RecruitmentStorageError("INVALID_UPLOAD", "applicant id is invalid");
  }
  if (!RECRUITMENT_UPLOAD_KINDS.includes(input.kind)) {
    throw new RecruitmentStorageError("INVALID_UPLOAD", "upload kind is invalid");
  }
  const contentType = canonicalContentType(input.contentType);
  const rule = RULES[input.kind];
  if (!rule.acceptedTypes.includes(contentType) || !MIME_EXTENSION[contentType]) {
    throw new RecruitmentStorageError("INVALID_UPLOAD", "upload content type is invalid");
  }
  if (
    !Number.isSafeInteger(input.sizeBytes)
    || input.sizeBytes < 1
    || input.sizeBytes > rule.maxBytes
  ) {
    throw new RecruitmentStorageError("INVALID_UPLOAD", "upload size is invalid");
  }
  return Object.freeze({
    applicantId: input.applicantId,
    kind: input.kind,
    contentType,
    sizeBytes: input.sizeBytes,
  });
}

export function canonicalContentType(value: string): string {
  return typeof value === "string" ? value.split(";", 1)[0]!.trim().toLowerCase() : "";
}

function extensionFor(contentType: string): string {
  const extension = MIME_EXTENSION[contentType];
  if (!extension) {
    throw new RecruitmentStorageError("INVALID_UPLOAD", "upload extension is invalid");
  }
  return extension;
}

function candidateRule(): UploadRule {
  return Object.freeze({
    bucket: UPLOAD_LIMITS.candidate.bucket,
    maxBytes: UPLOAD_LIMITS.candidate.maxBytes,
    acceptedTypes: UPLOAD_LIMITS.candidate.accept,
  });
}

function mediaRule(kind: "audio" | "video"): UploadRule {
  return Object.freeze({
    bucket: UPLOAD_LIMITS[kind].bucket,
    maxBytes: UPLOAD_LIMITS[kind].maxBytes,
    acceptedTypes: UPLOAD_LIMITS[kind].accept,
  });
}
