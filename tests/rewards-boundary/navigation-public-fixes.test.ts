import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
const catalogue = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("@/lib/rewards/public-catalogue", () => ({ listPublicPartners: catalogue.list, publicPartnerHref: (partner: { id: string }) => `/rent-rewards/partners/${partner.id}` }));
import { PublicNav } from "@/components/marketing/PublicNav";
import NotFound from "@/app/not-found";
import AccountDeletionResult from "@/app/account-deletion/confirmed/page";
import Waitlist from "@/app/waitlist/page";
import sitemap from "@/app/sitemap";
import robots from "@/app/robots";
import { productRouteDecision } from "@/lib/product-surface";

afterEach(() => vi.unstubAllEnvs());
const surface = (name: string) => {
  vi.stubEnv("ACCQUI_PRODUCT_SURFACE", name); vi.stubEnv("NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", name);
  vi.stubEnv("NEXT_PUBLIC_CAREERS_SITE_URL", ""); vi.stubEnv("NEXT_PUBLIC_REWARDS_SITE_URL", "");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://accqui.com");
};
describe("public navigation fixes (offline rendering, not hosted acceptance)", () => {
  it("keeps Rewards sign-in and home local, with archived Events absent and Careers on its working origin", () => {
    surface("rewards");
    const html = renderToStaticMarkup(createElement(PublicNav));
    expect(html).toContain('href="/auth/signin?next=/app"');
    expect(html).toContain('href="/rent-rewards"');
    expect(html).not.toContain('href="https://accqui.com/events"');
    expect(html).toContain('href="https://accqui.com/careers"');
    expect(html).not.toContain('href="/portal"');
    expect(html).toContain('/accqui-logo.svg'); expect(html).not.toContain("play-publicnav");
  });
  it("directs main-site Rewards acquisition to the dedicated tenant without changing Careers authority", () => {
    surface("main");
    const html = renderToStaticMarkup(createElement(PublicNav));
    expect(html).toContain('href="https://rewards.accqui.com/rent-rewards"');
    expect(html).toContain('href="/auth/signin?next=/portal"');
    expect(productRouteDecision("careers", "/api/ai-review")).toEqual({ action: "allow" });
    expect(productRouteDecision("careers", "/api/ai-review/other")).toEqual({ action: "not-found" });
    expect(productRouteDecision("rewards", "/api/ai-review")).toEqual({ action: "not-found" });
  });
  it("indexes only the canonical public product with all returned GCP partner pages on Rewards", async () => {
    surface("rewards");
    catalogue.list.mockResolvedValue({ state: "ready", partners: Array.from({ length: 16 }, (_, index) => ({ id: `11111111-1111-4111-8111-${String(index + 1).padStart(12, "0")}` })) });
    const paths = (await sitemap()).map(item => new URL(item.url).pathname);
    expect(paths).toContain("/rent-rewards");
    expect(paths.filter(path => path.startsWith("/rent-rewards/partners/"))).toHaveLength(16);
    for (const path of ["/careers", "/events", "/review", "/waitlist", "/join/apply"]) expect(paths).not.toContain(path);
    expect((await sitemap()).every(item => item.url.startsWith("https://rewards.accqui.com/"))).toBe(true);
    expect(robots().sitemap).toBe("https://rewards.accqui.com/sitemap.xml");
    surface("careers");
    expect((await sitemap()).some(item => item.url.includes("/rent-rewards"))).toBe(false);
  });
  it("uses modern product-correct dead-link recovery and does not claim deletion from a URL", () => {
    surface("rewards");
    const missing = renderToStaticMarkup(createElement(NotFound));
    expect(missing).toContain('href="/rent-rewards"'); expect(missing).not.toContain('href="https://accqui.com/events"');
    expect(missing).not.toContain('href="/careers"'); expect(missing).not.toContain("dsgn-play");
    const deletion = renderToStaticMarkup(createElement(AccountDeletionResult));
    expect(deletion).toContain("does not confirm that an account was deleted");
    expect(deletion).not.toContain("Your account has been deleted.");
    expect(deletion).not.toContain("have been removed");
  });
  it("does not advertise an unapproved giveaway or paused property capabilities from the active waitlist page", () => {
    surface("main");
    const html = renderToStaticMarkup(createElement(Waitlist));
    expect(html).toContain("https://rewards.accqui.com/auth/signup?next=/app");
    expect(html).not.toMatch(/giveaway|Diljit|cashback|deposit protection|move.in/i);
  });
});
