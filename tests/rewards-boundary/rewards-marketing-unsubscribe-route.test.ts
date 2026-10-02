import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ legacy: vi.fn(), suppress: vi.fn(), status: vi.fn(), write: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: mocks.legacy }));
vi.mock("@/lib/email/suppression", () => ({ suppressEmail: mocks.suppress }));
vi.mock("@/lib/messaging/marketing-suppression", () => ({ marketingSuppressionRepository: () => ({ marketingSuppressionStatus: mocks.status, suppressMarketingEmail: mocks.write }) }));
import { GET, POST } from "@/app/api/unsubscribe/route";
import UnsubscribePage from "@/app/unsubscribe/page";
import { createMarketingUnsubscribeUrl } from "@/lib/messaging/marketing-unsubscribe";

const env = { ACCQUI_PRODUCT_SURFACE: "rewards", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards",
  REWARDS_MARKETING_UNSUBSCRIBE_ORIGIN: "https://rewards.example.test", REWARDS_MARKETING_UNSUBSCRIBE_KEY: Buffer.alloc(32, 49).toString("base64url") };
beforeEach(() => {
  vi.clearAllMocks(); for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  mocks.status.mockResolvedValue({ contractVersion: 1, suppressed: true }); mocks.write.mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllEnvs());
describe("actual unsubscribe route/page Rewards boundary (offline mocks, no hosted proof)", () => {
  it("signed-out GET and actual page render ask explicit POST and never mutate either authority", async () => {
    const url = new URL(createMarketingUnsubscribeUrl("synthetic@example.test", env)); const token = url.searchParams.get("token")!;
    url.pathname = "/api/unsubscribe";
    const response = await GET(new Request(url)); expect(response.status).toBe(303);
    const html = renderToStaticMarkup(await UnsubscribePage({ searchParams: Promise.resolve({ token }) }));
    expect(html).toContain('method="post"'); expect(html).toContain("Unsubscribe from promotional emails");
    expect(html).not.toContain("synthetic@example.test"); expect(html).not.toContain("You have been unsubscribed");
    expect(mocks.write).not.toHaveBeenCalled(); expect(mocks.status).not.toHaveBeenCalled(); expect(mocks.legacy).not.toHaveBeenCalled();
  });
  it("actual signed-out POST reaches durable GCP suppression, never legacy lookup", async () => {
    const url = new URL(createMarketingUnsubscribeUrl("synthetic@example.test", env)); url.pathname = "/api/unsubscribe";
    const response = await POST(new Request(url, { method: "POST" }));
    expect(response.status).toBe(200); expect(await response.json()).toEqual({ status: "unsubscribed" });
    expect(mocks.write).toHaveBeenCalledWith("synthetic@example.test"); expect(mocks.legacy).not.toHaveBeenCalled(); expect(mocks.suppress).not.toHaveBeenCalled();
  });
  it("HTML confirmation uses the official logo and reduced-motion design without exposing the recipient", async () => {
    const url = new URL(createMarketingUnsubscribeUrl("synthetic@example.test", env)); url.pathname = "/api/unsubscribe";
    const response = await POST(new Request(url, { method: "POST", headers: { accept: "text/html" } }));
    const html = await response.text();
    expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(html).toContain('/logo-lockup-ink.png'); expect(html).toContain('alt="Accqui"');
    expect(html).toContain('prefers-reduced-motion:reduce'); expect(html).toContain('Promotional emails stopped.');
    expect(html).toContain('Requested tickets, security and account messages are independent');
    expect(html).not.toContain('synthetic@example.test'); expect(html).not.toContain(url.searchParams.get("token")!);
  });
  it("HTML storage failure never claims success or exposes an internal error", async () => {
    mocks.status.mockRejectedValue(new Error("synthetic-private-provider-error"));
    const url = new URL(createMarketingUnsubscribeUrl("synthetic@example.test", env)); url.pathname = "/api/unsubscribe";
    const response = await POST(new Request(url, { method: "POST", headers: { accept: "text/html" } }));
    const html = await response.text();
    expect(response.status).toBe(503); expect(html).toContain("We couldn't confirm that change.");
    expect(html).not.toContain('Promotional emails stopped.'); expect(html).not.toContain('synthetic-private-provider-error');
    expect(mocks.write).not.toHaveBeenCalled();
  });
  it("invalid page token never discloses/changes preferences or accesses legacy", async () => {
    const html = renderToStaticMarkup(await UnsubscribePage({ searchParams: Promise.resolve({ token: "invalid" }) }));
    expect(html).toContain("No preference change is confirmed"); expect(html).not.toContain("<form");
    expect(mocks.legacy).not.toHaveBeenCalled(); expect(mocks.write).not.toHaveBeenCalled();
  });
  it("mismatched Rewards surface fails closed instead of using Careers storage", async () => {
    vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "careers");
    const response = await POST(new Request("https://rewards.example.test/api/unsubscribe?token=invalid", { method: "POST" }));
    expect(response.status).toBe(503); expect(mocks.legacy).not.toHaveBeenCalled(); expect(mocks.write).not.toHaveBeenCalled();
  });
  it("Careers keeps the existing random-token lookup/write path", async () => {
    vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "careers"); vi.stubEnv("NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", "careers");
    const maybeSingle = vi.fn(async () => ({ data: { id: "synthetic-recipient", email: "legacy@example.test" } }));
    const chain = { select: vi.fn(), eq: vi.fn(), maybeSingle, update: vi.fn() };
    chain.select.mockReturnValue(chain); chain.eq.mockReturnValue(chain); chain.update.mockReturnValue(chain);
    mocks.legacy.mockReturnValue({ from: vi.fn(() => chain) });
    const response = await POST(new Request("https://careers.example.test/api/unsubscribe?token=legacy-random", { method: "POST" }));
    expect(response.status).toBe(200); expect(mocks.suppress).toHaveBeenCalledWith("legacy@example.test", "unsubscribe", "restart-london");
    expect(mocks.write).not.toHaveBeenCalled();
  });
});
