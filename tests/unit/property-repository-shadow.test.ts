import { describe, expect, it, vi } from "vitest";
import type { PropertyRepository } from "@/lib/property/repository";
import {
  ShadowPropertyRepository,
  type PropertyParityEvent,
} from "@/lib/property/repository/shadow";

const PROPERTY = "22222222-2222-4222-8222-222222222222";
const MEMBERSHIP = "33333333-3333-4333-8333-333333333333";

function repository(overrides: Partial<PropertyRepository> = {}): PropertyRepository {
  return {
    getAuthority: vi.fn(async () => ({ membership: null, canRead: false, canManage: false })),
    getDetail: vi.fn(async () => null),
    listActiveProperties: vi.fn(async () => []),
    getLiveMoveIn: vi.fn(async () => null),
    countActiveRooms: vi.fn(async () => 0),
    ...overrides,
  };
}

describe("property shadow reads", () => {
  it("returns Supabase and records a match without identifiers", async () => {
    const events: PropertyParityEvent[] = [];
    const value = [{
      membership: { id: MEMBERSHIP, propertyId: PROPERTY, startsOn: "2026-09-01" },
      property: {
        id: PROPERTY,
        addressLine1: "1 Hidden Street",
        postTown: "London",
        postcode: "SW1A 1AA",
        status: "ACTIVE" as const,
      },
    }];
    const dual = new ShadowPropertyRepository(
      repository({ listActiveProperties: vi.fn(async () => value) }),
      repository({ listActiveProperties: vi.fn(async () => structuredClone(value)) }),
      (event) => events.push(event),
    );

    await expect(dual.listActiveProperties()).resolves.toEqual(value);
    expect(events).toEqual([{
      domain: "PROPERTY_READS",
      operation: "LIST_ACTIVE",
      status: "MATCH",
      authoritativeProvider: "SUPABASE",
      shadowProvider: "CLOUD_SQL",
    }]);
    const logged = JSON.stringify(events);
    expect(logged).not.toContain(PROPERTY);
    expect(logged).not.toContain(MEMBERSHIP);
    expect(logged).not.toContain("Hidden Street");
  });

  it("does not turn a shadow mismatch or failure into fallback authority", async () => {
    const events: PropertyParityEvent[] = [];
    const authoritative = { membership: null, canRead: false, canManage: false };
    const dual = new ShadowPropertyRepository(
      repository({ getAuthority: vi.fn(async () => authoritative) }),
      repository({
        getAuthority: vi.fn(async () => ({
          membership: null,
          canRead: true,
          canManage: true,
        })),
        getDetail: vi.fn(async () => {
          throw new Error(`sensitive ${PROPERTY}`);
        }),
      }),
      (event) => events.push(event),
    );

    await expect(dual.getAuthority(PROPERTY)).resolves.toBe(authoritative);
    await expect(dual.getDetail(PROPERTY)).resolves.toBeNull();
    expect(events.map((event) => event.status)).toEqual([
      "MISMATCH",
      "SHADOW_UNAVAILABLE",
    ]);
    expect(JSON.stringify(events)).not.toContain(PROPERTY);
  });

  it("propagates an authoritative failure", async () => {
    const dual = new ShadowPropertyRepository(
      repository({ countActiveRooms: vi.fn(async () => { throw new Error("primary"); }) }),
      repository(),
      vi.fn(),
    );
    await expect(dual.countActiveRooms(PROPERTY)).rejects.toThrow("primary");
  });
});
