import { describe, expect, it } from "vitest";
import {
  PRODUCTION_DIRECT_ORIGIN,
  authFlowOriginFromEnv,
  siteOriginFromEnv,
} from "@/lib/auth/site-origin";

describe("siteOriginFromEnv", () => {
  it("pins production to the configured canonical origin", () => {
    expect(
      siteOriginFromEnv({
        CONTEXT: "production",
        DEPLOY_PRIME_URL: "https://abc123--accqui.netlify.app",
        NEXT_PUBLIC_SITE_URL: "https://accqui.com/",
        SITE_NAME: "accqui",
      }),
    ).toBe("https://accqui.com");
  });

  it("pins each product deployment to its own subdomain", () => {
    expect(siteOriginFromEnv({
      CONTEXT: "production",
      ACCQUI_PRODUCT_SURFACE: "careers",
      NEXT_PUBLIC_CAREERS_SITE_URL: "https://careers.accqui.com",
    })).toBe("https://careers.accqui.com");
    expect(siteOriginFromEnv({
      CONTEXT: "production",
      ACCQUI_PRODUCT_SURFACE: "rewards",
      NEXT_PUBLIC_REWARDS_SITE_URL: "https://rewards.accqui.com",
    })).toBe("https://rewards.accqui.com");
  });

  it("keeps a deploy preview inside its isolated origin", () => {
    expect(
      siteOriginFromEnv({
        CONTEXT: "deploy-preview",
        DEPLOY_PRIME_URL: "https://deploy-preview-84--accqui.netlify.app",
        NEXT_PUBLIC_SITE_URL: "https://accqui.com",
        SITE_NAME: "accqui",
      }),
    ).toBe("https://deploy-preview-84--accqui.netlify.app");
  });

  it("keeps a branch deploy inside its isolated origin", () => {
    expect(
      siteOriginFromEnv({
        CONTEXT: "branch-deploy",
        DEPLOY_PRIME_URL: "https://rent-v1--accqui.netlify.app/path",
        NEXT_PUBLIC_SITE_URL: "https://accqui.com",
        SITE_NAME: "accqui",
      }),
    ).toBe("https://rent-v1--accqui.netlify.app");
  });

  it("rejects a preview URL belonging to another Netlify site", () => {
    expect(
      siteOriginFromEnv({
        CONTEXT: "deploy-preview",
        DEPLOY_PRIME_URL: "https://deploy-preview-84--evil.netlify.app",
        NEXT_PUBLIC_SITE_URL: "https://accqui.com",
        SITE_NAME: "accqui",
      }),
    ).toBe("https://accqui.com");
  });

  it("fails closed when preview metadata is incomplete or malformed", () => {
    expect(
      siteOriginFromEnv({
        CONTEXT: "deploy-preview",
        DEPLOY_PRIME_URL: "javascript:alert(1)",
        NEXT_PUBLIC_SITE_URL: "not a URL",
        SITE_NAME: "accqui",
      }),
    ).toBe("https://accqui.com");
  });
});

describe("authFlowOriginFromEnv", () => {
  const productionEnv = {
    CONTEXT: "production",
    NEXT_PUBLIC_SITE_URL: "https://accqui.com",
    SITE_NAME: "accqui",
  };

  it("accepts the canonical production origin", () => {
    expect(authFlowOriginFromEnv("https://accqui.com", productionEnv)).toBe(
      "https://accqui.com",
    );
  });

  it("accepts a preview belonging to the Accqui Netlify site", () => {
    expect(
      authFlowOriginFromEnv(
        "https://deploy-preview-84--accqui.netlify.app",
        productionEnv,
      ),
    ).toBe("https://deploy-preview-84--accqui.netlify.app");
  });

  it("reduces a trusted preview candidate to its origin", () => {
    expect(
      authFlowOriginFromEnv(
        "https://agent-abc--accqui.netlify.app/auth/signin?next=/app",
        productionEnv,
      ),
    ).toBe("https://agent-abc--accqui.netlify.app");
  });

  it("refuses lookalike, insecure and user-info origins", () => {
    const hostile = [
      "https://deploy-preview-84--accqui.netlify.app.evil.example",
      "https://deploy-preview-84--evil.netlify.app",
      "http://deploy-preview-84--accqui.netlify.app",
      "https://deploy-preview-84--accqui.netlify.app@evil.example",
      "javascript:alert(1)",
    ];
    for (const candidate of hostile) {
      expect(authFlowOriginFromEnv(candidate, productionEnv)).toBe(
        "https://accqui.com",
      );
    }
  });

  it("keeps a sign-in started on the production Cloud Run address on that address", () => {
    expect(
      authFlowOriginFromEnv(`${PRODUCTION_DIRECT_ORIGIN}/auth/signin?next=/offers-desk`, productionEnv),
    ).toBe(PRODUCTION_DIRECT_ORIGIN);
  });

  it("trusts only that exact Cloud Run address, and only for the accqui.com deployment", () => {
    const lookalikes = [
      "https://desk-v3---accqui-web-production-piczaj4d5q-nw.a.run.app",
      "https://evil-piczaj4d5q-nw.a.run.app",
      "http://accqui-web-production-piczaj4d5q-nw.a.run.app",
      "https://accqui-web-production-piczaj4d5q-nw.a.run.app.evil.example",
    ];
    for (const candidate of lookalikes) {
      expect(authFlowOriginFromEnv(candidate, productionEnv)).toBe("https://accqui.com");
    }
    const careersEnv = { ...productionEnv, NEXT_PUBLIC_SITE_URL: "https://careers.example.com" };
    expect(authFlowOriginFromEnv(PRODUCTION_DIRECT_ORIGIN, careersEnv)).toBe("https://careers.example.com");
  });
});
