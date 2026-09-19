import { describe, expect, it, vi } from "vitest";
import type {
  PlatformRepository,
  PlatformRepositorySession,
} from "@/lib/platform/platform-repository";
import {
  CLOUD_SQL_PROPERTY_ACTIVE_ROOM_COUNT,
  CLOUD_SQL_PROPERTY_AUTHORITY,
  CLOUD_SQL_PROPERTY_DETAIL,
  CLOUD_SQL_PROPERTY_ROOMS,
  CloudSqlPropertyRepository,
} from "@/lib/property/repository/cloud-sql";

const ACTOR = "11111111-1111-4111-8111-111111111111";
const PROPERTY = "22222222-2222-4222-8222-222222222222";
const MEMBERSHIP = "33333333-3333-4333-8333-333333333333";

function membership() {
  return {
    id: MEMBERSHIP,
    property_id: PROPERTY,
    user_id: ACTOR,
    tenancy_id: null,
    occupancy_role: "TENANT",
    status: "ACTIVE",
    can_manage: true,
    starts_on: "2026-09-01",
    ends_on: null,
    occupancy_source: "SELF_CREATED",
    created_by: ACTOR,
    created_at: new Date("2026-09-01T10:00:00.000Z"),
    updated_at: new Date("2026-09-01T10:00:00.000Z"),
  };
}

function platform(
  query: PlatformRepositorySession["query"],
  identities: string[] = [],
): PlatformRepository {
  return {
    async withActor(identity, operation) {
      identities.push(identity.userId);
      return operation({ actorId: identity.userId, query } as unknown as PlatformRepositorySession);
    },
  };
}

describe("Cloud SQL property repository", () => {
  it("binds the verified actor and parameterizes the property id", async () => {
    const calls: Array<{ text: string; values: readonly unknown[] }> = [];
    const identities: string[] = [];
    const query = vi.fn(async (text: string, values: readonly unknown[]) => {
      calls.push({ text, values });
      return { rows: [membership()] };
    }) as PlatformRepositorySession["query"];
    const repository = new CloudSqlPropertyRepository(ACTOR, platform(query, identities));

    await expect(repository.getAuthority(PROPERTY)).resolves.toMatchObject({
      canRead: true,
      canManage: true,
      membership: { id: MEMBERSHIP, propertyId: PROPERTY },
    });
    expect(identities).toEqual([ACTOR]);
    expect(calls).toEqual([{ text: CLOUD_SQL_PROPERTY_AUTHORITY, values: [PROPERTY] }]);
    expect(CLOUD_SQL_PROPERTY_AUTHORITY).toContain("app_identity.current_user_id()");
    expect(CLOUD_SQL_PROPERTY_AUTHORITY).not.toContain(ACTOR);
    expect(CLOUD_SQL_PROPERTY_AUTHORITY).not.toContain(PROPERTY);
  });

  it("returns no detail without readable membership and performs no wider reads", async () => {
    const query = vi.fn(async () => ({ rows: [] })) as PlatformRepositorySession["query"];
    const repository = new CloudSqlPropertyRepository(ACTOR, platform(query));

    await expect(repository.getDetail(PROPERTY)).resolves.toBeNull();
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith(CLOUD_SQL_PROPERTY_AUTHORITY, [PROPERTY]);
  });

  it("maps an authorised detail without exposing address anchors or other memberships", async () => {
    const query = vi.fn(async (text: string) => {
      if (text === CLOUD_SQL_PROPERTY_AUTHORITY) return { rows: [membership()] };
      if (text === CLOUD_SQL_PROPERTY_DETAIL) {
        return { rows: [{
          id: PROPERTY,
          postcode: "SW1A 1AA",
          address_line1: "1 Example Street",
          address_line2: null,
          post_town: "London",
          country_code: "GB",
          jurisdiction: "ENGLAND",
          status: "ACTIVE",
          uprn: "000000000001",
          archived_at: null,
          created_at: new Date("2026-09-01T10:00:00.000Z"),
        }] };
      }
      if (text === CLOUD_SQL_PROPERTY_ROOMS) {
        return { rows: [{
          id: "44444444-4444-4444-8444-444444444444",
          property_id: PROPERTY,
          room_type: "bedroom",
          display_name: "Bedroom",
          scope: "PRIVATE",
          sequence: 1,
        }] };
      }
      throw new Error("unexpected query");
    }) as PlatformRepositorySession["query"];
    const repository = new CloudSqlPropertyRepository(ACTOR, platform(query));

    await expect(repository.getDetail(PROPERTY)).resolves.toMatchObject({
      property: { id: PROPERTY, jurisdiction: "ENGLAND" },
      membership: { id: MEMBERSHIP },
      rooms: [{ displayName: "Bedroom", scope: "PRIVATE" }],
    });
    const sql = [CLOUD_SQL_PROPERTY_DETAIL, CLOUD_SQL_PROPERTY_ROOMS].join("\n");
    expect(sql).not.toContain("property_address_anchors");
    expect(sql).not.toContain("latitude");
    expect(sql).not.toContain("longitude");
  });

  it("accepts only a safe integer room count", async () => {
    const good = vi.fn(async (text: string) => ({
      rows: text === CLOUD_SQL_PROPERTY_ACTIVE_ROOM_COUNT
        ? [{ room_count: "12" }]
        : [],
    })) as PlatformRepositorySession["query"];
    await expect(
      new CloudSqlPropertyRepository(ACTOR, platform(good)).countActiveRooms(PROPERTY),
    ).resolves.toBe(12);

    const bad = vi.fn(async () => ({ rows: [{ room_count: "12.5" }] })) as
      PlatformRepositorySession["query"];
    await expect(
      new CloudSqlPropertyRepository(ACTOR, platform(bad)).countActiveRooms(PROPERTY),
    ).rejects.toThrowError(/property repository read failed/i);
  });
});
