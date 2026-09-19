import { describe, expect, it, vi } from "vitest";
import type { PropertyRepository } from "@/lib/property/repository";
import {
  PROPERTY_CLOUD_SQL_READS_ENABLED,
  PROPERTY_PRODUCTION_READS_ENABLED,
  propertyRepositoryForActor,
} from "@/lib/property/repository/selector";

const ACTOR = "11111111-1111-4111-8111-111111111111";

function repository(): PropertyRepository {
  return {
    getAuthority: vi.fn(),
    getDetail: vi.fn(),
    listActiveProperties: vi.fn(),
    getLiveMoveIn: vi.fn(),
    countActiveRooms: vi.fn(),
  };
}

describe("property repository selection", () => {
  it("keeps Supabase as the lazy default", () => {
    const supabase = repository();
    const factories = {
      supabase: vi.fn(() => supabase),
      cloudSql: vi.fn(() => repository()),
    };

    expect(propertyRepositoryForActor(ACTOR, { env: {}, factories })).toBe(supabase);
    expect(factories.supabase).toHaveBeenCalledWith(ACTOR);
    expect(factories.cloudSql).not.toHaveBeenCalled();
  });

  it("requires the read gate before constructing Cloud SQL", () => {
    const factories = {
      supabase: vi.fn(() => repository()),
      cloudSql: vi.fn(() => repository()),
    };

    expect(() => propertyRepositoryForActor(ACTOR, {
      env: { ACCQUI_PROPERTY_REPOSITORY_MODE: "shadow" },
      factories,
    })).toThrowError(/property repository read failed/i);
    expect(factories.cloudSql).not.toHaveBeenCalled();
  });

  it("permits shadow and Cloud SQL reads only behind explicit gates", () => {
    const supabase = repository();
    const cloudSql = repository();
    const factories = {
      supabase: vi.fn(() => supabase),
      cloudSql: vi.fn(() => cloudSql),
    };

    const shadow = propertyRepositoryForActor(ACTOR, {
      env: {
        ACCQUI_PROPERTY_REPOSITORY_MODE: "shadow",
        [PROPERTY_CLOUD_SQL_READS_ENABLED]: "true",
      },
      factories,
    });
    expect(shadow).not.toBe(supabase);

    expect(propertyRepositoryForActor(ACTOR, {
      env: {
        ACCQUI_PROPERTY_REPOSITORY_MODE: "cloud-sql",
        [PROPERTY_CLOUD_SQL_READS_ENABLED]: "true",
      },
      factories,
    })).toBe(cloudSql);
  });

  it("keeps production Cloud SQL reads default-off", () => {
    const factories = {
      supabase: vi.fn(() => repository()),
      cloudSql: vi.fn(() => repository()),
    };
    const base = {
      NODE_ENV: "production",
      ACCQUI_PROPERTY_REPOSITORY_MODE: "cloud-sql",
      [PROPERTY_CLOUD_SQL_READS_ENABLED]: "true",
    };

    expect(() => propertyRepositoryForActor(ACTOR, { env: base, factories }))
      .toThrowError(/property repository read failed/i);
    expect(propertyRepositoryForActor(ACTOR, {
      env: { ...base, [PROPERTY_PRODUCTION_READS_ENABLED]: "true" },
      factories,
    })).toBeDefined();
  });

  it("rejects nil, malformed and unknown configuration values", () => {
    const factories = {
      supabase: vi.fn(() => repository()),
      cloudSql: vi.fn(() => repository()),
    };
    for (const actor of ["", "not-a-uuid", "00000000-0000-0000-0000-000000000000"]) {
      expect(() => propertyRepositoryForActor(actor, { env: {}, factories }))
        .toThrowError(/property repository read failed/i);
    }
    expect(() => propertyRepositoryForActor(ACTOR, {
      env: { ACCQUI_PROPERTY_REPOSITORY_MODE: "fallback" },
      factories,
    })).toThrowError(/property repository read failed/i);
  });
});
