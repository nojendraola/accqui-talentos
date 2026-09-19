import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  LIVE_MOVE_IN_STATUSES,
} from "@/lib/property/inspection";
import {
  OCCUPANCY_ROLES,
  OCCUPANCY_SOURCES,
  OCCUPANCY_STATUSES,
  canActOnProperty,
  canReadProperty,
  isPropertyStatus,
  type OccupancyRole,
  type OccupancySource,
  type OccupancyStatus,
} from "@/lib/property/occupancy";
import { isSupportedJurisdiction } from "@/lib/property/jurisdiction";
import { isRoomScope, isRoomType } from "@/lib/property/rooms";
import type { Database } from "@/lib/supabase/types";
import {
  NO_PROPERTY_AUTHORITY,
  PropertyRepositoryError,
  canonicalPropertyId,
  type PropertyRepository,
} from "./contract";
import type {
  LiveMoveInRecord,
  PropertyAuthorityRecord,
  PropertyDetailRecord,
  PropertyListRecord,
  PropertyMembershipRecord,
} from "./types";

type OccupancyRow = Database["public"]["Tables"]["property_occupancies"]["Row"];

function oneOf<const Values extends readonly string[]>(
  values: Values,
  value: string,
): value is Values[number] {
  return values.includes(value);
}

function membership(row: OccupancyRow): PropertyMembershipRecord {
  if (
    !oneOf(OCCUPANCY_ROLES, row.occupancy_role) ||
    !oneOf(OCCUPANCY_STATUSES, row.status) ||
    !oneOf(OCCUPANCY_SOURCES, row.occupancy_source)
  ) {
    throw new PropertyRepositoryError("SUPABASE_PROPERTY_MEMBERSHIP_INVALID");
  }
  return {
    id: row.id,
    propertyId: row.property_id,
    userId: row.user_id,
    tenancyId: row.tenancy_id,
    role: row.occupancy_role as OccupancyRole,
    status: row.status as OccupancyStatus,
    canManage: row.can_manage,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    source: row.occupancy_source as OccupancySource,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function code(error: { code?: string } | null, fallback: string): string {
  return error?.code || fallback;
}

/** Supabase remains the authoritative implementation and default selector. */
export class SupabasePropertyRepository implements PropertyRepository {
  constructor(
    private readonly actorId: string,
    private readonly db: SupabaseClient<Database>,
  ) {}

  async getAuthority(propertyIdInput: string): Promise<PropertyAuthorityRecord> {
    const propertyId = canonicalPropertyId(propertyIdInput);
    if (!propertyId) return NO_PROPERTY_AUTHORITY;

    const { data, error } = await this.db
      .from("property_occupancies")
      .select("*")
      .eq("property_id", propertyId)
      .eq("user_id", this.actorId)
      .order("starts_on", { ascending: false })
      .order("id", { ascending: true });
    if (error) {
      throw new PropertyRepositoryError(code(error, "SUPABASE_PROPERTY_AUTHORITY_FAILED"), error);
    }

    const rows = (data ?? []) as OccupancyRow[];
    if (rows.length === 0) return NO_PROPERTY_AUTHORITY;
    const selected = rows.find((row) => row.status === "ACTIVE") ?? rows[0];
    const record = membership(selected);
    return {
      membership: record,
      canRead: canReadProperty(record.status),
      canManage: canActOnProperty(record.status) && record.canManage,
    };
  }

  async getDetail(propertyIdInput: string): Promise<PropertyDetailRecord | null> {
    const propertyId = canonicalPropertyId(propertyIdInput);
    if (!propertyId) return null;
    const authority = await this.getAuthority(propertyId);
    if (!authority.canRead || !authority.membership) return null;

    const [{ data: property, error: propertyError }, { data: rooms, error: roomError }] =
      await Promise.all([
        this.db
          .from("properties")
          .select(
            "id, postcode, address_line1, address_line2, post_town, country_code, jurisdiction, status, uprn, archived_at, created_at",
          )
          .eq("id", propertyId)
          .maybeSingle(),
        this.db
          .from("property_rooms")
          .select("id, property_id, room_type, display_name, scope, sequence")
          .eq("property_id", propertyId)
          .eq("status", "ACTIVE")
          .order("sequence", { ascending: true })
          .order("id", { ascending: true }),
      ]);
    if (propertyError || roomError) {
      const error = propertyError ?? roomError;
      throw new PropertyRepositoryError(
        code(error, "SUPABASE_PROPERTY_DETAIL_FAILED"),
        error,
      );
    }
    if (!property) return null;
    if (!isSupportedJurisdiction(property.jurisdiction) || !isPropertyStatus(property.status)) {
      throw new PropertyRepositoryError("SUPABASE_PROPERTY_DETAIL_INVALID");
    }

    const mappedRooms = (rooms ?? []).flatMap((room) => {
      if (!isRoomType(room.room_type) || !isRoomScope(room.scope)) return [];
      return [{
        id: room.id,
        propertyId: room.property_id,
        roomType: room.room_type,
        displayName: room.display_name,
        scope: room.scope,
        sequence: room.sequence,
      }];
    });

    return {
      property: {
        id: property.id,
        postcode: property.postcode,
        addressLine1: property.address_line1,
        addressLine2: property.address_line2,
        postTown: property.post_town,
        countryCode: property.country_code,
        jurisdiction: property.jurisdiction,
        status: property.status,
        uprn: property.uprn,
        archivedAt: property.archived_at,
        createdAt: property.created_at,
      },
      membership: authority.membership,
      rooms: mappedRooms,
    };
  }

  async listActiveProperties(): Promise<PropertyListRecord[]> {
    const { data, error } = await this.db
      .from("property_occupancies")
      .select(
        "id, property_id, starts_on, properties!inner(id, address_line1, post_town, postcode, status)",
      )
      .eq("user_id", this.actorId)
      .eq("status", "ACTIVE")
      .order("starts_on", { ascending: false })
      .order("id", { ascending: true });
    if (error) {
      throw new PropertyRepositoryError(code(error, "SUPABASE_PROPERTY_LIST_FAILED"), error);
    }

    return (data ?? []).flatMap((row) => {
      const property = row.properties as unknown as {
        id: string;
        address_line1: string;
        post_town: string | null;
        postcode: string;
        status: string;
      } | null;
      if (!property || !isPropertyStatus(property.status) || property.status !== "ACTIVE") {
        return [];
      }
      return [{
        membership: {
          id: row.id,
          propertyId: row.property_id,
          startsOn: row.starts_on,
        },
        property: {
          id: property.id,
          addressLine1: property.address_line1,
          postTown: property.post_town,
          postcode: property.postcode,
          status: property.status,
        },
      }];
    });
  }

  async getLiveMoveIn(propertyIdInput: string): Promise<LiveMoveInRecord | null> {
    const propertyId = canonicalPropertyId(propertyIdInput);
    if (!propertyId) return null;
    const authority = await this.getAuthority(propertyId);
    if (authority.membership?.status !== "ACTIVE") return null;

    const { data, error } = await this.db
      .from("property_inspections")
      .select("id, status, window_starts_at, window_ends_at")
      .eq("property_id", propertyId)
      .in("status", [...LIVE_MOVE_IN_STATUSES])
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (error) {
      throw new PropertyRepositoryError(code(error, "SUPABASE_PROPERTY_INSPECTION_FAILED"), error);
    }
    return data
      ? {
          id: data.id,
          status: data.status,
          windowStartsAt: data.window_starts_at,
          windowEndsAt: data.window_ends_at,
        }
      : null;
  }

  async countActiveRooms(propertyIdInput: string): Promise<number> {
    const propertyId = canonicalPropertyId(propertyIdInput);
    if (!propertyId) return 0;
    const authority = await this.getAuthority(propertyId);
    if (authority.membership?.status !== "ACTIVE") return 0;

    const { count, error } = await this.db
      .from("property_rooms")
      .select("id", { count: "exact", head: true })
      .eq("property_id", propertyId)
      .eq("status", "ACTIVE");
    if (error) {
      throw new PropertyRepositoryError(code(error, "SUPABASE_PROPERTY_ROOM_COUNT_FAILED"), error);
    }
    return count ?? 0;
  }
}
