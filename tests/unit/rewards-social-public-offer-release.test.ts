// Social metadata and rendered image copy only; no live eligibility or rollout proof.
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { syntheticPublicPartners } from "../rewards-boundary/public-gcp-catalogue-fixtures";
vi.mock("@/lib/rewards/public-catalogue", () => ({
  listPublicPartners: async () => ({ state: "ready", partners: syntheticPublicPartners() }),
  getPublicPartner: async (id: string) => {
    const partner = syntheticPublicPartners().find((item) => item.id === id);
    return partner ? { state: "ready", partner } : { state: "not_found" };
  },
}));

vi.mock("next/og", () => ({
  ImageResponse: class {
    constructor(public element: ReactElement, public options: { width: number; height: number }) {}
  },
}));

import RootImage, { alt as rootAlt, dynamic as rootDynamic } from "@/app/rent-rewards/opengraph-image";
import PartnerImage, { alt as partnerAlt, dynamic as partnerDynamic } from "@/app/rent-rewards/partners/[partnerId]/opengraph-image";
import { SHOWCASE_OG_SIZE } from "@/lib/rewards/partner-showcase-og";
import { CLUB_NOT_OPEN, EXISTING_VOUCHER_TERMS, publicOfferReleaseCopy } from "@/lib/rewards/public-offer-release";

type ImageTree = { element: ReactElement; options: { width: number; height: number } };
const imageTree = (image: unknown) => image as ImageTree;
const textOf = (image: unknown) => renderToStaticMarkup(imageTree(image).element).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
const noAvailabilityPromise = /zero points|verify rent|redeem(?:ing)?|unlock|open offers?/i;

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("public offer release gate on social images", () => {
  it("keeps both statically exported alt descriptions neutral regardless of the runtime gate", () => {
    for (const [path, alt] of [
      ["src/app/rent-rewards/opengraph-image.tsx", rootAlt],
      ["src/app/rent-rewards/partners/[partnerId]/opengraph-image.tsx", partnerAlt],
    ]) {
      const source = readFileSync(path, "utf8");
      expect(source).toMatch(/export const alt = "[^"]+";/);
      expect(alt).toContain("Accqui");
      expect(alt).toContain("partner");
      expect(alt).toContain("published");
      expect(alt).not.toMatch(noAvailabilityPromise);
      expect(source).toContain('export const dynamic = "force-dynamic";');
    }
    expect(rootDynamic).toBe("force-dynamic");
    expect(partnerDynamic).toBe("force-dynamic");
  });

  it.each([undefined, "false", "TRUE", "1", " true ", ""])("root and all sixteen partner images stay closed for flag %s", async (flag) => {
    vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", flag);
    const fetcher = vi.fn(() => { throw new Error("Social images must use local assets only"); });
    vi.stubGlobal("fetch", fetcher);
    const root = await RootImage();
    const rootText = textOf(root);
    expect(rootText).toContain("Browse 16 published partners.");
    expect(rootText).toContain(publicOfferReleaseCopy(false).share);
    expect(imageTree(root).options).toMatchObject({ ...SHOWCASE_OG_SIZE, headers: { "Cache-Control": "no-store" } });
    for (const partner of syntheticPublicPartners()) {
      const image = await PartnerImage({ params: Promise.resolve({ partnerId: partner.id }) });
      const text = textOf(image);
      expect(text).toContain(partner.name.replace(/&/g, "&amp;"));
      expect(text).toContain(publicOfferReleaseCopy(false).partnerShare);
      expect(text).toContain("Published offers");
      for (const copy of [rootText, text]) {
        expect(copy).toContain(CLUB_NOT_OPEN);
        expect(copy).toContain(EXISTING_VOUCHER_TERMS);
        expect(copy).not.toMatch(noAvailabilityPromise);
      }
      expect(imageTree(image).options).toMatchObject({ ...SHOWCASE_OG_SIZE, headers: { "Cache-Control": "no-store" } });
    }
    expect(fetcher).not.toHaveBeenCalled();
    const markup = renderToStaticMarkup(imageTree(root).element);
    const logo = `data:image/svg+xml;base64,${readFileSync("public/accqui-logo.svg").toString("base64")}`;
    expect(markup).toContain(logo);
  });

  it("exact true restores the approved rent and account-availability terms on root and every partner", async () => {
    vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", "true");
    const root = textOf(await RootImage());
    expect(root).toContain("Browse 16 published partners.");
    expect(root).toContain(publicOfferReleaseCopy(true).share);
    expect(root).toContain("standard offers cost zero points after verification");
    expect(root).not.toContain(CLUB_NOT_OPEN);
    for (const partner of syntheticPublicPartners()) {
      const text = textOf(await PartnerImage({ params: Promise.resolve({ partnerId: partner.id }) }));
      expect(text).toContain(publicOfferReleaseCopy(true).partnerShare);
      expect(text).toContain("Published offers");
      for (const offer of partner.offers) expect(text).toContain(offer.title.replace(/&/g, "&amp;"));
      expect(text).not.toContain(CLUB_NOT_OPEN);
    }
  });

  it("unknown-partner fallback observes off/on/off changes at render time without caching a module-level gate", async () => {
    for (const flag of ["false", "true", "false"]) {
      vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", flag);
      const root = textOf(await RootImage());
      expect(root).toContain(publicOfferReleaseCopy(flag === "true").share);
      expect(root.includes(CLUB_NOT_OPEN)).toBe(flag !== "true");
      const unknown = textOf(await PartnerImage({ params: Promise.resolve({ partnerId: "unknown-partner" }) }));
      expect(unknown).toContain("This partner is no longer available.");
      expect(unknown).not.toMatch(/zero points|redeem|unlock/i);
    }
  });

  it.each(["false", "true"])("Next ImageResponse encodes the root and a multi-offer partner as local PNGs with gate %s", async (flag) => {
    vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", flag);
    // Next's WASM loader uses fetch for local/embedded assets too. Supply only
    // bundled WASM bytes, refusing every network or unrelated file request.
    const yogaUrl = pathToFileURL(realpathSync("node_modules/next/dist/compiled/@vercel/og/yoga.wasm")).href;
    const wasmDataPrefix = "data:application/octet-stream;base64,";
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.startsWith(wasmDataPrefix)) {
        const wasm = Buffer.from(url.slice(wasmDataPrefix.length), "base64");
        expect(wasm.subarray(0, 4).equals(Buffer.from([0, 97, 115, 109]))).toBe(true);
        return new Response(new Uint8Array(wasm));
      }
      if (url !== yogaUrl) throw new Error("No outbound requests in social rendering");
      return new Response(new Uint8Array(readFileSync(new URL(yogaUrl))));
    });
    vi.stubGlobal("fetch", fetcher);
    const { ImageResponse } = await vi.importActual<typeof import("next/og")>("next/og");
    for (const image of [await RootImage(), await PartnerImage({ params: Promise.resolve({ partnerId: syntheticPublicPartners()[0].id }) })]) {
      const tree = imageTree(image);
      const response = new ImageResponse(tree.element, tree.options);
      expect(response.headers.get("content-type")).toBe("image/png");
      const png = Buffer.from(await response.arrayBuffer());
      expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      expect(png.readUInt32BE(16)).toBe(1200);
      expect(png.readUInt32BE(20)).toBe(630);
    }
    for (const [input] of fetcher.mock.calls) {
      expect(String(input) === yogaUrl || String(input).startsWith(wasmDataPrefix)).toBe(true);
    }
  });
});
