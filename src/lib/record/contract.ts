import "server-only";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const NIL_UUID = "00000000-0000-0000-0000-000000000000";
const TOKEN_HASH_PATTERN = /^[0-9a-f]{64}$/u;

export type RecordActor = Readonly<{ userId: string }>;

export type MoveInRecordRead = Readonly<{
  id: string;
  user_id: string;
  address_line: string;
  city: string | null;
  postcode: string | null;
  move_in_date: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  last_exported_at: string | null;
}>;

export type MoveInRoomRead = Readonly<{
  id: string;
  record_id: string;
  name: string;
  notes: string | null;
  position: number;
  created_at: string;
}>;

export type MoveInPhotoRead = Readonly<{
  id: string;
  record_id: string;
  room_id: string;
  storage_path: string;
  mime: string | null;
  size_bytes: number | null;
  exif_taken_at: string | null;
  note: string | null;
  created_at: string;
}>;

export type RenterRecordSnapshot = Readonly<{
  allowed: boolean;
  record: MoveInRecordRead | null;
  rooms: readonly MoveInRoomRead[];
  photos: readonly MoveInPhotoRead[];
}>;

export type RecordInvitationPreview = Readonly<{
  id: string;
  email: string;
  expiresAt: string;
  acceptedAt: string | null;
  acceptedBy: string | null;
  revokedAt: string | null;
}>;

export interface RecordReadRepository {
  getRenterRecord(actor: RecordActor): Promise<RenterRecordSnapshot>;
  getInvitationByTokenHash(
    tokenHash: string,
  ): Promise<RecordInvitationPreview | null>;
}

export type RecordRepositoryErrorCode =
  | "RECORD_ACTOR_INVALID"
  | "RECORD_TOKEN_HASH_INVALID"
  | "RECORD_SOURCE_READ_FAILED"
  | "RECORD_TARGET_READ_FAILED"
  | "RECORD_TARGET_RESPONSE_INVALID"
  | "RECORD_SHADOW_CONFIGURATION_INVALID";

export class RecordRepositoryError extends Error {
  constructor(
    readonly code: RecordRepositoryErrorCode,
    cause?: unknown,
  ) {
    super("The move-in record repository operation failed.", { cause });
    this.name = "RecordRepositoryError";
  }
}

export function canonicalRecordActorId(actor: RecordActor): string {
  const userId = actor.userId.trim().toLowerCase();
  if (!UUID_PATTERN.test(userId) || userId === NIL_UUID) {
    throw new RecordRepositoryError("RECORD_ACTOR_INVALID");
  }
  return userId;
}

export function canonicalRecordTokenHash(value: string): string {
  const tokenHash = value.trim();
  if (!TOKEN_HASH_PATTERN.test(tokenHash)) {
    throw new RecordRepositoryError("RECORD_TOKEN_HASH_INVALID");
  }
  return tokenHash;
}
