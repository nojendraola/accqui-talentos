import "server-only";

import type {
  PropertyRepository,
  PropertyRepositoryOperation,
} from "./contract";

export type PropertyParityStatus = "MATCH" | "MISMATCH" | "SHADOW_UNAVAILABLE";

/** Intentionally contains no actor, property, occupancy, room or inspection key. */
export interface PropertyParityEvent {
  domain: "PROPERTY_READS";
  operation: PropertyRepositoryOperation;
  status: PropertyParityStatus;
  authoritativeProvider: "SUPABASE";
  shadowProvider: "CLOUD_SQL";
}

export type PropertyParityLogger = (event: PropertyParityEvent) => void;

function comparable(value: unknown): unknown {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/u.test(value)) {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? value : new Date(parsed).toISOString();
  }
  if (Array.isArray(value)) return value.map(comparable);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, nested]) => [key, comparable(nested)]),
    );
  }
  return value;
}

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(comparable(left)) === JSON.stringify(comparable(right));
}

function defaultLogger(event: PropertyParityEvent): void {
  console.info("[property-repository] parity", event);
}

/**
 * Supabase is always returned. Cloud SQL is observation-only, and its failure
 * never becomes a fallback or a renter-visible failure.
 */
export class ShadowPropertyRepository implements PropertyRepository {
  constructor(
    private readonly authoritative: PropertyRepository,
    private readonly shadow: PropertyRepository,
    private readonly log: PropertyParityLogger = defaultLogger,
  ) {}

  private async compare<Result>(
    operation: PropertyRepositoryOperation,
    primaryRead: () => Promise<Result>,
    shadowRead: () => Promise<Result>,
  ): Promise<Result> {
    const [primary, observed] = await Promise.allSettled([primaryRead(), shadowRead()]);
    if (primary.status === "rejected") throw primary.reason;
    this.log({
      domain: "PROPERTY_READS",
      operation,
      status:
        observed.status === "rejected"
          ? "SHADOW_UNAVAILABLE"
          : same(primary.value, observed.value)
            ? "MATCH"
            : "MISMATCH",
      authoritativeProvider: "SUPABASE",
      shadowProvider: "CLOUD_SQL",
    });
    return primary.value;
  }

  getAuthority(propertyId: string) {
    return this.compare(
      "AUTHORITY",
      () => this.authoritative.getAuthority(propertyId),
      () => this.shadow.getAuthority(propertyId),
    );
  }

  getDetail(propertyId: string) {
    return this.compare(
      "DETAIL",
      () => this.authoritative.getDetail(propertyId),
      () => this.shadow.getDetail(propertyId),
    );
  }

  listActiveProperties() {
    return this.compare(
      "LIST_ACTIVE",
      () => this.authoritative.listActiveProperties(),
      () => this.shadow.listActiveProperties(),
    );
  }

  getLiveMoveIn(propertyId: string) {
    return this.compare(
      "LIVE_MOVE_IN",
      () => this.authoritative.getLiveMoveIn(propertyId),
      () => this.shadow.getLiveMoveIn(propertyId),
    );
  }

  countActiveRooms(propertyId: string) {
    return this.compare(
      "ACTIVE_ROOM_COUNT",
      () => this.authoritative.countActiveRooms(propertyId),
      () => this.shadow.countActiveRooms(propertyId),
    );
  }
}
