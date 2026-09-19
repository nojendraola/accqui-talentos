import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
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

const RECORD_COLUMNS =
  "id,user_id,address_line,city,postcode,move_in_date,notes,created_at,updated_at,last_exported_at" as const;
const ROOM_COLUMNS = "id,record_id,name,notes,position,created_at" as const;
const PHOTO_COLUMNS =
  "id,record_id,room_id,storage_path,mime,size_bytes,exif_taken_at,note,created_at" as const;
const INVITATION_COLUMNS =
  "id,email,expires_at,accepted_at,accepted_by,revoked_at" as const;

function sourceError(cause: unknown): RecordRepositoryError {
  return cause instanceof RecordRepositoryError
    ? cause
    : new RecordRepositoryError("RECORD_SOURCE_READ_FAILED", cause);
}

/** Supabase remains authoritative. The user client preserves owner RLS. */
export class SupabaseRecordReadRepository implements RecordReadRepository {
  constructor(
    private readonly userDb: SupabaseClient<Database>,
    private readonly adminDb: SupabaseClient<Database>,
  ) {}

  async getRenterRecord(actor: RecordActor): Promise<RenterRecordSnapshot> {
    const userId = canonicalRecordActorId(actor);
    try {
      const { data: access, error: accessError } = await this.adminDb
        .from("beta_invites")
        .select("id")
        .eq("accepted_by", userId)
        .limit(1);
      if (accessError) throw accessError;
      if (!access?.length) {
        return { allowed: false, record: null, rooms: [], photos: [] };
      }

      const { data: record, error: recordError } = await this.userDb
        .from("move_in_records")
        .select(RECORD_COLUMNS)
        .eq("user_id", userId)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .limit(1)
        .maybeSingle();
      if (recordError) throw recordError;
      if (!record) {
        return { allowed: true, record: null, rooms: [], photos: [] };
      }

      const [roomsResult, photosResult] = await Promise.all([
        this.userDb
          .from("move_in_rooms")
          .select(ROOM_COLUMNS)
          .eq("record_id", record.id)
          .order("position", { ascending: true })
          .order("created_at", { ascending: true })
          .order("id", { ascending: true }),
        this.userDb
          .from("move_in_photos")
          .select(PHOTO_COLUMNS)
          .eq("record_id", record.id)
          .order("created_at", { ascending: true })
          .order("id", { ascending: true }),
      ]);
      if (roomsResult.error) throw roomsResult.error;
      if (photosResult.error) throw photosResult.error;

      return {
        allowed: true,
        record: mapMoveInRecord(record as MoveInRecordRow),
        rooms: mapMoveInRooms((roomsResult.data ?? []) as MoveInRoomRow[]),
        photos: mapMoveInPhotos((photosResult.data ?? []) as MoveInPhotoRow[]),
      };
    } catch (error) {
      throw sourceError(error);
    }
  }

  async getInvitationByTokenHash(tokenHashInput: string) {
    const tokenHash = canonicalRecordTokenHash(tokenHashInput);
    try {
      const { data, error } = await this.adminDb
        .from("beta_invites")
        .select(INVITATION_COLUMNS)
        .eq("token_hash", tokenHash)
        .maybeSingle();
      if (error) throw error;
      return data
        ? mapRecordInvitation(data as RecordInvitationRow)
        : null;
    } catch (error) {
      throw sourceError(error);
    }
  }
}
