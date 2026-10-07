import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ identity: vi.fn(), bootstrap: vi.fn() }));
vi.mock("next/font/google", () => ({ Archivo: () => ({ variable: "archivo" }) }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => { throw new Error(`redirect:${path}`); },
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/auth/current-browser-identity", () => ({ currentBrowserIdentity: mocks.identity }));
vi.mock("@/lib/auth/browser-identity-config", () => ({ browserIdentityBootstrap: mocks.bootstrap }));
vi.mock("@/app/auth/actions", () => ({
  signInWithGoogleIdTokenAction: vi.fn(), signInWithPasswordAction: vi.fn(), signInWithGoogleAction: vi.fn(),
  requestPasswordResetAction: vi.fn(), updatePasswordAction: vi.fn(),
}));

import SignInPage from "@/app/auth/signin/page";
import ForgotPage from "@/app/auth/forgot/page";
import ResetPage from "@/app/auth/reset/page";
import { identityPlatformCallbackDecision } from "@/lib/auth/end-user-auth-flow";
import { recoveryHref } from "@/lib/auth/recovery-navigation";

const origin = "https://rewards.example.test";
const next = "/partners/portal/reports/performance?partner=00000000-0000-4000-8000-000000000001&days=30";
function link(html: string, path: string) {
  const value = [...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1].replaceAll("&amp;", "&")).find((href) => href.startsWith(path));
  expect(value).toBeDefined();
  return new URL(value!, origin);
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "rewards");
  vi.stubEnv("NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", "rewards");
  vi.stubEnv("NEXT_PUBLIC_REWARDS_SITE_URL", origin);
  vi.stubEnv("REWARDS_MEMBER_CONSENTS_ENABLED", "false");
  mocks.identity.mockResolvedValue({ ok: false });
  mocks.bootstrap.mockReturnValue({ mode: "identity-platform", identityPlatform: null });
});
afterEach(() => vi.unstubAllEnvs());

describe("recovery navigation through actual auth page and form markup", () => {
  it("keeps selected task through the actual Forgot link and recovery return link", async () => {
    const signin = renderToStaticMarkup(await SignInPage({ searchParams: Promise.resolve({ next }) }));
    const forgot = link(signin, "/auth/forgot");
    expect(forgot.searchParams.get("next")).toBe(next);
    const recovery = renderToStaticMarkup(await ForgotPage({ searchParams: Promise.resolve({ next: forgot.searchParams.get("next")! }) }));
    const back = link(recovery, "/auth/signin");
    expect(back.searchParams.get("next")).toBe(next);
    expect(back.searchParams.get("reauth")).toBe("1");
  });
  it("keeps task on invalid-reset/new-link without exposing the action code", async () => {
    const html = renderToStaticMarkup(await ResetPage({ searchParams: Promise.resolve({ returnTo: next, mode: "resetPassword", oobCode: "PRIVATE_ACTION_CODE" }) }));
    expect(link(html, "/auth/forgot").searchParams.get("next")).toBe(next);
    expect(link(html, "/auth/signin").searchParams.get("next")).toBe(next);
    expect(html).not.toContain("PRIVATE_ACTION_CODE");
  });
  it("restores task from Identity Platform's local continueUrl", async () => {
    const continueUrl = `${origin}${recoveryHref("/auth/reset", next, origin)}`;
    const html = renderToStaticMarkup(await ResetPage({ searchParams: Promise.resolve({ mode: "resetPassword", continueUrl }) }));
    expect(link(html, "/auth/forgot").searchParams.get("next")).toBe(next);
    const callback = identityPlatformCallbackDecision("identity-platform", "resetPassword", "private-code", { next, origin });
    expect(callback.kind).toBe("redirect");
    if (callback.kind === "redirect") {
      const reset = new URL(callback.path, origin);
      expect(reset.pathname).toBe("/auth/reset");
      expect(reset.searchParams.get("returnTo")).toBe(next);
      expect(reset.searchParams.has("next")).toBe(false);
      expect(reset.searchParams.get("oobCode")).toBe("private-code");
    }
  });
  it("retains task on malformed and dual-mode recovery refusal without propagating its code", () => {
    for (const mode of ["identity-platform", "dual"] as const) {
      const callback = identityPlatformCallbackDecision(mode, "resetPassword", "bad code", { next, origin });
      if (callback.kind !== "redirect") throw new Error("Expected refusal");
      const refused = new URL(callback.path, origin);
      expect(refused.pathname).toBe("/auth/forgot");
      expect(refused.searchParams.get("next")).toBe(next);
      expect(refused.searchParams.has("oobCode")).toBe(false);
    }
  });
  it("shows the form on explicit reauth even when current identity is accepted", async () => {
    mocks.identity.mockResolvedValue({ ok: true });
    const html = renderToStaticMarkup(await SignInPage({ searchParams: Promise.resolve({ next: "/app/loyalty", reauth: "1" }) }));
    expect(html).toContain('id="auth-password"');
    expect(link(html, "/auth/forgot").searchParams.get("next")).toBe("/app/loyalty");
    await expect(SignInPage({ searchParams: Promise.resolve({ next: "/app/loyalty" }) })).rejects.toThrow("redirect:/app/loyalty");
  });
  it("renders Careers story and local product home for a Careers deployment", async () => {
    vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "careers");
    const html = renderToStaticMarkup(await ForgotPage({ searchParams: Promise.resolve({ next: "/portal/settings" }) }));
    expect(html).toContain("Back to Accqui Careers");
    expect(html).toContain('href="/careers"');
    expect(html).not.toMatch(/Rent rewards|Points confirmed|EVENT BOOKING|cash withdrawal/);
  });
  it("renders Careers story for an existing main-domain applicant journey", async () => {
    vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "main");
    vi.stubEnv("NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", "main");
    const html = renderToStaticMarkup(await ForgotPage({ searchParams: Promise.resolve({ next: "/portal" }) }));
    expect(html).toContain("Back to Accqui Careers");
    expect(html).not.toContain("Earn points");
  });
  it("keeps the current Rewards design/copy and chooses partner context for business tasks", async () => {
    const renter = renderToStaticMarkup(await ForgotPage({ searchParams: Promise.resolve({ next: "/app/rent" }) }));
    expect(renter).toContain("Points are for eligible rewards and tickets, not cash withdrawal.");
    expect(renter).toContain('href="/rent-rewards"');
    const business = renderToStaticMarkup(await ForgotPage({ searchParams: Promise.resolve({ next }) }));
    expect(business).toContain("Your business workspace");
    expect(business).toContain('href="/partners"');
    expect(business).not.toContain("Points confirmed");
  });
});
