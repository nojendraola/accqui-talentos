import { describe, expect, it } from "vitest";

import { productSupabasePublicConfig } from "@/lib/supabase/product-config";
import { productSupabaseServiceRoleKey } from "@/lib/supabase/product-admin-config";

describe("product-specific Supabase configuration", () => {
  it("selects only Careers credentials", () => {
    const env = {
      NODE_ENV: "production",
      ACCQUI_PRODUCT_SURFACE: "careers",
      NEXT_PUBLIC_CAREERS_SUPABASE_URL: "https://careers-ref.supabase.co",
      NEXT_PUBLIC_CAREERS_SUPABASE_PUBLISHABLE_KEY: "careers-public",
      CAREERS_SUPABASE_SERVICE_ROLE_KEY: "careers-secret",
      NEXT_PUBLIC_REWARDS_SUPABASE_URL: "https://rewards-ref.supabase.co",
      NEXT_PUBLIC_REWARDS_SUPABASE_PUBLISHABLE_KEY: "rewards-public",
      REWARDS_SUPABASE_SERVICE_ROLE_KEY: "rewards-secret",
    } as NodeJS.ProcessEnv;
    expect(productSupabasePublicConfig(env)).toEqual({
      url: "https://careers-ref.supabase.co",
      publishableKey: "careers-public",
      cookieName: "__Host-accqui_careers_supabase",
    });
    expect(productSupabaseServiceRoleKey(env)).toBe("careers-secret");
  });

  it("selects only Rewards credentials", () => {
    const env = {
      NODE_ENV: "production",
      ACCQUI_PRODUCT_SURFACE: "rewards",
      NEXT_PUBLIC_REWARDS_SUPABASE_URL: "https://rewards-ref.supabase.co",
      NEXT_PUBLIC_REWARDS_SUPABASE_PUBLISHABLE_KEY: "rewards-public",
      REWARDS_SUPABASE_SERVICE_ROLE_KEY: "rewards-secret",
    } as NodeJS.ProcessEnv;
    expect(productSupabasePublicConfig(env).url).toBe("https://rewards-ref.supabase.co");
    expect(productSupabaseServiceRoleKey(env)).toBe("rewards-secret");
  });

  it("uses Firebase Hosting's forwarded cookie only when explicitly selected", () => {
    const env = {
      NODE_ENV: "production",
      ACCQUI_PRODUCT_SURFACE: "rewards",
      NEXT_PUBLIC_REWARDS_SUPABASE_URL: "https://rewards-ref.supabase.co",
      NEXT_PUBLIC_REWARDS_SUPABASE_PUBLISHABLE_KEY: "rewards-public",
      NEXT_PUBLIC_REWARDS_SUPABASE_COOKIE_NAME: "__session",
    } as NodeJS.ProcessEnv;
    expect(productSupabasePublicConfig(env).cookieName).toBe("__session");
  });

  it("rejects arbitrary cookie-name overrides", () => {
    const env = {
      NODE_ENV: "production",
      ACCQUI_PRODUCT_SURFACE: "rewards",
      NEXT_PUBLIC_REWARDS_SUPABASE_URL: "https://rewards-ref.supabase.co",
      NEXT_PUBLIC_REWARDS_SUPABASE_PUBLISHABLE_KEY: "rewards-public",
      NEXT_PUBLIC_REWARDS_SUPABASE_COOKIE_NAME: "shared-auth",
    } as NodeJS.ProcessEnv;
    expect(() => productSupabasePublicConfig(env)).toThrow(/must be __session/);
  });

  it("fails closed rather than borrowing the combined deployment credentials", () => {
    const env = {
      NODE_ENV: "production",
      ACCQUI_PRODUCT_SURFACE: "rewards",
      NEXT_PUBLIC_SUPABASE_URL: "https://combined.supabase.co",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "combined-public",
      SUPABASE_SERVICE_ROLE_KEY: "combined-secret",
    } as NodeJS.ProcessEnv;
    expect(() => productSupabasePublicConfig(env)).toThrow(/NEXT_PUBLIC_REWARDS_SUPABASE_URL/);
    expect(() => productSupabaseServiceRoleKey(env)).toThrow(/REWARDS_SUPABASE_SERVICE_ROLE_KEY/);
  });
});
