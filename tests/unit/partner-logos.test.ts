import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PARTNER_LOGO_IDS, partnerLogo, partnerLogoSource } from "@/lib/rewards/partner-logos";
import { LEEDS_PARTNER_SHOWCASE } from "@/lib/rewards/partner-showcase";

const DIR = join(process.cwd(), "public/partner-logos");

/** Width and height from a PNG's IHDR chunk, which always follows the 8-byte signature. */
function pngSize(bytes: Buffer): { width: number; height: number } {
  expect(bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
  expect(bytes.subarray(12, 16).toString("ascii")).toBe("IHDR");
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

describe("hosted partner logos", () => {
  it("has a PNG for every listed logo, at exactly the recorded size", () => {
    for (const id of PARTNER_LOGO_IDS) {
      const bytes = readFileSync(join(DIR, `${id}.png`));
      const logo = partnerLogo(id)!;
      expect(pngSize(bytes), id).toEqual({ width: logo.width, height: logo.height });
      expect(bytes.byteLength, id).toBeLessThan(150_000);
    }
  });

  it("lists every file, so none is served without a recorded source", () => {
    expect(readdirSync(DIR).sort()).toEqual(PARTNER_LOGO_IDS.map((id) => `${id}.png`).sort());
    for (const id of PARTNER_LOGO_IDS) expect(partnerLogoSource(id), id).toMatch(/^https:\/\//);
  });

  it("belongs only to partners on the showcase, and knows nothing else", () => {
    const partners = new Set(LEEDS_PARTNER_SHOWCASE.map((partner) => partner.id));
    for (const id of PARTNER_LOGO_IDS) expect(partners.has(id), id).toBe(true);
    for (const key of ["", "not-a-partner", "__proto__", "constructor", "../uyare"]) {
      expect(partnerLogo(key)).toBeUndefined();
      expect(partnerLogoSource(key)).toBeUndefined();
    }
  });
});
