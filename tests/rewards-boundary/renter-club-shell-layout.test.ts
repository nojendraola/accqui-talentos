import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Real shell/layout rendering with mocked identity and read-only data boundaries.
// This is not live auth, browser responsiveness, Cloud SQL or RLS verification.
const mocks = vi.hoisted(() => ({
  identity: vi.fn(), profile: vi.fn(), overview: vi.fn(), previewBalance: vi.fn(),
  pathname: vi.fn(), redirect: vi.fn(), journeysEnabled: vi.fn(), childRender: vi.fn(),
}));
vi.mock("next/navigation", () => ({ usePathname: mocks.pathname, redirect: mocks.redirect }));
vi.mock("@/lib/auth/current-browser-identity", () => ({ currentBrowserIdentity: mocks.identity }));
vi.mock("@/lib/events/reservations", () => ({ memberPointsBalance: mocks.previewBalance }));
vi.mock("@/lib/rewards/gateway", () => ({
  getRewardsMemberProfile: mocks.profile, isVisitCheckInEnabled: mocks.journeysEnabled,
}));
vi.mock("@/lib/rewards/view-model", () => ({ getRewardsViewModel: mocks.overview }));

import { RewardsShell } from "@/components/rewards/RewardsShell";
import RewardsLayout from "@/app/app/layout";

const identity = {
  userId: "13e62cf3-0cc9-439d-b95c-9c9a754ebcf9",
  verifiedEmail: "synthetic-private@example.test", mode: "identity-platform", assurance: "identity-platform",
};
const rawError = "SYNTHETIC_PRIVATE_UPSTREAM_ERROR";
const liveOverview = {
  mode: "live", balance: { available: 812, pending: 0, confirmed: 812 },
  activity: [], partners: [], offers: [], journeys: [],
};
const navLabels = ["Rewards navigation", "Mobile rewards navigation"] as const;
function ProtectedChild() {
  mocks.childRender();
  return createElement("p", { "data-protected-child": true }, "Protected renter-club content");
}
function nav(html: string, label: typeof navLabels[number]): string {
  const markup = Array.from(html.matchAll(/<nav\b[^>]*>[\s\S]*?<\/nav>/g))
    .find(([value]) => value.includes(`aria-label="${label}"`))?.[0];
  expect(markup, `missing actual ${label} markup`).toBeDefined();
  return markup!;
}
function expectLink(markup: string, href: string, present: boolean): void {
  if (present) expect(markup).toContain(`href="${href}"`);
  else expect(markup).not.toContain(`href="${href}"`);
}
function expectGatedLinks(html: string, local: boolean, referral: boolean): void {
  // The full menu is shared by desktop and the mobile navigation drawer.
  // The four mobile primary slots stay stable; optional features never evict Rent.
  const menu = nav(html, "Rewards navigation");
  expectLink(menu, "/app/local-offers", local);
  expectLink(menu, "/app/referrals", referral);
  const bottom = nav(html, "Mobile rewards navigation");
  expectLink(bottom, "/app/local-offers", false);
  expectLink(bottom, "/app/referrals", false);
  expect(Array.from(bottom.matchAll(/<a\b/g))).toHaveLength(4);
  for (const href of ["/app", "/app/discover", "/app/rewards", "/app/rent"]) expectLink(bottom, href, true);
  expect(html).toContain('id="rewards-navigation-panel"');
  expect(html).toMatch(/<button\b[^>]*aria-label="Open navigation"[^>]*aria-expanded="false"[^>]*aria-controls="rewards-navigation-panel"/);
}
function expectRentRetained(html: string): void {
  for (const label of navLabels) expectLink(nav(html, label), "/app/rent", true);
}
function expectChildren(html: string): void {
  expect(html).toContain('data-protected-child="true"');
  expect(html).toContain("Protected renter-club content");
  expect(mocks.childRender).toHaveBeenCalledTimes(1);
}
function expectUnknownBalance(html: string): void {
  expect(html).toContain("<strong>— pts</strong>");
  expect(html).not.toMatch(/<strong>0 pts<\/strong>|Sample|2,470 pts|2470 pts|SYNTHETIC_PRIVATE_UPSTREAM_ERROR/);
  expect(html).not.toContain(identity.verifiedEmail);
  expect(html).not.toContain(identity.userId);
}
function renderShell(props: Partial<ComponentProps<typeof RewardsShell>> = {}): string {
  // createElement supplies the required children through its third argument.
  return renderToStaticMarkup(createElement(RewardsShell, {
    displayName: "Synthetic member", availablePoints: null, ...props,
  } as ComponentProps<typeof RewardsShell>, createElement(ProtectedChild)));
}
async function renderLayout(): Promise<string> {
  return renderToStaticMarkup(await RewardsLayout({ children: createElement(ProtectedChild) }));
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("ACCQUI_REWARDS_DESIGN_PREVIEW", "false");
  vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", undefined);
  vi.stubEnv("REWARDS_REFERRAL_ATTRIBUTION_ENABLED", undefined);
  vi.stubEnv("REWARDS_MERCHANT_LOYALTY_ENABLED", undefined);
  mocks.pathname.mockReturnValue("/app");
  mocks.identity.mockResolvedValue({ ok: true, identity });
  mocks.profile.mockResolvedValue({ displayName: "Synthetic member" });
  mocks.overview.mockResolvedValue(liveOverview);
  mocks.journeysEnabled.mockReturnValue(false);
  mocks.redirect.mockImplementation(() => { throw new Error("MOCK_NEXT_REDIRECT"); });
});
afterEach(() => vi.unstubAllEnvs());

describe("actual RewardsShell gated navigation", () => {
  it("keeps loyalty off by default and marks its enabled menu link current", () => {
    expectLink(nav(renderShell(), "Rewards navigation"), "/app/loyalty", false);
    mocks.childRender.mockClear();
    mocks.pathname.mockReturnValue("/app/loyalty");
    const html = renderShell({ showLoyalty: true });
    const current=Array.from(nav(html,"Rewards navigation").matchAll(/<a\b[^>]*>/g))
      .find(([tag])=>tag.includes('href="/app/loyalty"'))?.[0];
    expect(current).toContain('aria-current="page"');
    expectLink(nav(html, "Mobile rewards navigation"), "/app/loyalty", false);
    expectRentRetained(html);
  });
  it("defaults both new links off in desktop and mobile, retaining rent and children", () => {
    const html = renderShell();
    expectGatedLinks(html, false, false);
    expectRentRetained(html);
    expectChildren(html);
    expectUnknownBalance(html);
    expect(mocks.pathname).toHaveBeenCalled();
  });

  it("keeps explicitly disabled links out of both navigation surfaces", () => {
    const html = renderShell({ showLocalOffers: false, showReferrals: false });
    expectGatedLinks(html, false, false);
    expectRentRetained(html);
  });

  it("makes enabled features reachable in the shared menu without crowding mobile or removing rent", () => {
    const html = renderShell({ showLocalOffers: true, showReferrals: true });
    expectGatedLinks(html, true, true);
    expectRentRetained(html);
    expectChildren(html);
  });

  it("retains the rent link in both navigation surfaces when the new features are enabled", () => {
    expectRentRetained(renderShell({ showLocalOffers: true, showReferrals: true }));
  });

  it.each(["/app/local-offers/confirmation", "/app/referrals"])("uses the mocked Next pathname to mark %s active", (pathname) => {
    mocks.pathname.mockReturnValue(pathname);
    const html = renderShell({ showLocalOffers: true, showReferrals: true });
    const href = pathname.startsWith("/app/local-offers") ? "/app/local-offers" : "/app/referrals";
    const activeLink = Array.from(nav(html, "Rewards navigation").matchAll(/<a\b[^>]*>/g))
      .find(([tag]) => tag.includes(`href="${href}"`))?.[0];
    expect(activeLink).toBeDefined();
    expect(activeLink).toContain('class="is-active"');
    expect(mocks.pathname).toHaveBeenCalled();
  });
});

describe("actual asynchronous RewardsLayout boundary", () => {
  it.each([undefined, "false", "TRUE", "true ", "true"])("advertises loyalty only for exact server gate %s", async flag => {
    vi.stubEnv("REWARDS_MERCHANT_LOYALTY_ENABLED", flag);
    const html = await renderLayout();
    expectLink(nav(html, "Rewards navigation"), "/app/loyalty", flag === "true");
    expectLink(nav(html, "Mobile rewards navigation"), "/app/loyalty", false);
    expectRentRetained(html);
  });
  it.each([
    { flag: undefined, enabled: false }, { flag: "false", enabled: false },
    { flag: "TRUE", enabled: false }, { flag: "true ", enabled: false },
    { flag: "true", enabled: true },
  ])("enables new links only for exact true flags: $flag", async ({ flag, enabled }) => {
    vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", flag);
    vi.stubEnv("REWARDS_REFERRAL_ATTRIBUTION_ENABLED", flag);
    const html = await renderLayout();
    expectGatedLinks(html, enabled, enabled);
    expectRentRetained(html);
    expectChildren(html);
    expect(mocks.profile).toHaveBeenCalledExactlyOnceWith(identity);
    expect(mocks.previewBalance).not.toHaveBeenCalled();
  });

  it.each([
    { local: true, referral: false }, { local: false, referral: true },
  ])("wires the two deployment flags independently: %j", async ({ local, referral }) => {
    vi.stubEnv("REWARDS_RENTER_CLUB_ENABLED", local ? "true" : "false");
    vi.stubEnv("REWARDS_REFERRAL_ATTRIBUTION_ENABLED", referral ? "true" : "false");
    expectGatedLinks(await renderLayout(), local, referral);
  });

  it("renders signed-in children with generic Member and unknown balance if both reads reject", async () => {
    mocks.profile.mockRejectedValue(new Error(rawError));
    mocks.overview.mockRejectedValue(new Error(rawError));
    const html = await renderLayout();
    expectChildren(html);
    expect(html).toContain("<strong>Member</strong>");
    expect(html).not.toContain("Synthetic member");
    expectUnknownBalance(html);
    expect(mocks.profile).toHaveBeenCalledExactlyOnceWith(identity);
    expect(mocks.overview).toHaveBeenCalledTimes(1);
    expect(mocks.redirect).not.toHaveBeenCalled();
    expect(mocks.previewBalance).not.toHaveBeenCalled();
  });

  it("preserves a known live balance when only the profile rejects", async () => {
    mocks.profile.mockRejectedValue(new Error(rawError));
    const html = await renderLayout();
    expectChildren(html);
    expect(html).toContain("<strong>Member</strong>");
    expect(html).toContain("<strong>812 pts</strong>");
    expect(html).not.toContain(rawError);
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("preserves the known member label and children when only the overview rejects", async () => {
    mocks.overview.mockRejectedValue(new Error(rawError));
    const html = await renderLayout();
    expectChildren(html);
    expect(html).toContain("<strong>Synthetic member</strong>");
    expectUnknownBalance(html);
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it.each([
    { mode: "unavailable", available: 0 }, { mode: "preview", available: 2470 },
  ])("does not invent an authenticated balance from $mode data", async ({ mode, available }) => {
    mocks.overview.mockResolvedValue({ ...liveOverview, mode, balance: { available, pending: 0, confirmed: available } });
    const html = await renderLayout();
    expectChildren(html);
    expectUnknownBalance(html);
    expect(mocks.previewBalance).not.toHaveBeenCalled();
  });

  it("keeps an authoritative live zero distinct from unknown", async () => {
    mocks.overview.mockResolvedValue({ ...liveOverview, balance: { available: 0, pending: 0, confirmed: 0 } });
    const html = await renderLayout();
    expectChildren(html);
    expect(html).toContain("<strong>0 pts</strong>");
    expect(html).not.toContain("<strong>— pts</strong>");
    expect(html).not.toContain("Sample");
  });

  it("waits for a known identity before starting member reads or rendering children", async () => {
    let resolveIdentity!: (value: { ok: true; identity: typeof identity }) => void;
    mocks.identity.mockReturnValue(new Promise((resolve) => { resolveIdentity = resolve; }));
    const pending = renderLayout();
    await Promise.resolve();
    expect(mocks.profile).not.toHaveBeenCalled();
    expect(mocks.overview).not.toHaveBeenCalled();
    expect(mocks.previewBalance).not.toHaveBeenCalled();
    expect(mocks.childRender).not.toHaveBeenCalled();
    resolveIdentity({ ok: true, identity });
    expectChildren(await pending);
    expect(mocks.identity.mock.invocationCallOrder[0]).toBeLessThan(mocks.profile.mock.invocationCallOrder[0]);
    expect(mocks.identity.mock.invocationCallOrder[0]).toBeLessThan(mocks.overview.mock.invocationCallOrder[0]);
    expect(mocks.profile.mock.invocationCallOrder[0]).toBeLessThan(mocks.childRender.mock.invocationCallOrder[0]);
  });

  it.each(["signed-out", "verification-rejected", "identity-mismatch", "verification-unavailable"])("does not render children for unknown identity: %s", async (reason) => {
    mocks.identity.mockResolvedValue({ ok: false, reason });
    await expect(renderLayout()).rejects.toThrow("MOCK_NEXT_REDIRECT");
    expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith("/auth/signin?next=/app");
    expect(mocks.profile).not.toHaveBeenCalled();
    expect(mocks.overview).not.toHaveBeenCalled();
    expect(mocks.previewBalance).not.toHaveBeenCalled();
    expect(mocks.childRender).not.toHaveBeenCalled();
  });

  it("fails closed before reads and children if identity verification itself throws", async () => {
    mocks.identity.mockRejectedValue(new Error(rawError));
    await expect(renderLayout()).rejects.toThrow(rawError);
    expect(mocks.profile).not.toHaveBeenCalled();
    expect(mocks.overview).not.toHaveBeenCalled();
    expect(mocks.previewBalance).not.toHaveBeenCalled();
    expect(mocks.childRender).not.toHaveBeenCalled();
  });

  it("cannot use the design-preview switch to bypass identity in production", async () => {
    vi.stubEnv("ACCQUI_REWARDS_DESIGN_PREVIEW", "true");
    mocks.identity.mockResolvedValue({ ok: false, reason: "signed-out" });
    mocks.previewBalance.mockResolvedValue({ mode: "sample", available: 2470 });
    await expect(renderLayout()).rejects.toThrow("MOCK_NEXT_REDIRECT");
    expect(mocks.childRender).not.toHaveBeenCalled();
    expect(mocks.previewBalance).not.toHaveBeenCalled();
  });
});
