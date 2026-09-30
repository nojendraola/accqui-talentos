// Actual OfferDetailPage routing with synthetic catalogue data and mocked I/O.
// This is not hosted authentication, rent verification or API acceptance.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ quote: vi.fn(), status: vi.fn(), fetch: vi.fn() }));
vi.mock("@/lib/rewards/gateway", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/rewards/gateway")>(),
  getOfferQuote: mocks.quote,
}));
vi.mock("@/lib/rewards/renter-club-transport", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/rewards/renter-club-transport")>(),
  getRenterClubStatus: mocks.status,
}));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
  useRouter: () => ({ refresh: vi.fn() }),
}));

import { OfferDetailPage } from "@/components/rewards/RedemptionPages";
import { RenterClubOfferPage } from "@/components/rewards/RenterClubPages";
import type { RewardsViewModel } from "@/lib/rewards/view-model";

const offerId = "a92d4301-2aa9-4bf8-bd82-40fa7a93fd78";
const standardOffer: RewardsViewModel["offers"][number] = {
  id: offerId,
  partnerId: "62b4f614-b8ed-46f9-b46f-8ded74139b47",
  partnerName: "Routing fixture business",
  category: "Cafe",
  tint: "#eeeeee",
  title: "Published routing fixture offer",
  description: "Published routing fixture description",
  type: "discount",
  terms: "Published routing fixture terms",
  validTo: "2026-10-31",
  // The live catalogue represents standard offers by omitting pointsCost.
};
const rewards: RewardsViewModel = {
  mode: "live",
  balance: { available: 0, pending: 0, confirmed: 0 },
  activity: [], partners: [], journeys: [], offers: [standardOffer],
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("REWARDS_REDEMPTIONS_ENABLED", "false");
  mocks.fetch.mockRejectedValue(new Error("Unexpected transport in routing-only test"));
  vi.stubGlobal("fetch", mocks.fetch);
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("published standard offer routing with the old redemption flag off", () => {
  it.each([undefined, "false"])("preserves the existing detail page with club flag %s", async (clubFlag) => {
    vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", clubFlag);
    const page = await OfferDetailPage({ offerId, rewards });
    expect(page.type).not.toBe(RenterClubOfferPage);
    const html = renderToStaticMarkup(page);
    expect(html).toContain(standardOffer.title);
    expect(html).toContain(standardOffer.description);
    expect(html).toContain(standardOffer.terms);
    expect(html).toContain(standardOffer.partnerName);
    expect(html).toContain("Nothing is reserved yet.");
    expect(html).not.toMatch(/Local offers are not open yet|Local offers are temporarily unavailable|name="quoteToken"/);
    expect(mocks.quote).not.toHaveBeenCalled();
    expect(mocks.status).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("selects the real club offer component only when the club flag is exactly true", async () => {
    vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", "true");
    const page = await OfferDetailPage({ offerId, rewards });
    expect(page.type).toBe(RenterClubOfferPage);
    expect(page.props).toEqual({ offerId });
    expect(mocks.quote).not.toHaveBeenCalled();
    expect(mocks.status).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});
