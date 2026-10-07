// Mocked service boundaries and real React rendering. No hosted acceptance.
import { readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import type { ReactElement } from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { syntheticPublicPartners } from "./public-gcp-catalogue-fixtures";

const service = vi.hoisted(() => ({ list: vi.fn(), detail: vi.fn(), redirect: vi.fn() }));
vi.mock("@/lib/rewards/public-catalogue", () => ({
  listPublicPartners: service.list, getPublicPartner: service.detail,
  publicPartnerHref: (partner: { id: string }) => `/rent-rewards/partners/${partner.id}`,
}));
// Parent-owned integration dependency; this is a test double, not a runtime shim.
vi.mock("@/components/rewards/CatalogueRefresh", () => ({ CatalogueRefresh: () => createElement("span", { "data-catalogue-refresh": "mounted" }) }));
vi.mock("next/navigation", () => ({ redirect: service.redirect }));
vi.mock("next/link", () => ({ default: ({ children, ...props }: { children: ReactElement }) => createElement("a", props, children) }));
vi.mock("next/og", () => ({ ImageResponse: class {
  constructor(public element: ReactElement, public options: { width: number; height: number; status?: number; headers?: Record<string, string> }) {}
} }));

import ListPage, { generateMetadata as listMetadata, dynamic as listDynamic } from "@/app/rent-rewards/page";
import DetailPage, { generateMetadata as detailMetadata, dynamic as detailDynamic } from "@/app/rent-rewards/partners/[partnerId]/page";
import LegacyRedirect from "@/app/discover/[partnerId]/page";
import PartnerImage from "@/app/rent-rewards/partners/[partnerId]/opengraph-image";
import { showcaseOgImage, SHOWCASE_OG_SIZE } from "@/lib/rewards/partner-showcase-og";
import sitemap, { dynamic as sitemapDynamic } from "@/app/sitemap";
import { EXISTING_VOUCHER_TERMS } from "@/lib/rewards/public-offer-release";

const markup = (element: ReactElement) => renderToStaticMarkup(element);
type ImageTree = { element: ReactElement; options: { width: number; height: number; status?: number; headers?: Record<string, string> } };
const tree = (value: unknown) => value as ImageTree;
const params = (partnerId: string) => ({ params: Promise.resolve({ partnerId }) });
let partners = syntheticPublicPartners();

beforeEach(() => {
  vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "rewards");
  vi.stubEnv("NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", "rewards");
  vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", "false");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("No external network allowed"); }));
  partners = syntheticPublicPartners();
  service.list.mockResolvedValue({ state: "ready", partners });
  service.detail.mockImplementation(async (identifier: string) => {
    const partner = partners.find((item) => item.id === identifier || item.sourceKey === identifier);
    return partner ? { state: "ready", partner } : { state: "not_found" };
  });
  service.redirect.mockImplementation((href: string) => { throw new Error(`REDIRECT ${href}`); });
});
afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("GCP public catalogue page boundaries", () => {
  it("renders all sixteen service records with compact cards and complete linked details", async () => {
    const html = markup(await ListPage());
    expect(html.match(/class="market-partner-card"/g)).toHaveLength(16);
    for (const partner of partners) {
      expect(html).toContain(partner.name);
      expect(html).not.toContain(partner.description);
      expect(html).toContain(partner.offers[0].title);
      expect(html).toContain(partner.offers[0].terms);
      expect(html).toContain(`/rent-rewards/partners/${partner.id}`);
      const detail = markup(await DetailPage(params(partner.id)));
      expect(detail).toContain(partner.description);
      expect(detail).toContain(encodeURIComponent(`/app/offer/${partner.offers[0].id}`));
      expect(detail).toContain('class="market-offer-expiry"');
    }
    expect(html).toContain('data-catalogue-refresh="mounted"');
    expect(html).toContain(EXISTING_VOUCHER_TERMS);
    expect(html).not.toMatch(/Scheduled today|Offer today|Popular times|No offer published today/);
    expect(service.list).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
    expect(listDynamic).toBe("force-dynamic");
    expect(detailDynamic).toBe("force-dynamic");
    expect(sitemapDynamic).toBe("force-dynamic");
  });

  it("renders split and overnight business hours, exact economics and all published locations", async () => {
    partners[0].locations.push({ name: "Second venue", area: "LS2", primary: false });
    const html = markup(await DetailPage(params(partners[0].id)));
    expect(html).toContain("12:00–14:00, 17:00–22:00");
    expect(html).toContain("22:00–02:00 (next day)");
    expect(html).toContain("Second venue");
    expect(html).toContain("Opening hours are not published.");
    expect(html).not.toContain("Closed");
    for (const value of ["0 points", "15%", "25 points", "£1.25", "15 minutes", "30 November 2026", partners[0].offers[0].terms!]) expect(html).toContain(value);
    expect(html).toContain("https://www.google.com/maps/dir/?api=1&amp;destination=1%20Synthetic%20Street%2C%20LS1%201AA");
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('/partner-logos/synthetic.svg');
    expect(html).toContain('data-catalogue-refresh="mounted"');
  });

  it("treats missing hours, locations, dates and offer terms as unknown", async () => {
    partners[0].locations = [];
    partners[0].offers = [{ ...partners[0].offers[0], validTo: undefined, terms: undefined, pointsCost: undefined }];
    const html = markup(await DetailPage(params(partners[0].id)));
    expect(html).toContain("Location details and opening hours are not published.");
    expect(html).toContain("Published end date</dt><dd style=\"margin-left:0\">Not published");
    expect(html).toContain("Offer terms are not published.");
    expect(html).not.toContain("Closed");
    expect(html).not.toContain("Published points cost");
    expect(html).not.toContain("maps/dir");
  });

  it("uses fresh rename and offer edits across list, detail, metadata and social previews", async () => {
    const oldName = partners[0].name;
    partners[0] = { ...partners[0], name: "Edited fixture kitchen", description: "Updated by the business.", offers: [{ ...partners[0].offers[0], title: "New published headline", terms: "New exact terms: collection only." }] };
    const list = markup(await ListPage()), detail = markup(await DetailPage(params(partners[0].id)));
    const metadata = await detailMetadata(params(partners[0].id));
    const image = markup(tree(await PartnerImage(params(partners[0].id))).element);
    const rootImage = markup(tree(await showcaseOgImage()).element);
    for (const html of [list, detail, image, rootImage]) { expect(html).toContain(partners[0].name); expect(new RegExp(`${oldName}\\b`).test(html)).toBe(false); }
    for (const html of [list, detail]) expect(html).toContain("New exact terms: collection only.");
    expect(metadata.title).toContain("New published headline");
    expect(metadata.description).toContain("Updated by the business.");
  });

  it("removes a hidden record from every public surface without a static fallback", async () => {
    const hidden = partners.shift()!;
    const list = markup(await ListPage());
    const detail = markup(await DetailPage(params(hidden.id)));
    const metadata = await detailMetadata(params(hidden.id));
    const image = tree(await PartnerImage(params(hidden.id)));
    const urls = await sitemap();
    for (const html of [list, detail, markup(image.element), markup(tree(await showcaseOgImage()).element)]) expect(new RegExp(`${hidden.name}\\b`).test(html)).toBe(false);
    expect(detail).toContain("This partner is no longer available.");
    expect(metadata.robots).toMatchObject({ index: false });
    expect(image.options.status).toBe(404);
    expect(urls.some((item) => item.url.endsWith(hidden.id))).toBe(false);
    expect(urls.filter((item) => item.url.includes("/rent-rewards/partners/"))).toHaveLength(15);
  });

  it("keeps an empty catalogue distinct from an outage on page, metadata, OG and sitemap", async () => {
    service.list.mockResolvedValue({ state: "empty", partners: [] });
    expect(markup(await ListPage())).toContain('data-catalogue-state="empty"');
    expect((await listMetadata()).description).toContain("No partners are published yet.");
    expect(markup(tree(await showcaseOgImage()).element)).toContain("No partners are published yet.");
    expect((await sitemap()).some((item) => item.url.includes("/rent-rewards/partners/"))).toBe(false);
    service.list.mockResolvedValue({ state: "unavailable" });
    service.detail.mockResolvedValue({ state: "unavailable" });
    const list = markup(await ListPage()), detail = markup(await DetailPage(params(partners[0].id)));
    for (const html of [list, detail]) { expect(html).toContain('data-catalogue-state="unavailable"'); expect(html).toContain("Try again"); expect(html).not.toContain(partners[0].name); }
    expect((await listMetadata()).robots).toMatchObject({ index: false });
    expect((await detailMetadata(params(partners[0].id))).title).toContain("temporarily unavailable");
    for (const image of [tree(await showcaseOgImage()), tree(await PartnerImage(params(partners[0].id)))]) { expect(image.options.status).toBe(503); expect(image.options.headers).toEqual({ "Cache-Control": "no-store" }); }
    await expect(sitemap()).rejects.toThrow("temporarily unavailable");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("canonicalises only service-resolved source aliases and preserves the legacy public redirect", async () => {
    await expect(DetailPage(params(partners[0].sourceKey))).rejects.toThrow(`REDIRECT /rent-rewards/partners/${partners[0].id}`);
    expect(service.detail).toHaveBeenCalledWith(partners[0].sourceKey);
    expect((await detailMetadata(params(partners[0].sourceKey))).alternates?.canonical).toBe(`/rent-rewards/partners/${partners[0].id}`);
    await expect(LegacyRedirect(params(partners[0].sourceKey))).rejects.toThrow(`REDIRECT /rent-rewards/partners/${partners[0].sourceKey}`);
    expect(service.redirect).toHaveBeenCalledTimes(2);
  });

  it("makes authentication, member-offer and partner links product-aware on the main surface", async () => {
    vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "main");
    vi.stubEnv("NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", "main");
    vi.stubEnv("NEXT_PUBLIC_REWARDS_SITE_URL", "https://rewards.synthetic.invalid");
    const html = markup(await ListPage());
    expect(html).toContain(`https://rewards.synthetic.invalid/rent-rewards/partners/${partners[0].id}`);
    const detail = markup(await DetailPage(params(partners[0].id)));
    expect(detail).toContain(`https://rewards.synthetic.invalid/auth/signin?next=${encodeURIComponent(`/app/offer/${partners[0].offers[0].id}`)}`);
    expect(html).toContain("https://rewards.synthetic.invalid/auth/signup?next=/app/rent");
  });

  it.each(["false", "true"])("preserves release and rent gates for %s", async (flag) => {
    vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", flag);
    const html = markup(await DetailPage(params(partners[0].id)));
    expect(html).toContain(`data-club-redemption="${flag === "true" ? "enabled" : "not-open"}"`);
    expect(html.includes(EXISTING_VOUCHER_TERMS)).toBe(flag !== "true");
    expect(html.includes("Verified rent is required before any offer redemption.")).toBe(flag === "true");
    expect(html).not.toMatch(/Scheduled today|Valid 1 October/);
  });

  it("does not consult the Rewards catalogue from the Careers sitemap", async () => {
    vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "careers");
    vi.stubEnv("NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", "careers");
    await sitemap();
    expect(service.list).not.toHaveBeenCalled();
  });

  it("contains no static partner reads, generation, provider enrichment or mutation in owned runtime files", () => {
    const files = ["src/app/rent-rewards/page.tsx", "src/app/rent-rewards/partners/[partnerId]/page.tsx", "src/app/rent-rewards/partners/[partnerId]/opengraph-image.tsx", "src/components/marketing/PublicRewardsCatalogue.tsx", "src/lib/rewards/partner-showcase-og.tsx", "src/app/sitemap.ts"];
    for (const file of files) expect(readFileSync(file, "utf8")).not.toMatch(/LEEDS_PARTNER_SHOWCASE|findShowcasePartner|generateStaticParams|findGooglePlace|officialPartnerBrand\(|method:\s*["'](?:POST|PUT|DELETE)/);
  });

  it("encodes live, empty and unavailable previews as local PNGs without external assets", async () => {
    const images = [tree(await showcaseOgImage()), tree(await PartnerImage(params(partners[0].id)))];
    service.list.mockResolvedValue({ state: "empty", partners: [] });
    images.push(tree(await showcaseOgImage()));
    service.detail.mockResolvedValue({ state: "unavailable" });
    images.push(tree(await PartnerImage(params(partners[0].id))));
    const yogaUrl = pathToFileURL(realpathSync("node_modules/next/dist/compiled/@vercel/og/yoga.wasm")).href;
    const prefix = "data:application/octet-stream;base64,";
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.startsWith(prefix)) return new Response(new Uint8Array(Buffer.from(url.slice(prefix.length), "base64")));
      if (url === yogaUrl) return new Response(new Uint8Array(readFileSync(new URL(yogaUrl))));
      throw new Error(`External OG request refused: ${url}`);
    }));
    const { ImageResponse } = await vi.importActual<typeof import("next/og")>("next/og");
    for (const image of images) {
      expect(image.options).toMatchObject(SHOWCASE_OG_SIZE);
      const response = new ImageResponse(image.element, image.options);
      const png = Buffer.from(await response.arrayBuffer());
      expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      expect(png.readUInt32BE(16)).toBe(1200);
      expect(png.readUInt32BE(20)).toBe(630);
    }
  }, 30_000);
});
