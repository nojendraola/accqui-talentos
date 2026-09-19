import { describe, expect, it, vi } from "vitest";
import {
  OBJECT_STORE_PRODUCTION_ACK_ENV,
  selectObjectStores,
  type ProviderTaggedStore,
} from "@/lib/storage/object-store-selector";

function stores() {
  const supabase = { provider: "SUPABASE" as const };
  const gcs = { provider: "GCS" as const };
  return {
    supabase,
    gcs,
    factories: {
      supabase: vi.fn(() => supabase as ProviderTaggedStore),
      gcs: vi.fn(() => gcs as ProviderTaggedStore),
    },
  };
}

describe("object store selection", () => {
  it("keeps Supabase as the lazy default", () => {
    const fixture = stores();
    const selected = selectObjectStores({ factories: fixture.factories, env: {} });

    expect(selected).toEqual({
      mode: "supabase",
      authoritative: fixture.supabase,
      shadow: null,
    });
    expect(fixture.factories.gcs).not.toHaveBeenCalled();
  });

  it("uses Supabase authority and GCS observation in dual-read and shadow modes", () => {
    for (const mode of ["dual-read", "shadow"]) {
      const fixture = stores();
      const selected = selectObjectStores({
        factories: fixture.factories,
        env: { ACCQUI_OBJECT_STORE_MODE: mode },
      });
      expect(selected.mode).toBe("dual-read");
      expect(selected.authoritative).toBe(fixture.supabase);
      expect(selected.shadow).toBe(fixture.gcs);
    }
  });

  it("selects GCS only when explicitly configured", () => {
    const fixture = stores();
    const selected = selectObjectStores({
      factories: fixture.factories,
      env: { ACCQUI_OBJECT_STORE_MODE: "gcs" },
    });

    expect(selected.authoritative).toBe(fixture.gcs);
    expect(selected.shadow).toBeNull();
    expect(fixture.factories.supabase).not.toHaveBeenCalled();
  });

  it("fails closed on unknown modes and non-acknowledged production activation", () => {
    expect(() => selectObjectStores({
      factories: stores().factories,
      env: { ACCQUI_OBJECT_STORE_MODE: "fallback-to-anything" },
    })).toThrowError(/mode is invalid/);

    for (const mode of ["dual-read", "gcs"]) {
      expect(() => selectObjectStores({
        factories: stores().factories,
        env: { NODE_ENV: "production", ACCQUI_OBJECT_STORE_MODE: mode },
      })).toThrowError(/not enabled in production/);
    }
  });

  it("allows an explicit production acknowledgement but still validates providers", () => {
    const fixture = stores();
    expect(selectObjectStores({
      factories: fixture.factories,
      env: {
        NODE_ENV: "production",
        ACCQUI_OBJECT_STORE_MODE: "gcs",
        [OBJECT_STORE_PRODUCTION_ACK_ENV]: "true",
      },
    }).authoritative).toBe(fixture.gcs);

    expect(() => selectObjectStores<ProviderTaggedStore>({
      factories: {
        supabase: () => fixture.gcs,
        gcs: () => fixture.supabase,
      },
      env: {},
    })).toThrowError(/wrong provider/);
  });
});
