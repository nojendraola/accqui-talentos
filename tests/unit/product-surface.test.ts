import { describe, expect, it } from "vitest";

import {
  assertProductSurfaceConfiguration,
  productCanonicalOrigin,
  productCookieName,
  productRouteDecision,
  productSignedInHome,
  productSurfaceFromEnv,
} from "@/lib/product-surface";

describe("product deployment isolation", () => {
  it("defaults to the existing combined main surface", () => {
    expect(productSurfaceFromEnv({})).toBe("main");
    expect(productSignedInHome("main")).toBe("/portal");
  });

  it("requires server and browser surface selectors to agree", () => {
    expect(assertProductSurfaceConfiguration({
      ACCQUI_PRODUCT_SURFACE: "careers",
      NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "careers",
    })).toBe("careers");
    expect(() => assertProductSurfaceConfiguration({
      ACCQUI_PRODUCT_SURFACE: "careers",
      NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards",
    })).toThrow(/does not match/);
  });

  it("pins each product to its own canonical origin and signed-in home", () => {
    expect(productCanonicalOrigin({ ACCQUI_PRODUCT_SURFACE: "careers" })).toBe("https://careers.accqui.com");
    expect(productCanonicalOrigin({ ACCQUI_PRODUCT_SURFACE: "rewards" })).toBe("https://rewards.accqui.com");
    expect(productSignedInHome("careers")).toBe("/portal");
    expect(productSignedInHome("rewards")).toBe("/app");
  });

  it("uses host-only, product-specific production cookies", () => {
    expect(productCookieName("careers", "supabase", true)).toBe("__Host-accqui_careers_supabase");
    expect(productCookieName("rewards", "supabase", true)).toBe("__Host-accqui_rewards_supabase");
    expect(productCookieName("careers", "identity-session", true))
      .not.toBe(productCookieName("rewards", "identity-session", true));
  });

  it("does not expose Rewards pages or APIs from Careers", () => {
    expect(productRouteDecision("careers", "/api/health")).toEqual({ action: "allow" });
    expect(productRouteDecision("careers", "/portal")).toEqual({ action: "allow" });
    expect(productRouteDecision("careers", "/admin/applications")).toEqual({ action: "allow" });
    expect(productRouteDecision("careers", "/app")).toEqual({ action: "redirect", location: "/careers" });
    expect(productRouteDecision("careers", "/admin/rewards")).toEqual({ action: "not-found" });
    expect(productRouteDecision("careers", "/api/rewards/overview")).toEqual({ action: "not-found" });
  });

  it("does not expose Careers pages or APIs from Rent Rewards", () => {
    expect(productRouteDecision("rewards", "/manifest.webmanifest")).toEqual({ action: "allow" });
    expect(productRouteDecision("rewards", "/app")).toEqual({ action: "allow" });
    expect(productRouteDecision("rewards", "/partners/portal")).toEqual({ action: "allow" });
    expect(productRouteDecision("rewards", "/admin/rewards/partners")).toEqual({ action: "allow" });
    expect(productRouteDecision("rewards", "/portal")).toEqual({ action: "redirect", location: "/app" });
    expect(productRouteDecision("rewards", "/rent-rewards")).toEqual({ action: "allow" });
    expect(productRouteDecision("rewards", "/")).toEqual({ action: "redirect", location: "/rent-rewards" });
    expect(productRouteDecision("careers", "/rent-rewards")).toEqual({ action: "redirect", location: "/careers" });
    expect(productRouteDecision("rewards", "/admin/applications")).toEqual({ action: "redirect", location: "/app" });
    expect(productRouteDecision("rewards", "/api/candidate/feedback")).toEqual({ action: "not-found" });
  });
});
