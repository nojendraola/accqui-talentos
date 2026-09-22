import { describe, expect, it } from "vitest";
import { createGcsObjectStoreFromEnv } from "@/lib/storage/object-store-selector";

const CORE = {
  ACCQUI_GCS_RECRUITMENT_BUCKET: "recruitment-bucket",
  ACCQUI_GCS_PROPERTY_EVIDENCE_BUCKET: "property-bucket",
  ACCQUI_GCS_COMMUNITY_CONTENT_BUCKET: "community-bucket",
};

describe("createGcsObjectStoreFromEnv", () => {
  // The shared factory serves recruitment, property evidence and community
  // content. Events artwork builds its own store, so an absent artwork bucket
  // must not take the others down in GCS or dual-read mode.
  it("does not require the Events artwork bucket", () => {
    expect(() => createGcsObjectStoreFromEnv(CORE)).not.toThrow();
  });

  it("still refuses when a bucket it serves is missing", () => {
    const incomplete = { ...CORE, ACCQUI_GCS_PROPERTY_EVIDENCE_BUCKET: undefined };
    expect(() => createGcsObjectStoreFromEnv(incomplete)).toThrowError(
      expect.objectContaining({ code: "STORE_UNAVAILABLE" }),
    );
  });
});
