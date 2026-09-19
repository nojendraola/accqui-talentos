import "server-only";

import { randomUUID } from "node:crypto";
import { UPLOAD_LIMITS } from "@/lib/constants/uploads";
import {
  createOriginalObjectRef,
  type OriginalObjectRef,
  type ObjectFormat,
} from "@/lib/storage";

export type RecordPhotoKind = "MOVE_IN" | "REVIEW";
export type RecordPhotoStorageProvider = "SUPABASE" | "GCS";

export interface RecordPhotoObjectKey {
  readonly kind: RecordPhotoKind;
  readonly bucket: string;
  readonly path: string;
}

export interface RecordPhotoObject extends RecordPhotoObjectKey {
  readonly contentType: string;
  readonly sizeBytes: number;
}

export interface RecordPhotoUploadAuthorization {
  /** Supabase is deliberately the only upload provider in this migration slice. */
  readonly provider: "SUPABASE";
  readonly path: string;
  readonly token: string;
}

export interface RecordPhotoObjectMetadata {
  readonly sizeBytes: number;
  readonly contentType: string | null;
}

/** The authority has mutations; a shadow intentionally does not. */
export interface RecordPhotoAuthoritativeStore {
  readonly provider: "SUPABASE";
  createUploadAuthorization(
    object: RecordPhotoObject,
  ): Promise<RecordPhotoUploadAuthorization>;
  statObject(object: RecordPhotoObject): Promise<RecordPhotoObjectMetadata | null>;
  readObject(object: RecordPhotoObject): Promise<Buffer | null>;
  deleteObject(object: RecordPhotoObjectKey): Promise<boolean>;
}

/** Read-only by shape: no upload, write, overwrite or delete operation exists. */
export interface RecordPhotoShadowStore {
  readonly provider: "GCS";
  statObject(ref: OriginalObjectRef): Promise<RecordPhotoObjectMetadata | null>;
  readObject(ref: OriginalObjectRef): Promise<Buffer | null>;
}

export type RecordPhotoStorageErrorCode =
  | "INVALID_UPLOAD"
  | "INVALID_OBJECT_PATH"
  | "INVALID_PROVIDER_RESPONSE"
  | "STORE_UNAVAILABLE"
  | "WRITE_REFUSED"
  | "SHADOW_CONFIGURATION_INVALID";

export class RecordPhotoStorageError extends Error {
  readonly code: RecordPhotoStorageErrorCode;

  constructor(
    code: RecordPhotoStorageErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "RecordPhotoStorageError";
    this.code = code;
  }
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DRAFT_PATTERN = /^[a-zA-Z0-9-]{8,64}$/;

const MIME_EXTENSION: Readonly<Record<string, string>> = Object.freeze({
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
});

const SHADOW_FORMAT: Readonly<Partial<Record<string, ObjectFormat>>> = Object.freeze({
  "image/jpeg": "JPEG",
  "image/png": "PNG",
  "image/webp": "WEBP",
});

export function createMoveInPhotoObject(
  input: Readonly<{
    userId: string;
    recordId: string;
    roomId: string;
    contentType: string;
    sizeBytes: number;
  }>,
  dependencies: Readonly<{ randomId?: () => string }> = {},
): RecordPhotoObject {
  const contentType = validatePhotoUpload("MOVE_IN", input.contentType, input.sizeBytes);
  assertUuid(input.userId, "user");
  assertUuid(input.recordId, "record");
  assertUuid(input.roomId, "room");
  const objectId = dependencies.randomId?.() ?? randomUUID();
  assertUuid(objectId, "object");
  return Object.freeze({
    kind: "MOVE_IN",
    bucket: UPLOAD_LIMITS.movein.bucket,
    path: `${input.userId.toLowerCase()}/${input.recordId.toLowerCase()}/${input.roomId.toLowerCase()}/${objectId.toLowerCase()}.${extensionFor(contentType)}`,
    contentType,
    sizeBytes: input.sizeBytes,
  });
}

export function moveInPhotoObjectFromUploadedPath(input: Readonly<{
  userId: string;
  recordId: string;
  roomId: string;
  path: string;
  contentType: string;
  sizeBytes: number;
}>): RecordPhotoObject {
  const objectId = objectIdFromPath(input.path);
  const expected = createMoveInPhotoObject(input, {
    randomId: () => objectId,
  });
  if (input.path !== expected.path) throw invalidPath();
  return expected;
}

export function createReviewPhotoObject(input: Readonly<{
  draftId: string;
  photoId: string;
  contentType: string;
  sizeBytes: number;
}>): RecordPhotoObject {
  const contentType = validatePhotoUpload("REVIEW", input.contentType, input.sizeBytes);
  assertDraftId(input.draftId);
  assertUuid(input.photoId, "photo");
  return Object.freeze({
    kind: "REVIEW",
    bucket: UPLOAD_LIMITS.review.bucket,
    path: `pending/${input.draftId}/${input.photoId.toLowerCase()}.${extensionFor(contentType)}`,
    contentType,
    sizeBytes: input.sizeBytes,
  });
}

export function reviewPhotoObjectFromUploadedPath(input: Readonly<{
  draftId: string;
  photoId: string;
  path: string;
  contentType: string;
  sizeBytes: number;
}>): RecordPhotoObject {
  const normalized = validatePhotoUpload("REVIEW", input.contentType, input.sizeBytes);
  assertDraftId(input.draftId);
  assertUuid(input.photoId, "photo");
  const extension = extensionFor(normalized);
  const pathPattern = new RegExp(
    `^pending/${input.draftId}/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\.${extension}$`,
    "i",
  );
  if (!pathPattern.test(input.path)) throw invalidPath();
  return Object.freeze({
    kind: "REVIEW",
    bucket: UPLOAD_LIMITS.review.bucket,
    path: input.path,
    contentType: normalized,
    sizeBytes: input.sizeBytes,
  });
}

export function recordPhotoShadowRef(input: Readonly<{
  kind: RecordPhotoKind;
  scopeId: string;
  photoId: string;
  contentType: string;
}>): OriginalObjectRef | null {
  assertUuid(input.scopeId, "scope");
  assertUuid(input.photoId, "photo");
  const format = SHADOW_FORMAT[canonicalContentType(input.contentType)];
  // The shared ObjectStore contract does not yet claim HEIC/HEIF support.
  // Supabase remains authoritative for those formats; shadow telemetry marks
  // them unsupported instead of lying about a JPEG conversion that never ran.
  if (!format) return null;
  return createOriginalObjectRef({
    dataClass: input.kind === "MOVE_IN" ? "PROPERTY_EVIDENCE" : "COMMUNITY_CONTENT",
    scopeId: input.scopeId.toLowerCase(),
    objectId: input.photoId.toLowerCase(),
    format,
  });
}

export function validateStoredPhotoBytes(
  bytes: Buffer,
  contentType: string,
  expectedSize: number,
): void {
  if (!Buffer.isBuffer(bytes) || bytes.byteLength !== expectedSize) {
    throw invalidProviderResponse();
  }
  const type = canonicalContentType(contentType);
  const valid =
    (type === "image/jpeg" && isJpeg(bytes))
    || (type === "image/png" && isPng(bytes))
    || (type === "image/webp" && isWebp(bytes))
    || ((type === "image/heic" || type === "image/heif") && isHeifFamily(bytes));
  if (!valid) throw invalidProviderResponse();
}

export function canonicalContentType(value: string): string {
  return typeof value === "string"
    ? value.split(";", 1)[0]!.trim().toLowerCase()
    : "";
}

function validatePhotoUpload(
  kind: RecordPhotoKind,
  contentTypeValue: string,
  sizeBytes: number,
): string {
  const contentType = canonicalContentType(contentTypeValue);
  const limits = kind === "MOVE_IN" ? UPLOAD_LIMITS.movein : UPLOAD_LIMITS.review;
  if (!(limits.accept as readonly string[]).includes(contentType) || !MIME_EXTENSION[contentType]) {
    throw new RecordPhotoStorageError("INVALID_UPLOAD", "photo content type is invalid");
  }
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > limits.maxBytes) {
    throw new RecordPhotoStorageError("INVALID_UPLOAD", "photo size is invalid");
  }
  return contentType;
}

function extensionFor(contentType: string): string {
  const extension = MIME_EXTENSION[contentType];
  if (!extension) throw new RecordPhotoStorageError("INVALID_UPLOAD", "photo extension is invalid");
  return extension;
}

function objectIdFromPath(path: string): string {
  if (typeof path !== "string") throw invalidPath();
  const leaf = path.slice(path.lastIndexOf("/") + 1);
  const dot = leaf.lastIndexOf(".");
  if (dot <= 0) throw invalidPath();
  return leaf.slice(0, dot);
}

function assertUuid(value: string, label: string): void {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    throw new RecordPhotoStorageError("INVALID_UPLOAD", `${label} identity is invalid`);
  }
}

function assertDraftId(value: string): void {
  if (typeof value !== "string" || !DRAFT_PATTERN.test(value)) {
    throw new RecordPhotoStorageError("INVALID_UPLOAD", "review draft identity is invalid");
  }
}

function invalidPath(): RecordPhotoStorageError {
  return new RecordPhotoStorageError("INVALID_OBJECT_PATH", "photo object path is invalid");
}

function invalidProviderResponse(): RecordPhotoStorageError {
  return new RecordPhotoStorageError(
    "INVALID_PROVIDER_RESPONSE",
    "stored photo does not match the authorised upload",
  );
}

function isJpeg(bytes: Buffer): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

function isPng(bytes: Buffer): boolean {
  return bytes.length >= 8
    && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
}

function isWebp(bytes: Buffer): boolean {
  return bytes.length >= 12
    && bytes.toString("ascii", 0, 4) === "RIFF"
    && bytes.toString("ascii", 8, 12) === "WEBP";
}

function isHeifFamily(bytes: Buffer): boolean {
  if (bytes.length < 12 || bytes.toString("ascii", 4, 8) !== "ftyp") return false;
  const accepted = new Set([
    "heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs", "mif1", "msf1",
  ]);
  const limit = Math.min(bytes.length, 64);
  for (let offset = 8; offset + 4 <= limit; offset += 4) {
    if (accepted.has(bytes.toString("ascii", offset, offset + 4))) return true;
  }
  return false;
}
