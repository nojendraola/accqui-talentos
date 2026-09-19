import "server-only";

import type { PlatformSqlExecutor } from "@/lib/platform/cloud-sql";
import type { PlatformRepository } from "@/lib/platform/platform-repository";
import {
  canonicalRecordActorId,
  canonicalRecordTokenHash,
  RecordRepositoryError,
  type RecordActor,
  type RecordReadRepository,
  type RenterRecordSnapshot,
} from "./contract";
import {
  mapMoveInPhotos,
  mapMoveInRecord,
  mapMoveInRooms,
  mapRecordInvitation,
  type MoveInPhotoRow,
  type MoveInRecordRow,
  type MoveInRoomRow,
  type RecordInvitationRow,
} from "./mappers";

export const RECORD_ACCESS_SQL = `
SELECT invitation.id
FROM public.beta_invites AS invitation
WHERE invitation.accepted_by = app_record.current_actor_id()
ORDER BY invitation.accepted_at ASC NULLS LAST, invitation.id ASC
LIMIT 1;
`;

export const RECORD_ROW_SQL = `
SELECT
  record.id, record.user_id, record.address_line, record.city, record.postcode,
  record.move_in_date, record.notes, record.created_at, record.updated_at,
  record.last_exported_at
FROM public.move_in_records AS record
WHERE record.user_id = app_record.current_actor_id()
ORDER BY record.created_at ASC, record.id ASC
LIMIT 1;
`;

export const RECORD_ROOMS_SQL = `
SELECT room.id, room.record_id, room.name, room.notes, room.position, room.created_at
FROM public.move_in_rooms AS room
WHERE room.record_id = $1::uuid
ORDER BY room.position ASC, room.created_at ASC, room.id ASC;
`;

export const RECORD_PHOTOS_SQL = `
SELECT
  photo.id, photo.record_id, photo.room_id, photo.storage_path, photo.mime,
  photo.size_bytes, photo.exif_taken_at, photo.note, photo.created_at
FROM public.move_in_photos AS photo
WHERE photo.record_id = $1::uuid
ORDER BY photo.created_at ASC, photo.id ASC;
`;

export const RECORD_INVITATION_SQL = `
SELECT id, email, expires_at, accepted_at, accepted_by, revoked_at
FROM app_record.read_invitation_preview($1::text);
`;

function targetError(cause: unknown): RecordRepositoryError {
  return cause instanceof RecordRepositoryError
    ? cause
    : new RecordRepositoryError("RECORD_TARGET_READ_FAILED", cause);
}

function singleOrNull<Row>(rows: readonly Row[]): Row | null {
  if (rows.length > 1) {
    throw new RecordRepositoryError("RECORD_TARGET_RESPONSE_INVALID");
  }
  return rows[0] ?? null;
}

/** Read-only adapter. Neither dependency exposes a mutation method. */
export class CloudSqlRecordReadRepository implements RecordReadRepository {
  constructor(
    private readonly platform: PlatformRepository,
    private readonly invitationReader: PlatformSqlExecutor,
  ) {}

  async getRenterRecord(actor: RecordActor): Promise<RenterRecordSnapshot> {
    const userId = canonicalRecordActorId(actor);
    try {
      return await this.platform.withActor({ userId }, async (session) => {
        const access = await session.query<{ id: string }>(RECORD_ACCESS_SQL, []);
        if (!access.rows.length) {
          return { allowed: false, record: null, rooms: [], photos: [] };
        }

        const recordResult = await session.query<MoveInRecordRow>(
          RECORD_ROW_SQL,
          [],
        );
        const record = singleOrNull(recordResult.rows);
        if (!record) {
          return { allowed: true, record: null, rooms: [], photos: [] };
        }

        const [roomsResult, photosResult] = await Promise.all([
          session.query<MoveInRoomRow>(RECORD_ROOMS_SQL, [record.id]),
          session.query<MoveInPhotoRow>(RECORD_PHOTOS_SQL, [record.id]),
        ]);
        return {
          allowed: true,
          record: mapMoveInRecord(record),
          rooms: mapMoveInRooms(roomsResult.rows),
          photos: mapMoveInPhotos(photosResult.rows),
        };
      });
    } catch (error) {
      throw targetError(error);
    }
  }

  async getInvitationByTokenHash(tokenHashInput: string) {
    const tokenHash = canonicalRecordTokenHash(tokenHashInput);
    try {
      const result = await this.invitationReader.query<RecordInvitationRow>(
        RECORD_INVITATION_SQL,
        [tokenHash],
      );
      const invitation = singleOrNull(result.rows);
      return invitation ? mapRecordInvitation(invitation) : null;
    } catch (error) {
      throw targetError(error);
    }
  }
}
