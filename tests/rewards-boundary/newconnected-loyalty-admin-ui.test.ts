// Server-rendered real components with synthetic service doubles. Not hosted/device acceptance.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
const runtime = vi.hoisted(() => ({ enabled: vi.fn(), list: vi.fn(), action: vi.fn() }));
vi.mock("@/lib/rewards/admin-loyalty", async original => ({
  ...await original<typeof import("@/lib/rewards/admin-loyalty")>(), adminLoyaltyEnabled: runtime.enabled,
  adminLoyaltyTransport: { list: runtime.list }, adminLoyaltyObservedAt: () => Date.parse("2026-10-06T12:00:00.000Z"),
}));
vi.mock("@/app/admin/rewards/loyalty/actions", () => ({ loyaltyAdminAction: runtime.action }));
import Page from "@/app/admin/rewards/loyalty/page";
import { AdminLoyaltyWorkspace } from "@/components/rewards/AdminLoyaltyWorkspace";
import { AdminLoyaltyError, type AdminLoyaltyPolicy } from "@/lib/rewards/admin-loyalty";
import { item, now } from "./newconnected-loyalty-admin-test-data";
beforeEach(() => { vi.resetAllMocks(); runtime.enabled.mockReturnValue(true); runtime.list.mockResolvedValue({ items: [item] }); });
const render = (items: AdminLoyaltyPolicy[]) => renderToStaticMarkup(createElement(AdminLoyaltyWorkspace, { items, observedAt: now }));
describe("modern loyalty SuperAdmin workspace", () => {
  it("uses existing rw frame, official artwork and real policy fields, not sample sales/balances", async () => {
    const html = renderToStaticMarkup(await Page());
    expect(html).toContain("rw-page-heading"); expect(html).toContain("/accqui-logo.svg"); expect(html).toContain("rw-panel");
    expect(html).toContain(item.termsDigest); expect(html).toContain(item.program.rewardOfferTermsDigest); expect(html).toContain(item.program.partnerId);
    expect(html).toContain("Customer-declared spend is not verified sales"); expect(html).toContain("Unknown source state denies qualification");
    expect(html).not.toMatch(/synthetic-browser-session|Bearer|Award points|£|loyalty balance|<table/);
  });
  it("has explicit empty UTC expiry, distinct confirmed controls and narrow mobile grids", () => {
    const html = render([item]);
    expect(html).toMatch(/name="validUntil"[^>]*type="datetime-local"|type="datetime-local"[^>]*name="validUntil"/);
    expect(html).toContain("choose explicitly"); expect(html).not.toMatch(/name="validUntil"[^>]*value=/);
    expect(html).toContain('value="reviews"'); expect(html).toContain('value="publish"'); expect(html).toContain('value="revoke"');
    expect(html.match(/type="checkbox"/g)?.length).toBe(3); expect(html).toContain("sm:grid-cols-2"); expect(html).toContain("break-all");
    expect(html).toContain("UTC"); expect(html).toContain('dateTime="2026-11-01T00:00:00.000Z"');
  });
  it("false publication is history-unknown, never a fabricated revoked status", () => {
    const html = render([item]);
    expect(html).toContain("Not published"); expect(html).toContain("does not expose revocation history");
    expect(html).not.toMatch(/Publication revoked\.|Revoked at|Current approval granted/);
  });
  it("publication is recorded, not current approval; review editing disabled after publication", () => {
    const html = render([{ ...item, published: true }]);
    expect(html).toContain("Publication recorded"); expect(html).toMatch(/<fieldset disabled="" class="grid/);
    expect(html).toContain("live role and lifecycle checks remain server-owned");
  });
  it.each([null, { ...item.superAdminReview!, validUntil: "2026-10-05T00:00:00.000Z" },
    { ...item.superAdminReview!, reviewedAt: "2026-10-07T00:00:00.000Z" }])("missing/expired/future review disables publish honestly", review => {
    const html = render([{ ...item, superAdminReview: review }]);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Publish version/);
    expect(html).toMatch(/No recorded review|Review expired|Review time is in the future · unknown/);
    expect(html).not.toContain("Live approval verified");
  });
  it("disabled page attempts no loyalty service read", async () => {
    runtime.enabled.mockReturnValue(false);
    const html = renderToStaticMarkup(await Page());
    expect(html).toContain("Loyalty controls are switched off"); expect(runtime.list).not.toHaveBeenCalled();
    expect(html).not.toMatch(/name="operation"|program versions returned|No merchant-reviewed/);
  });
  it.each(["forbidden", "unavailable"] as const)("%s is not an empty or revoked catalogue", async code => {
    runtime.list.mockRejectedValue(new AdminLoyaltyError(code));
    const html = renderToStaticMarkup(await Page());
    expect(html).toContain(code === "forbidden" ? "Super Admin access required" : "Loyalty records are unavailable");
    expect(html).not.toMatch(/No merchant-reviewed|name="operation"|Publication recorded|Not published/);
  });
  it("shows authoritative empty and bounded data without claiming global counts", async () => {
    runtime.list.mockResolvedValue({ items: [] }); expect(renderToStaticMarkup(await Page())).toContain("No merchant-reviewed programs returned");
    runtime.list.mockResolvedValue({ items: Array.from({ length: 100 }, (_, index) => ({ ...item, program: { ...item.program, version: index + 1 } })) });
    expect(renderToStaticMarkup(await Page())).toContain("bounded to 100; this is not a complete catalogue");
  });
  it("terms are escaped, and noncontract evidence never enters the workspace", () => {
    const html = render([{ ...item, program: { ...item.program, terms: "<script>private test</script>" }, email: "PRIVATE_EMAIL", token: "PRIVATE_TOKEN" } as AdminLoyaltyPolicy]);
    expect(html).toContain("&lt;script&gt;"); expect(html).not.toContain("<script>private test"); expect(html).not.toMatch(/PRIVATE_EMAIL|PRIVATE_TOKEN/);
  });
});
