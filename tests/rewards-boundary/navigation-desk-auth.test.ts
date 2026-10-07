import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), overview: vi.fn(), people: vi.fn(), staff: vi.fn(), redirect: vi.fn() }));
vi.mock("@/lib/offers-desk/access", () => ({ authorizeOffersDesk: mocks.auth }));
vi.mock("@/lib/offers-desk/repository", () => ({ deskOverview: mocks.overview, listRecipients: mocks.people, listDeskStaff: mocks.staff }));
vi.mock("@/app/offers-desk/OffersDesk", () => ({ OffersDesk: () => null }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
import Page from "@/app/offers-desk/page";
beforeEach(() => { vi.resetAllMocks(); mocks.redirect.mockImplementation(() => { throw new Error("TEST_REDIRECT"); }); });
it("requests explicit desk reauthentication before any private read on a downstream 401", async () => {
  mocks.auth.mockResolvedValue({ ok: false, status: 401 });
  await expect(Page()).rejects.toThrow("TEST_REDIRECT");
  expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith("/auth/signin?reauth=1&next=/offers-desk");
  for (const call of [mocks.overview, mocks.people, mocks.staff]) expect(call).not.toHaveBeenCalled();
});
