import "server-only";

import type {
  LiveMoveInRecord,
  PropertyAuthorityRecord,
  PropertyDetailRecord,
  PropertyListRecord,
} from "./types";

export type PropertyRepositoryOperation =
  | "AUTHORITY"
  | "DETAIL"
  | "LIST_ACTIVE"
  | "LIVE_MOVE_IN"
  | "ACTIVE_ROOM_COUNT";

export interface PropertyRepository {
  /** The actor is bound when the repository is created, never accepted here. */
  getAuthority(propertyId: string): Promise<PropertyAuthorityRecord>;
  getDetail(propertyId: string): Promise<PropertyDetailRecord | null>;
  listActiveProperties(): Promise<PropertyListRecord[]>;
  getLiveMoveIn(propertyId: string): Promise<LiveMoveInRecord | null>;
  countActiveRooms(propertyId: string): Promise<number>;
}

export class PropertyRepositoryError extends Error {
  constructor(readonly code: string, cause?: unknown) {
    super("The property repository read failed.", { cause });
    this.name = "PropertyRepositoryError";
  }
}

export const NO_PROPERTY_AUTHORITY: PropertyAuthorityRecord = Object.freeze({
  membership: null,
  canRead: false,
  canManage: false,
});

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const NIL_UUID = "00000000-0000-0000-0000-000000000000";

export function canonicalPropertyActorId(value: string): string {
  const actorId = value.trim().toLowerCase();
  if (!UUID_PATTERN.test(actorId) || actorId === NIL_UUID) {
    throw new PropertyRepositoryError("PROPERTY_ACTOR_INVALID");
  }
  return actorId;
}

export function canonicalPropertyId(value: string): string | null {
  const propertyId = value.trim().toLowerCase();
  return UUID_PATTERN.test(propertyId) && propertyId !== NIL_UUID
    ? propertyId
    : null;
}
