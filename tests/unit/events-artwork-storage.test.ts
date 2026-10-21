import { afterEach, describe, expect, it, vi } from "vitest";
import { artworkAdapter, artworkStoreAvailable, storeArtwork, isArtworkObjectName, __setArtworkObjectStoreForTests } from "@/lib/events/administration/artwork";
const EVENT = "ec4f5108-2c36-429d-a168-b42ebf43bf61";
afterEach(() => { vi.unstubAllEnvs(); __setArtworkObjectStoreForTests(null); });
describe("archived website artwork storage", () => {
  it.each(["gcs", "development"])("cannot select or invoke %s even when enabled", async adapter => {
    vi.stubEnv("EVENTS_SURFACE_ENABLED", "true"); vi.stubEnv("EVENTS_ARTWORK_STORE", adapter);
    const create = vi.fn(); __setArtworkObjectStoreForTests(create);
    expect(artworkAdapter()).toBeNull(); expect(artworkStoreAvailable()).toBe(false);
    await expect(storeArtwork(EVENT, new File(["synthetic"], "poster.png"))).rejects.toThrow("not configured"); expect(create).not.toHaveBeenCalled();
  });
});
describe("which object names are readable", () => {
  it("accepts the canonical key and the development name, and nothing else", () => {
    expect(isArtworkObjectName(
      `v1/events-artwork/${EVENT}/${EVENT}/original.png`,
    )).toBe(true);
    expect(isArtworkObjectName(`events/${EVENT}/${"a".repeat(64)}.png`)).toBe(true);

    for (const hostile of [
      "v1/events-artwork/../../property-evidence/x/original.png",
      `v1/property-evidence/${EVENT}/${EVENT}/original.png`,
      `v1/events-artwork/${EVENT}/${EVENT}/original.svg`,
      `v1/events-artwork/${EVENT}/${EVENT}/derivatives/thumb.png`,
      "/etc/passwd",
      "",
    ]) {
      expect(isArtworkObjectName(hostile)).toBe(false);
    }
  });
});
