// Rendered server-component checks with mocked access; not live RLS evidence.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
const mocks = vi.hoisted(() => ({ access: vi.fn(), redirect: vi.fn() }));
vi.mock("@/lib/rewards/partner-access", () => ({ getOwnPartnerAccess: mocks.access, getAdminPartnerAccessSummary: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
import { PartnerAccessStatus } from "@/components/rewards/PartnerAccessStatus";

const partner = "00000000-0000-4000-8000-000000000002";
async function render() { return renderToStaticMarkup(await PartnerAccessStatus({ title: "Your partner workspace" })); }
beforeEach(() => {
  vi.resetAllMocks();
  mocks.redirect.mockImplementation(() => { throw new Error("redirected"); });
});
describe("partner onboarding status rendering", () => {
  it("redirects an unauthenticated session", async () => {
    mocks.access.mockResolvedValue({ state: "unauthenticated" });
    await expect(render()).rejects.toThrow("redirected");
    expect(mocks.redirect).toHaveBeenCalledWith("/auth/signin?next=/partners/portal");
  });
  it("shows a load error, not an invented empty assignment", async () => {
    mocks.access.mockResolvedValue({ state: "unavailable" });
    const html = await render();
    expect(html).toContain('role="alert"');
    expect(html).not.toContain("No partner access has been assigned");
  });
  it("offers the public partner path for an empty account", async () => {
    mocks.access.mockResolvedValue({ state: "ready", assignments: [], hasMore: false });
    expect(await render()).toContain('href="/partners"');
  });
  it.each(["invited", "active", "suspended", "revoked"])("renders %s without an acceptance form", async (status) => {
    mocks.access.mockResolvedValue({ state: "ready", assignments: [{ id: partner, partner_id: partner, role: "readonly", status }], hasMore: false });
    const html = await render();
    expect(html).toContain(partner);
    expect(html).toContain("No invitation email has been sent by this page");
    expect(html).not.toContain("<form");
    expect(html.includes(`/partners/portal/locations?partner=${partner}`)).toBe(status === "active");
  });
  it("keeps the truncation notice", async () => {
    mocks.access.mockResolvedValue({ state: "ready", assignments: [], hasMore: true });
    expect(await render()).toContain("Showing your first 100 assignments");
  });
});
