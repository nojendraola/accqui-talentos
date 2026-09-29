import { describe, expect, it } from "vitest";

import {
  BrowserIdentityModeConfigurationError,
  browserIdentityIdsMatch,
  browserIdentityMode,
  browserIdentityUsesIdentityPlatform,
  browserIdentityUsesSupabase,
} from "@/lib/auth/browser-identity-mode";

describe("browser identity mode", () => {
  it("is Supabase by default and for unrecognised values", () => {
    expect(browserIdentityMode({ NODE_ENV: "test" })).toBe("supabase");
    expect(browserIdentityMode({ NODE_ENV: "test", ACCQUI_BROWSER_IDENTITY_MODE: "firebase" })).toBe(
      "supabase",
    );
  });

  it("fails closed when the isolated Rewards surface omits or misspells its mode", () => {
    expect(() => browserIdentityMode({
      NODE_ENV: "production",
      ACCQUI_PRODUCT_SURFACE: "rewards",
    })).toThrow(BrowserIdentityModeConfigurationError);
    expect(() => browserIdentityMode({
      NODE_ENV: "production",
      NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards",
      ACCQUI_BROWSER_IDENTITY_MODE: "firebase",
    })).toThrow(BrowserIdentityModeConfigurationError);
  });

  it("does not change the Careers or combined-site compatibility default", () => {
    expect(browserIdentityMode({
      NODE_ENV: "production",
      ACCQUI_PRODUCT_SURFACE: "careers",
    })).toBe("supabase");
    expect(browserIdentityMode({
      NODE_ENV: "production",
      ACCQUI_PRODUCT_SURFACE: "main",
      ACCQUI_BROWSER_IDENTITY_MODE: "firebase",
    })).toBe("supabase");
  });

  it("accepts only explicit dual and Identity Platform modes", () => {
    expect(browserIdentityMode({ NODE_ENV: "test", ACCQUI_BROWSER_IDENTITY_MODE: " dual " })).toBe("dual");
    expect(
      browserIdentityMode({ NODE_ENV: "test", ACCQUI_BROWSER_IDENTITY_MODE: "identity-platform" }),
    ).toBe("identity-platform");
  });

  it("selects providers without weakening dual mode", () => {
    expect(browserIdentityUsesSupabase("supabase")).toBe(true);
    expect(browserIdentityUsesIdentityPlatform("supabase")).toBe(false);
    expect(browserIdentityUsesSupabase("dual")).toBe(true);
    expect(browserIdentityUsesIdentityPlatform("dual")).toBe(true);
    expect(browserIdentityUsesSupabase("identity-platform")).toBe(false);
    expect(browserIdentityUsesIdentityPlatform("identity-platform")).toBe(true);
  });

  it("requires the imported UID to equal the Supabase UUID in dual mode", () => {
    expect(browserIdentityIdsMatch("dual", "user-1", "user-1")).toBe(true);
    expect(browserIdentityIdsMatch("dual", "user-1", "user-2")).toBe(false);
    expect(browserIdentityIdsMatch("dual", "user-1", null)).toBe(false);
    expect(browserIdentityIdsMatch("dual", "", "")).toBe(false);
    expect(browserIdentityIdsMatch("supabase", "user-1", null)).toBe(true);
  });
});
