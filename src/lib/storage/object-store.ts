/**
 * Provider-neutral object storage contracts.
 *
 * Callers never provide a bucket or a raw object key. They choose a server-side
 * data class and pass database UUIDs; this module constructs the only accepted
 * key shape. Implementations must validate the reference again at the boundary
 * because TypeScript types are not a security boundary.
 */

export const OBJECT_DATA_CLASSES = [
  "RECRUITMENT",
  "PROPERTY_EVIDENCE",
  "COMMUNITY_CONTENT",
  // Official artwork for an Accqui event. Its own class, and therefore its own
  // bucket: this is the only one of the four whose bytes are shown to the
  // public, and a class boundary is what stops a read path for a poster ever
  // being pointed at somebody's tenancy evidence.
  "EVENTS_ARTWORK",
] as const;

export type ObjectDataClass = (typeof OBJECT_DATA_CLASSES)[number];

export const OBJECT_FORMATS = {
  PDF: { contentType: "application/pdf", extension: "pdf" },
  DOC: { contentType: "application/msword", extension: "doc" },
  DOCX: {
    contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    extension: "docx",
  },
  JPEG: { contentType: "image/jpeg", extension: "jpg" },
  PNG: { contentType: "image/png", extension: "png" },
  WEBP: { contentType: "image/webp", extension: "webp" },
  WEBM: { contentType: "video/webm", extension: "webm" },
  MP4: { contentType: "video/mp4", extension: "mp4" },
  TEXT: { contentType: "text/plain", extension: "txt" },
  JSON: { contentType: "application/json", extension: "json" },
} as const;

export type ObjectFormat = keyof typeof OBJECT_FORMATS;
export type ObjectContentType = (typeof OBJECT_FORMATS)[ObjectFormat]["contentType"];
export type ObjectPurpose = "ORIGINAL" | "DERIVATIVE";

export const MAX_OBJECT_BYTES = 100 * 1024 * 1024;
export const MAX_SIGNED_URL_TTL_SECONDS = 15 * 60;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DERIVATIVE_VARIANT_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
const GENERATION_PATTERN = /^[1-9][0-9]{0,29}$/;

const DATA_CLASS_PATH: Record<ObjectDataClass, string> = {
  RECRUITMENT: "recruitment",
  PROPERTY_EVIDENCE: "property-evidence",
  COMMUNITY_CONTENT: "community-content",
  EVENTS_ARTWORK: "events-artwork",
};

interface BaseObjectRef {
  readonly dataClass: ObjectDataClass;
  readonly scopeId: string;
  readonly objectId: string;
  readonly format: ObjectFormat;
  readonly key: string;
}

export interface OriginalObjectRef extends BaseObjectRef {
  readonly purpose: "ORIGINAL";
}

export interface DerivativeObjectRef extends BaseObjectRef {
  readonly purpose: "DERIVATIVE";
  readonly variant: string;
}

export type StoredObjectRef = OriginalObjectRef | DerivativeObjectRef;

export interface UploadConstraints {
  readonly contentType: ObjectContentType;
  readonly minBytes: number;
  readonly maxBytes: number;
}

export interface SignedUploadAuthorization {
  readonly provider: "GCS";
  readonly method: "PUT";
  readonly url: string;
  readonly objectKey: string;
  readonly expiresAt: string;
  readonly generationMatch: string;
  readonly headers: Readonly<{
    "content-type": ObjectContentType;
    "x-goog-content-length-range": string;
    "x-goog-if-generation-match": string;
  }>;
  readonly constraints: UploadConstraints;
}

export interface SignedReadAuthorization {
  readonly provider: "GCS";
  readonly method: "GET";
  readonly url: string;
  readonly objectKey: string;
  readonly generation: string;
  readonly expiresAt: string;
}

export interface StoredObjectMetadata {
  readonly generation: string;
  readonly sizeBytes: number;
  readonly contentType: string | null;
}

export type ObjectStoreErrorCode =
  | "INVALID_REFERENCE"
  | "INVALID_CONSTRAINTS"
  | "INVALID_GENERATION"
  | "INVALID_TTL"
  | "WRONG_PURPOSE"
  | "BUCKET_NOT_PRIVATE"
  | "INVALID_PROVIDER_RESPONSE"
  | "STORE_UNAVAILABLE";

export class ObjectStoreError extends Error {
  readonly code: ObjectStoreErrorCode;

  constructor(code: ObjectStoreErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ObjectStoreError";
    this.code = code;
  }
}

export interface ObjectStore {
  readonly provider: "GCS";

  /** Create an immutable original. The implementation must use generation-match 0. */
  createOriginalUploadAuthorization(
    ref: OriginalObjectRef,
    constraints: UploadConstraints,
    ttlSeconds: number,
  ): Promise<SignedUploadAuthorization>;

  /** Create a derivative for the first time, also guarded by generation-match 0. */
  createDerivativeUploadAuthorization(
    ref: DerivativeObjectRef,
    constraints: UploadConstraints,
    ttlSeconds: number,
  ): Promise<SignedUploadAuthorization>;

  /** Replace only the exact derivative generation the server previously observed. */
  createDerivativeOverwriteAuthorization(
    ref: DerivativeObjectRef,
    constraints: UploadConstraints,
    expectedGeneration: string,
    ttlSeconds: number,
  ): Promise<SignedUploadAuthorization>;

  /** Read one exact generation; never mint an unversioned or public URL. */
  createReadAuthorization(
    ref: StoredObjectRef,
    expectedGeneration: string,
    ttlSeconds: number,
  ): Promise<SignedReadAuthorization>;

  stat(ref: StoredObjectRef): Promise<StoredObjectMetadata | null>;
  read(ref: StoredObjectRef, expectedGeneration: string): Promise<Buffer | null>;

  writeOriginal(
    ref: OriginalObjectRef,
    bytes: Buffer,
    constraints: UploadConstraints,
  ): Promise<void>;

  writeDerivative(
    ref: DerivativeObjectRef,
    bytes: Buffer,
    constraints: UploadConstraints,
  ): Promise<void>;

  overwriteDerivative(
    ref: DerivativeObjectRef,
    bytes: Buffer,
    constraints: UploadConstraints,
    expectedGeneration: string,
  ): Promise<void>;

  /** Delete only the exact generation the server observed. */
  delete(ref: StoredObjectRef, expectedGeneration: string): Promise<boolean>;
}

export function createOriginalObjectRef(input: {
  dataClass: ObjectDataClass;
  scopeId: string;
  objectId: string;
  format: ObjectFormat;
}): OriginalObjectRef {
  assertDataClass(input.dataClass);
  assertUuid(input.scopeId, "scopeId");
  assertUuid(input.objectId, "objectId");
  assertFormat(input.format);

  return Object.freeze({
    ...input,
    purpose: "ORIGINAL" as const,
    key: canonicalObjectKey({ ...input, purpose: "ORIGINAL" }),
  });
}

export function createDerivativeObjectRef(input: {
  dataClass: ObjectDataClass;
  scopeId: string;
  objectId: string;
  format: ObjectFormat;
  variant: string;
}): DerivativeObjectRef {
  assertDataClass(input.dataClass);
  assertUuid(input.scopeId, "scopeId");
  assertUuid(input.objectId, "objectId");
  assertFormat(input.format);
  assertDerivativeVariant(input.variant);

  return Object.freeze({
    ...input,
    purpose: "DERIVATIVE" as const,
    key: canonicalObjectKey({ ...input, purpose: "DERIVATIVE" }),
  });
}

export function uploadConstraintsFor(
  ref: StoredObjectRef,
  sizes: { minBytes?: number; maxBytes: number },
): UploadConstraints {
  assertObjectRef(ref);
  const constraints: UploadConstraints = Object.freeze({
    contentType: OBJECT_FORMATS[ref.format].contentType,
    minBytes: sizes.minBytes ?? 1,
    maxBytes: sizes.maxBytes,
  });
  assertUploadConstraints(ref, constraints);
  return constraints;
}

export function assertObjectRef(value: unknown): asserts value is StoredObjectRef {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ObjectStoreError("INVALID_REFERENCE", "object reference is invalid");
  }

  const ref = value as Partial<StoredObjectRef> & Record<string, unknown>;
  const keys = Object.keys(ref).sort();
  const expectedKeys = ref.purpose === "DERIVATIVE"
    ? ["dataClass", "format", "key", "objectId", "purpose", "scopeId", "variant"]
    : ["dataClass", "format", "key", "objectId", "purpose", "scopeId"];

  if (keys.length !== expectedKeys.length || keys.some((key, index) => key !== expectedKeys[index])) {
    throw new ObjectStoreError("INVALID_REFERENCE", "object reference contains unexpected fields");
  }

  assertDataClass(ref.dataClass);
  assertUuid(ref.scopeId, "scopeId");
  assertUuid(ref.objectId, "objectId");
  assertFormat(ref.format);

  if (ref.purpose !== "ORIGINAL" && ref.purpose !== "DERIVATIVE") {
    throw new ObjectStoreError("INVALID_REFERENCE", "object purpose is invalid");
  }
  if (ref.purpose === "DERIVATIVE") assertDerivativeVariant(ref.variant);

  const expected = canonicalObjectKey(ref as StoredObjectRef);
  if (ref.key !== expected) {
    throw new ObjectStoreError("INVALID_REFERENCE", "object key is not canonical");
  }
}

export function assertOriginalRef(value: unknown): asserts value is OriginalObjectRef {
  assertObjectRef(value);
  if (value.purpose !== "ORIGINAL") {
    throw new ObjectStoreError("WRONG_PURPOSE", "an original object reference is required");
  }
}

export function assertDerivativeRef(value: unknown): asserts value is DerivativeObjectRef {
  assertObjectRef(value);
  if (value.purpose !== "DERIVATIVE") {
    throw new ObjectStoreError("WRONG_PURPOSE", "a derivative object reference is required");
  }
}

export function assertUploadConstraints(
  ref: StoredObjectRef,
  constraints: UploadConstraints,
): void {
  assertObjectRef(ref);
  if (!constraints || typeof constraints !== "object") {
    throw new ObjectStoreError("INVALID_CONSTRAINTS", "upload constraints are required");
  }
  if (constraints.contentType !== OBJECT_FORMATS[ref.format].contentType) {
    throw new ObjectStoreError("INVALID_CONSTRAINTS", "content type does not match object format");
  }
  if (
    !Number.isSafeInteger(constraints.minBytes)
    || !Number.isSafeInteger(constraints.maxBytes)
    || constraints.minBytes < 1
    || constraints.maxBytes < constraints.minBytes
    || constraints.maxBytes > MAX_OBJECT_BYTES
  ) {
    throw new ObjectStoreError("INVALID_CONSTRAINTS", "upload byte range is invalid");
  }
}

export function assertBytesWithinConstraints(bytes: Buffer, constraints: UploadConstraints): void {
  if (!Buffer.isBuffer(bytes)) {
    throw new ObjectStoreError("INVALID_CONSTRAINTS", "upload bytes must be a Buffer");
  }
  if (bytes.byteLength < constraints.minBytes || bytes.byteLength > constraints.maxBytes) {
    throw new ObjectStoreError("INVALID_CONSTRAINTS", "upload size is outside the allowed range");
  }
}

export function assertGeneration(value: unknown): asserts value is string {
  if (typeof value !== "string" || !GENERATION_PATTERN.test(value)) {
    throw new ObjectStoreError("INVALID_GENERATION", "an exact positive object generation is required");
  }
}

export function assertSignedUrlTtl(ttlSeconds: unknown): asserts ttlSeconds is number {
  if (
    !Number.isSafeInteger(ttlSeconds)
    || (ttlSeconds as number) < 1
    || (ttlSeconds as number) > MAX_SIGNED_URL_TTL_SECONDS
  ) {
    throw new ObjectStoreError("INVALID_TTL", "signed URL TTL must be between 1 and 900 seconds");
  }
}

function assertDataClass(value: unknown): asserts value is ObjectDataClass {
  if (!OBJECT_DATA_CLASSES.includes(value as ObjectDataClass)) {
    throw new ObjectStoreError("INVALID_REFERENCE", "object data class is invalid");
  }
}

function assertFormat(value: unknown): asserts value is ObjectFormat {
  if (typeof value !== "string" || !(value in OBJECT_FORMATS)) {
    throw new ObjectStoreError("INVALID_REFERENCE", "object format is invalid");
  }
}

function assertUuid(value: unknown, field: string): asserts value is string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    throw new ObjectStoreError("INVALID_REFERENCE", `${field} must be a canonical UUID`);
  }
}

function assertDerivativeVariant(value: unknown): asserts value is string {
  if (
    typeof value !== "string"
    || !DERIVATIVE_VARIANT_PATTERN.test(value)
    || value === "original"
  ) {
    throw new ObjectStoreError("INVALID_REFERENCE", "derivative variant is invalid");
  }
}

type ObjectKeyInput =
  | Omit<OriginalObjectRef, "key">
  | Omit<DerivativeObjectRef, "key">
  | StoredObjectRef;

function canonicalObjectKey(ref: ObjectKeyInput): string {
  const prefix = `v1/${DATA_CLASS_PATH[ref.dataClass]}/${ref.scopeId}/${ref.objectId}`;
  const extension = OBJECT_FORMATS[ref.format].extension;
  return ref.purpose === "ORIGINAL"
    ? `${prefix}/original.${extension}`
    : `${prefix}/derivatives/${ref.variant}.${extension}`;
}
