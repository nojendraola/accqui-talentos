import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findPublicPartner, listPublicPartners } from "@/lib/rewards/public-catalogue";

const partnerId = "3b21a8b8-0df6-4f45-b654-a416e065f9ed";
const offerId = "65f2b418-ab5e-4f89-af07-d1d71db4a2af";
const locationId = "0d22dc6e-a405-4a30-b4ae-201d6658e58c";
const now = new Date("2026-09-30T12:00:00.000Z");

function partner(overrides: Record<string, unknown> = {}) {
  return {
    id: partnerId,
    sourceKey: "uyare",
    name: "UYARE",
    category: "Restaurant",
    description: "South Indian food in Leeds.",
    tags: ["food", "Leeds"],
    tint: "#e9eeff",
    pointsPerVisit: 100,
    locations: [{
      id: locationId,
      name: "Victoria Gate",
      address: "3rd Floor, Victoria Gate, George Street",
      postcode: "LS2 7AU",
      latitude: 53.799,
      longitude: -1.54,
      primary: true,
      openingHours: [{ day: 1, opens: "12:00", closes: "22:00" }],
      privateContact: "must be stripped",
    }],
    privateContact: "must be stripped",
    ...overrides,
  };
}

function offer(overrides: Record<string, unknown> = {}) {
  return {
    id: offerId,
    partnerId,
    partnerName: "UYARE",
    category: "Restaurant",
    tint: "#e9eeff",
    title: "25% off",
    description: "Sunday to Thursday.",
    type: "discount",
    discountPercent: 25,
    pointsCost: 500,
    terms: "Selected items only.",
    validTo: "2026-10-26",
    voucherValidityMinutes: 15,
    fundingReference: "must be stripped",
    ...overrides,
  };
}

function catalogueFetcher(partners: unknown[] = [partner()], offers: unknown[] = [offer()]) {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    void init;
    const path = new URL(String(url)).pathname;
    return Response.json(path.endsWith("/offers") ? { items: offers } : { items: partners });
  });
}

beforeEach(() => vi.stubEnv("REWARDS_API_BASE_URL", "https://rewards.example.test"));
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("public Rewards catalogue boundary", () => {
  it("makes an anonymous, uncached request to the dedicated public contract", async () => {
    const request = catalogueFetcher();
    const result = await listPublicPartners(request, now);
    expect(result.state).toBe("ready");
    expect(request).toHaveBeenCalledWith(
      "https://rewards.example.test/v1/public/catalogue/partners?limit=50",
      expect.objectContaining({
        method: "GET",
        cache: "no-store",
        redirect: "error",
        headers: { accept: "application/json" },
      }),
    );
    for (const call of request.mock.calls) {
      const options = call[1] as RequestInit;
      expect(new Headers(options.headers).has("authorization")).toBe(false);
    }
  });

  it("strips private fields and attaches only an allowlisted official logo", async () => {
    const request = catalogueFetcher();
    const result = await listPublicPartners(request, now);
    expect(result).toMatchObject({
      state: "ready",
      partners: [{
        id: partnerId,
        officialBrand: { key: "uyare", logoUrl: "/partner-logos/uyare.png" },
        locations: [{ name: "Victoria Gate", area: "LS2", primary: true }],
        offers: [{ id: offerId }],
      }],
    });
    expect(JSON.stringify(result)).not.toContain("privateContact");
    expect(JSON.stringify(result)).not.toContain("fundingReference");
    expect(JSON.stringify(result)).toContain("George Street");
    expect(JSON.stringify(result)).toContain("pointsCost");
    expect(JSON.stringify(result)).toContain("Selected items only");
    expect(JSON.stringify(result)).toContain("2026-10-26");
    expect(JSON.stringify(result)).not.toContain("latitude");
  });

  it("keeps only offers tied to the published partner", async () => {
    const wrongPartner = offer({ id: "63703453-7dce-4426-b0a0-47bbb27d4a8f", partnerId: "99e8115f-b538-46d4-8a82-3f5251fe20d8" });
    const request = catalogueFetcher([partner()], [offer(), wrongPartner]);
    const result = await listPublicPartners(request, now);
    expect(result.state === "ready" ? result.partners[0]?.offers.map((offer) => offer.id) : []).toEqual([offerId]);
  });

  it("follows cursor pages for partners and offers", async () => {
    const secondPartnerId = "8a275a4e-fb70-492c-b28c-5b0d9dd09b79";
    const secondOfferId = "84a44c14-c4d6-46fd-8519-593010ee94db";
    const partnerCursor = "b787c167-12fc-449e-88c5-849663dab4d8";
    const offerCursor = "990b5e08-b199-4fbf-a638-9f207cbb8dce";
    const request = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      void init;
      const parsed = new URL(String(url));
      const after = parsed.searchParams.get("after");
      if (parsed.pathname.endsWith("/offers")) {
        return Response.json(after
          ? { items: [offer({ id: secondOfferId, partnerId: secondPartnerId })] }
          : { items: [offer()], nextCursor: offerCursor });
      }
      return Response.json(after
        ? { items: [partner({ id: secondPartnerId, sourceKey: undefined, name: "Second partner" })] }
        : { items: [partner()], nextCursor: partnerCursor });
    });
    const result = await listPublicPartners(request, now);
    expect(result.state === "ready" ? result.partners.map((item) => item.id) : []).toEqual([partnerId, secondPartnerId]);
    expect(result.state === "ready" ? result.partners[1]?.offers.map((item) => item.id) : []).toEqual([secondOfferId]);
  });

  it("accepts the backend's maximum public text lengths and empty optional copy", async () => {
    const request = catalogueFetcher([
      partner({ name: "N".repeat(200), category: "C".repeat(120), description: "D".repeat(1_000) }),
    ], [offer({ title: "T".repeat(200), description: "", terms: "" })]);
    await expect(listPublicPartners(request, now)).resolves.toMatchObject({ state: "ready" });
  });

  it("fails closed on an absent endpoint, authentication challenge or malformed publication data", async () => {
    for (const response of [
      new Response(null, { status: 404 }),
      new Response(null, { status: 401 }),
      Response.json({ items: [partner({ pointsPerVisit: "not-a-number" })] }),
    ]) {
      const request = vi.fn().mockResolvedValue(response);
      await expect(listPublicPartners(request, now)).resolves.toEqual({ state: "unavailable" });
    }
  });

  it("distinguishes an empty published catalogue from an outage", async () => {
    const request = catalogueFetcher([], []);
    await expect(listPublicPartners(request, now)).resolves.toEqual({ state: "empty", partners: [] });
  });

  it("resolves a legacy source link through live identity after renaming, never by name", async () => {
    const request = catalogueFetcher([partner({ name: "Updated published business" })]);
    await expect(findPublicPartner("uyare", request, now)).resolves.toMatchObject({ state: "ready", partner: { id: partnerId, name: "Updated published business", officialBrand: { key: "uyare" } } });
    await expect(findPublicPartner("uyare", catalogueFetcher([partner({ sourceKey: undefined })]), now)).resolves.toEqual({ state: "not_found" });
    await expect(findPublicPartner("uyare", catalogueFetcher([], []), now)).resolves.toEqual({ state: "not_found" });
    await expect(findPublicPartner("uyare", vi.fn(async () => new Response(null, { status: 503 })), now)).resolves.toEqual({ state: "unavailable" });
  });

  it("uses updated live fields on each read and refuses duplicate identity mappings", async () => {
    let published = partner(); let benefits = offer();
    const request = vi.fn(async (url: string | URL | Request) => Response.json(new URL(String(url)).pathname.endsWith("offers") ? { items: [benefits] } : { items: [published] }));
    expect((await listPublicPartners(request, now)).state).toBe("ready");
    published = partner({ name: "Updated name", description: "Updated description", locations: [{ id: locationId, name: "Changed venue", address: "New address", postcode: "LS6 1AA", latitude: 53.8, longitude: -1.55, openingHours: [{ day: 2, opens: "10:00", closes: "21:00" }], primary: true }] });
    benefits = offer({ title: "Updated 10% offer", terms: "Updated restrictions", validTo: "2026-11-01", discountPercent: 10 });
    await expect(listPublicPartners(request, now)).resolves.toMatchObject({ state: "ready", partners: [{ name: "Updated name", description: "Updated description", locations: [{ address: "New address", openingHours: [{ day: 2, opens: "10:00", closes: "21:00" }] }], offers: [{ title: "Updated 10% offer", terms: "Updated restrictions", validTo: "2026-11-01", discountPercent: 10 }] }] });
    await expect(listPublicPartners(catalogueFetcher([partner(), partner({ id: "22222222-2222-4222-8222-222222222222" })]), now)).resolves.toEqual({ state: "unavailable" });
  });

  it("validates detail identifiers and response identity before rendering", async () => {
    const request = vi.fn();
    await expect(findPublicPartner("../private", request, now)).resolves.toEqual({ state: "not_found" });
    expect(request).not.toHaveBeenCalled();

    request
      .mockResolvedValueOnce(Response.json(partner({ id: "2b9a4717-54c1-4f20-8aa4-e4bd0b42a729" })))
      .mockResolvedValueOnce(Response.json({ items: [offer()] }));
    await expect(findPublicPartner(partnerId, request, now)).resolves.toEqual({ state: "unavailable" });

    request
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ items: [] }));
    await expect(findPublicPartner(partnerId, request, now)).resolves.toEqual({ state: "not_found" });
  });
});
