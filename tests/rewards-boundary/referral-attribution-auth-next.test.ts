import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ identity: vi.fn(), redirect: vi.fn(), signIn: vi.fn(), signUp: vi.fn() }));
vi.mock("@/lib/auth/current-browser-identity", () => ({ currentBrowserIdentity: mocks.identity }));
vi.mock("@/lib/auth/browser-identity-config", () => ({ browserIdentityBootstrap: () => ({ mode: "identity-platform", identityPlatform: null }) }));
vi.mock("@/lib/auth/default-destination", () => ({ DEFAULT_NEXT: "/app" }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/components/auth/AuthShell", () => ({
  AuthShell: ({ subtitle, children }: { subtitle: ReactNode; children: ReactNode }) => createElement("section", null, subtitle, children),
}));
vi.mock("@/components/auth/SignInForm", () => ({
  SignInForm: (props: { nextPath: string }) => { mocks.signIn(props); return createElement("div", null, "Sign in form"); },
}));
vi.mock("@/components/auth/SignUpForm", () => ({
  SignUpForm: (props: { nextPath: string; registrationEnabled: boolean }) => { mocks.signUp(props); return createElement("div", null, "Sign up form"); },
}));

import SignInPage from "@/app/auth/signin/page";
import SignUpPage from "@/app/auth/signup/page";
import { productRouteDecision } from "@/lib/product-surface";
import { safeNext } from "@/lib/auth/safe-next";
import { referralAttributionPath, referralAttributionShareHref, referralAttributionSignInHref } from "@/lib/rewards/referral-attribution-contract";

const origin = "https://rewards.example.test";
const code = "ref_aB0-__" + "x".repeat(37);
const destination = referralAttributionPath(code);
function linkFrom(html: string, pathname: string): URL {
  const href = html.match(new RegExp(`href="(${pathname}[^\"]*)"`))?.[1];
  expect(href).toBeDefined();
  return new URL(href!.replaceAll("&amp;", "&"), origin);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "rewards");
  vi.stubEnv("NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE", "rewards");
  vi.stubEnv("NEXT_PUBLIC_REWARDS_SITE_URL", origin);
  vi.stubEnv("ACCQUI_BROWSER_IDENTITY_MODE", "identity-platform");
  vi.stubEnv("REWARDS_REFERRAL_ATTRIBUTION_ENABLED", "true");
  mocks.identity.mockResolvedValue({ ok: false, reason: "unauthenticated" });
  mocks.redirect.mockImplementation((next) => { throw new Error(`redirect:${next}`); });
});
afterEach(() => vi.unstubAllEnvs());

describe("referral share next through existing auth pages (mocked identity/forms)", () => {
  it("uses auth entry outside the /app layout and an allowed Rewards proxy route", () => {
    const share = new URL(referralAttributionShareHref(code), origin);
    expect(share.pathname).toBe("/auth/signin");
    expect(share.searchParams.has("reauth")).toBe(false);
    expect(productRouteDecision("rewards", share.pathname, { search: share.search })).toEqual({ action: "allow" });
    expect(share.searchParams.get("next")).toBe(destination);
  });

  it("preserves the exact code in sign-in form, signup link, signup form and return link", async () => {
    const share = new URL(referralAttributionShareHref(code), origin);
    const next = share.searchParams.get("next")!;
    const signInHtml = renderToStaticMarkup(await SignInPage({ searchParams: Promise.resolve({ next }) }));
    expect(mocks.signIn).toHaveBeenCalledWith(expect.objectContaining({ nextPath: destination }));
    const signup = linkFrom(signInHtml, "/auth/signup");
    expect(signup.searchParams.get("next")).toBe(destination);
    expect(productRouteDecision("rewards", signup.pathname, { search: signup.search })).toEqual({ action: "allow" });
    const signUpHtml = renderToStaticMarkup(await SignUpPage({ searchParams: Promise.resolve({ next: signup.searchParams.get("next")! }) }));
    expect(mocks.signUp).toHaveBeenCalledWith(expect.objectContaining({ nextPath: destination, registrationEnabled: true }));
    expect(linkFrom(signUpHtml, "/auth/signin").searchParams.get("next")).toBe(destination);
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("lets an already signed-in share recipient redirect immediately without reauthentication", async () => {
    mocks.identity.mockResolvedValue({ ok: true });
    const share = new URL(referralAttributionShareHref(code), origin);
    await expect(SignInPage({ searchParams: Promise.resolve({ next: share.searchParams.get("next")! }) })).rejects.toThrow(`redirect:${destination}`);
    expect(mocks.redirect).toHaveBeenCalledWith(destination);
  });

  it("keeps the referral destination if an already signed-in recipient visits signup", async () => {
    mocks.identity.mockResolvedValue({ ok: true });
    await expect(SignUpPage({ searchParams: Promise.resolve({ next: destination }) })).rejects.toThrow(`redirect:${destination}`);
    expect(mocks.redirect).toHaveBeenCalledWith(destination);
  });

  it("keeps claim-error reauthentication separate and retains its exact next", async () => {
    mocks.identity.mockResolvedValue({ ok: true });
    const reauth = new URL(referralAttributionSignInHref(code), origin);
    renderToStaticMarkup(await SignInPage({ searchParams: Promise.resolve({ next: reauth.searchParams.get("next")!, reauth: reauth.searchParams.get("reauth")! }) }));
    expect(mocks.redirect).not.toHaveBeenCalled();
    expect(mocks.signIn).toHaveBeenCalledWith(expect.objectContaining({ nextPath: destination }));
    expect(safeNext(reauth.searchParams.get("next"), origin, "/app")).toBe(destination);
  });
});
