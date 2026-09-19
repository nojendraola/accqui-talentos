import "server-only";

import {
  RecordRepositoryError,
  type MoveInPhotoRead,
  type MoveInRecordRead,
  type MoveInRoomRead,
  type RecordInvitationPreview,
} from "./contract";

export type MoveInRecordRow = Omit<
  MoveInRecordRead,
  "created_at" | "updated_at" | "last_exported_at" | "move_in_date"
> & {
  created_at: Date | string;
  updated_at: Date | string;
  last_exported_at: Date | string | null;
  move_in_date: Date | string | null;
};

export type MoveInRoomRow = Omit<MoveInRoomRead, "created_at"> & {
  created_at: Date | string;
};

export type MoveInPhotoRow = Omit<
  MoveInPhotoRead,
  "created_at" | "exif_taken_at" | "size_bytes"
> & {
  created_at: Date | string;
  exif_taken_at: Date | string | null;
  size_bytes: bigint | number | string | null;
};

export type RecordInvitationRow = {
  id: string;
  email: string;
  expires_at: Date | string;
  accepted_at: Date | string | null;
  accepted_by: string | null;
  revoked_at: Date | string | null;
};

function timestamp(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new RecordRepositoryError("RECORD_TARGET_RESPONSE_INVALID");
  }
  return date.toISOString();
}

function optionalTimestamp(value: Date | string | null): string | null {
  return value === null ? null : timestamp(value);
}

function dateOnly(value: Date | string | null): string | null {
  if (value === null) return null;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(value)) {
    return value;
  }
  return timestamp(value).slice(0, 10);
}

function safeSize(value: bigint | number | string | null): number | null {
  if (value === null) return null;
  const parsed = typeof value === "bigint" ? Number(value) : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new RecordRepositoryError("RECORD_TARGET_RESPONSE_INVALID");
  }
  return parsed;
}

export function mapMoveInRecord(row: MoveInRecordRow): MoveInRecordRead {
  return {
    ...row,
    move_in_date: dateOnly(row.move_in_date),
    created_at: timestamp(row.created_at),
    updated_at: timestamp(row.updated_at),
    last_exported_at: optionalTimestamp(row.last_exported_at),
  };
}

export function mapMoveInRooms(
  rows: readonly MoveInRoomRow[],
): MoveInRoomRead[] {
  return rows.map((row) => ({ ...row, created_at: timestamp(row.created_at) }));
}

export function mapMoveInPhotos(
  rows: readonly MoveInPhotoRow[],
): MoveInPhotoRead[] {
  return rows.map((row) => ({
    ...row,
    size_bytes: safeSize(row.size_bytes),
    exif_taken_at: optionalTimestamp(row.exif_taken_at),
    created_at: timestamp(row.created_at),
  }));
}

export function mapRecordInvitation(
  row: RecordInvitationRow,
): RecordInvitationPreview {
  return {
    id: row.id,
    email: row.email,
    expiresAt: timestamp(row.expires_at),
    acceptedAt: optionalTimestamp(row.accepted_at),
    acceptedBy: row.accepted_by,
    revokedAt: optionalTimestamp(row.revoked_at),
  };
}
