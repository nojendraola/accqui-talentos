import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  surface: "main" as "main" | "careers" | "rewards",
  authorize: vi.fn(),
  redirect: vi.fn(),
  overview: vi.fn(),
  recipients: vi.fn(),
  staff: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/product-surface", () => ({
  productSurface: () => mocks.surface,
  productHome: () => "/",
}));
vi.mock("@/lib/offers-desk/access", () => ({ authorizeOffersDesk: mocks.authorize }));
vi.mock("@/lib/offers-desk/repository", () => ({
  deskOverview: mocks.overview,
  listRecipients: mocks.recipients,
  listDeskStaff: mocks.staff,
}));
vi.mock("@/lib/offers-desk/catalogue", () => ({ DESK_OFFERS: [] }));
vi.mock("@/lib/rewards/partner-showcase", () => ({ findShowcasePartner: vi.fn(), inkFor: vi.fn() }));
vi.mock("@/components/ui/Logo", () => ({ Logo: vi.fn() }));
vi.mock("@/app/offers-desk/OffersDesk", () => ({ OffersDesk: vi.fn() }));

import OffersDeskPage from "@/app/offers-desk/page";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.surface = "main";
  mocks.redirect.mockImplementation((url: string) => { throw new Error(`redirect:${url}`); });
  mocks.authorize.mockResolvedValue({ ok: false, status: 401 });
  vi.unstubAllEnvs();
});

describe("Offers Desk product entry", () => {
  it.each(["main", "careers"] as const)("leaves the %s deployment before Rewards credentials or data reads", async (surface) => {
    mocks.surface = surface;
    await expect(OffersDeskPage()).rejects.toThrow("redirect:https://rewards.accqui.com/offers-desk");
    expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith("https://rewards.accqui.com/offers-desk");
    expect(mocks.authorize).not.toHaveBeenCalled();
    expect(mocks.overview).not.toHaveBeenCalled();
    expect(mocks.recipients).not.toHaveBeenCalled();
    expect(mocks.staff).not.toHaveBeenCalled();
  });

  it("uses the fixed protected destination even when an alternate Rewards URL is configured", async () => {
    vi.stubEnv("NEXT_PUBLIC_REWARDS_SITE_URL", "https://synthetic.invalid/redirect?next=https://other.invalid");
    await expect(OffersDeskPage()).rejects.toThrow("redirect:https://rewards.accqui.com/offers-desk");
    expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith("https://rewards.accqui.com/offers-desk");
    expect(mocks.authorize).not.toHaveBeenCalled();
  });

  it("retains the Rewards authority check and same-origin sign-in return path", async () => {
    mocks.surface = "rewards";
    await expect(OffersDeskPage()).rejects.toThrow("redirect:/auth/signin?reauth=1&next=/offers-desk");
    expect(mocks.authorize).toHaveBeenCalledExactlyOnceWith();
    expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith("/auth/signin?reauth=1&next=/offers-desk");
    expect(mocks.overview).not.toHaveBeenCalled();
    expect(mocks.recipients).not.toHaveBeenCalled();
    expect(mocks.staff).not.toHaveBeenCalled();
  });
});
