import "server-only";

import { LIVE_MOVE_IN_STATUSES } from "@/lib/property/inspection";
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
import type {
  PlatformRepository,
  PlatformRepositorySession,
} from "@/lib/platform/platform-repository";
import {
  NO_PROPERTY_AUTHORITY,
  PropertyRepositoryError,
  canonicalPropertyId,
  type PropertyRepository as PropertyReadRepository,
} from "./contract";
import type {
  LiveMoveInRecord,
  PropertyAuthorityRecord,
  PropertyDetailRecord,
  PropertyListRecord,
  PropertyMembershipRecord,
} from "./types";

type MembershipRow = {
  id: string;
  property_id: string;
  user_id: string;
  tenancy_id: string | null;
  occupancy_role: string;
  status: string;
  can_manage: boolean;
  starts_on: string;
  ends_on: string | null;
  occupancy_source: string;
  created_by: string | null;
  created_at: Date | string;
  updated_at: Date | string;
};

type PropertyRow = {
  id: string;
  postcode: string;
  address_line1: string;
  address_line2: string | null;
  post_town: string | null;
  country_code: string;
  jurisdiction: string;
  status: string;
  uprn: string | null;
  archived_at: Date | string | null;
  created_at: Date | string;
};

type RoomRow = {
  id: string;
  property_id: string;
  room_type: string;
  display_name: string;
  scope: string;
  sequence: number;
};

type ListRow = {
  membership_id: string;
  property_id: string;
  starts_on: string;
  address_line1: string;
  post_town: string | null;
  postcode: string;
  property_status: string;
};

type InspectionRow = {
  id: string;
  status: string;
  window_starts_at: Date | string;
  window_ends_at: Date | string;
};

export const CLOUD_SQL_PROPERTY_AUTHORITY = `
SELECT
  occupancy.id,
  occupancy.property_id,
  occupancy.user_id,
  occupancy.tenancy_id,
  occupancy.occupancy_role,
  occupancy.status,
  occupancy.can_manage,
  occupancy.starts_on,
  occupancy.ends_on,
  occupancy.occupancy_source,
  occupancy.created_by,
  occupancy.created_at,
  occupancy.updated_at
FROM public.property_occupancies AS occupancy
WHERE occupancy.property_id = $1::uuid
  AND occupancy.user_id = app_identity.current_user_id()
ORDER BY
  (occupancy.status = 'ACTIVE') DESC,
  occupancy.starts_on DESC,
  occupancy.id ASC
LIMIT 1;
`;

export const CLOUD_SQL_PROPERTY_DETAIL = `
SELECT
  property.id,
  property.postcode,
  property.address_line1,
  property.address_line2,
  property.post_town,
  property.country_code,
  property.jurisdiction,
  property.status,
  property.uprn,
  property.archived_at,
  property.created_at
FROM public.properties AS property
WHERE property.id = $1::uuid
  AND EXISTS (
    SELECT 1
    FROM public.property_occupancies AS actor_membership
    WHERE actor_membership.property_id = property.id
      AND actor_membership.user_id = app_identity.current_user_id()
      AND actor_membership.status IN ('ACTIVE', 'ENDED')
  )
LIMIT 1;
`;

export const CLOUD_SQL_PROPERTY_ROOMS = `
SELECT
  room.id,
  room.property_id,
  room.room_type,
  room.display_name,
  room.scope,
  room.sequence
FROM public.property_rooms AS room
WHERE room.property_id = $1::uuid
  AND room.status = 'ACTIVE'
  AND EXISTS (
    SELECT 1
    FROM public.property_occupancies AS actor_membership
    WHERE actor_membership.property_id = room.property_id
      AND actor_membership.user_id = app_identity.current_user_id()
      AND actor_membership.status IN ('ACTIVE', 'ENDED')
  )
ORDER BY room.sequence ASC, room.id ASC;
`;

export const CLOUD_SQL_PROPERTY_LIST_ACTIVE = `
SELECT
  membership.id AS membership_id,
  membership.property_id,
  membership.starts_on,
  property.address_line1,
  property.post_town,
  property.postcode,
  property.status AS property_status
FROM public.property_occupancies AS membership
INNER JOIN public.properties AS property
  ON property.id = membership.property_id
WHERE membership.user_id = app_identity.current_user_id()
  AND membership.status = 'ACTIVE'
  AND property.status = 'ACTIVE'
ORDER BY membership.starts_on DESC, membership.id ASC;
`;

export const CLOUD_SQL_PROPERTY_LIVE_MOVE_IN = `
SELECT
  inspection.id,
  inspection.status,
  inspection.window_starts_at,
  inspection.window_ends_at
FROM public.property_inspections AS inspection
WHERE inspection.property_id = $1::uuid
  AND inspection.status = ANY($2::text[])
  AND EXISTS (
    SELECT 1
    FROM public.property_occupancies AS actor_membership
    WHERE actor_membership.property_id = inspection.property_id
      AND actor_membership.user_id = app_identity.current_user_id()
      AND actor_membership.status = 'ACTIVE'
  )
ORDER BY inspection.created_at DESC, inspection.id ASC
LIMIT 1;
`;

export const CLOUD_SQL_PROPERTY_ACTIVE_ROOM_COUNT = `
SELECT count(*)::text AS room_count
FROM public.property_rooms AS room
WHERE room.property_id = $1::uuid
  AND room.status = 'ACTIVE'
  AND EXISTS (
    SELECT 1
    FROM public.property_occupancies AS actor_membership
    WHERE actor_membership.property_id = room.property_id
      AND actor_membership.user_id = app_identity.current_user_id()
      AND actor_membership.status = 'ACTIVE'
  );
`;

function oneOf<const Values extends readonly string[]>(
  values: Values,
  value: string,
): value is Values[number] {
  return values.includes(value);
}

function timestamp(value: Date | string): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  if (typeof value === "string" && !Number.isNaN(Date.parse(value))) return value;
  throw new PropertyRepositoryError("CLOUD_SQL_PROPERTY_TIMESTAMP_INVALID");
}

function optionalTimestamp(value: Date | string | null): string | null {
  return value === null ? null : timestamp(value);
}

function membership(row: MembershipRow): PropertyMembershipRecord {
  if (
    !oneOf(OCCUPANCY_ROLES, row.occupancy_role) ||
    !oneOf(OCCUPANCY_STATUSES, row.status) ||
    !oneOf(OCCUPANCY_SOURCES, row.occupancy_source)
  ) {
    throw new PropertyRepositoryError("CLOUD_SQL_PROPERTY_MEMBERSHIP_INVALID");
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
    createdAt: timestamp(row.created_at),
    updatedAt: timestamp(row.updated_at),
  };
}

function repositoryFailure(error: unknown): PropertyRepositoryError {
  return error instanceof PropertyRepositoryError
    ? error
    : new PropertyRepositoryError("CLOUD_SQL_PROPERTY_READ_FAILED", error);
}

export class CloudSqlPropertyRepository implements PropertyReadRepository {
  constructor(
    private readonly actorId: string,
    private readonly platform: PlatformRepository,
  ) {}

  private async authorityIn(
    session: PlatformRepositorySession,
    propertyId: string,
  ): Promise<PropertyAuthorityRecord> {
    const { rows } = await session.query<MembershipRow>(
      CLOUD_SQL_PROPERTY_AUTHORITY,
      [propertyId],
    );
    if (rows.length === 0) return NO_PROPERTY_AUTHORITY;
    if (rows.length !== 1) {
      throw new PropertyRepositoryError("CLOUD_SQL_PROPERTY_AUTHORITY_AMBIGUOUS");
    }
    const selected = membership(rows[0]);
    return {
      membership: selected,
      canRead: canReadProperty(selected.status),
      canManage: canActOnProperty(selected.status) && selected.canManage,
    };
  }

  async getAuthority(propertyIdInput: string): Promise<PropertyAuthorityRecord> {
    const propertyId = canonicalPropertyId(propertyIdInput);
    if (!propertyId) return NO_PROPERTY_AUTHORITY;
    try {
      return await this.platform.withActor(
        { userId: this.actorId },
        (session) => this.authorityIn(session, propertyId),
      );
    } catch (error) {
      throw repositoryFailure(error);
    }
  }

  async getDetail(propertyIdInput: string): Promise<PropertyDetailRecord | null> {
    const propertyId = canonicalPropertyId(propertyIdInput);
    if (!propertyId) return null;
    try {
      return await this.platform.withActor({ userId: this.actorId }, async (session) => {
        const authority = await this.authorityIn(session, propertyId);
        if (!authority.canRead || !authority.membership) return null;
        const [{ rows: properties }, { rows: rooms }] = await Promise.all([
          session.query<PropertyRow>(CLOUD_SQL_PROPERTY_DETAIL, [propertyId]),
          session.query<RoomRow>(CLOUD_SQL_PROPERTY_ROOMS, [propertyId]),
        ]);
        if (properties.length === 0) return null;
        if (properties.length !== 1) {
          throw new PropertyRepositoryError("CLOUD_SQL_PROPERTY_DETAIL_AMBIGUOUS");
        }
        const property = properties[0];
        if (
          !isSupportedJurisdiction(property.jurisdiction) ||
          !isPropertyStatus(property.status)
        ) {
          throw new PropertyRepositoryError("CLOUD_SQL_PROPERTY_DETAIL_INVALID");
        }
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
            archivedAt: optionalTimestamp(property.archived_at),
            createdAt: timestamp(property.created_at),
          },
          membership: authority.membership,
          rooms: rooms.flatMap((room) => {
            if (!isRoomType(room.room_type) || !isRoomScope(room.scope)) return [];
            return [{
              id: room.id,
              propertyId: room.property_id,
              roomType: room.room_type,
              displayName: room.display_name,
              scope: room.scope,
              sequence: room.sequence,
            }];
          }),
        };
      });
    } catch (error) {
      throw repositoryFailure(error);
    }
  }

  async listActiveProperties(): Promise<PropertyListRecord[]> {
    try {
      return await this.platform.withActor({ userId: this.actorId }, async (session) => {
        const { rows } = await session.query<ListRow>(
          CLOUD_SQL_PROPERTY_LIST_ACTIVE,
          [],
        );
        return rows.flatMap((row) => {
          if (!isPropertyStatus(row.property_status) || row.property_status !== "ACTIVE") {
            return [];
          }
          return [{
            membership: {
              id: row.membership_id,
              propertyId: row.property_id,
              startsOn: row.starts_on,
            },
            property: {
              id: row.property_id,
              addressLine1: row.address_line1,
              postTown: row.post_town,
              postcode: row.postcode,
              status: row.property_status,
            },
          }];
        });
      });
    } catch (error) {
      throw repositoryFailure(error);
    }
  }

  async getLiveMoveIn(propertyIdInput: string): Promise<LiveMoveInRecord | null> {
    const propertyId = canonicalPropertyId(propertyIdInput);
    if (!propertyId) return null;
    try {
      return await this.platform.withActor({ userId: this.actorId }, async (session) => {
        const { rows } = await session.query<InspectionRow>(
          CLOUD_SQL_PROPERTY_LIVE_MOVE_IN,
          [propertyId, [...LIVE_MOVE_IN_STATUSES]],
        );
        if (rows.length === 0) return null;
        if (
          rows.length !== 1 ||
          !(LIVE_MOVE_IN_STATUSES as readonly string[]).includes(rows[0].status)
        ) {
          throw new PropertyRepositoryError("CLOUD_SQL_PROPERTY_INSPECTION_INVALID");
        }
        return {
          id: rows[0].id,
          status: rows[0].status,
          windowStartsAt: timestamp(rows[0].window_starts_at),
          windowEndsAt: timestamp(rows[0].window_ends_at),
        };
      });
    } catch (error) {
      throw repositoryFailure(error);
    }
  }

  async countActiveRooms(propertyIdInput: string): Promise<number> {
    const propertyId = canonicalPropertyId(propertyIdInput);
    if (!propertyId) return 0;
    try {
      return await this.platform.withActor({ userId: this.actorId }, async (session) => {
        const { rows } = await session.query<{ room_count: string }>(
          CLOUD_SQL_PROPERTY_ACTIVE_ROOM_COUNT,
          [propertyId],
        );
        if (rows.length !== 1 || !/^\d+$/u.test(rows[0].room_count)) {
          throw new PropertyRepositoryError("CLOUD_SQL_PROPERTY_ROOM_COUNT_INVALID");
        }
        const count = Number(rows[0].room_count);
        if (!Number.isSafeInteger(count)) {
          throw new PropertyRepositoryError("CLOUD_SQL_PROPERTY_ROOM_COUNT_INVALID");
        }
        return count;
      });
    } catch (error) {
      throw repositoryFailure(error);
    }
  }
}
