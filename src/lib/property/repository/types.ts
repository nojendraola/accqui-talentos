import type {
  OccupancyRole,
  OccupancySource,
  OccupancyStatus,
  PropertyStatus,
} from "@/lib/property/occupancy";
import type { PropertyJurisdiction } from "@/lib/property/jurisdiction";
import type { RoomScope, RoomType } from "@/lib/property/rooms";

/** Provider-neutral form of one property membership row. */
export interface PropertyMembershipRecord {
  id: string;
  propertyId: string;
  userId: string;
  tenancyId: string | null;
  role: OccupancyRole;
  status: OccupancyStatus;
  canManage: boolean;
  startsOn: string;
  endsOn: string | null;
  source: OccupancySource;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PropertyAuthorityRecord {
  membership: PropertyMembershipRecord | null;
  canRead: boolean;
  canManage: boolean;
}

export interface PropertyListRecord {
  membership: Pick<PropertyMembershipRecord, "id" | "propertyId" | "startsOn">;
  property: {
    id: string;
    addressLine1: string;
    postTown: string | null;
    postcode: string;
    status: PropertyStatus;
  };
}

export interface PropertyRecord {
  id: string;
  postcode: string;
  addressLine1: string;
  addressLine2: string | null;
  postTown: string | null;
  countryCode: string;
  jurisdiction: PropertyJurisdiction;
  status: PropertyStatus;
  uprn: string | null;
  archivedAt: string | null;
  createdAt: string;
}

export interface PropertyRoomRecord {
  id: string;
  propertyId: string;
  roomType: RoomType;
  displayName: string;
  scope: RoomScope;
  sequence: number;
}

export interface PropertyDetailRecord {
  property: PropertyRecord;
  membership: PropertyMembershipRecord;
  rooms: PropertyRoomRecord[];
}

export interface LiveMoveInRecord {
  id: string;
  status: string;
  windowStartsAt: string;
  windowEndsAt: string;
}
