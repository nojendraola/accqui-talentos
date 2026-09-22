import { describe, expect, it } from "vitest";

import { browserIdentityBootstrap } from "@/lib/auth/browser-identity-config";

function env(overrides: Partial<NodeJS.ProcessEnv> = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: "test",
    ACCQUI_BROWSER_IDENTITY_MODE: "dual",
    ACCQUI_IDENTITY_PLATFORM_SERVER_SESSIONS_ENABLED: "true",
    ACCQUI_IDENTITY_PLATFORM_TENANT_ID: "tenant-1",
    NEXT_PUBLIC_ACCQUI_IDENTITY_PLATFORM_API_KEY: "public-api-key",
    NEXT_PUBLIC_ACCQUI_GOOGLE_CLIENT_ID: "public-client-id",
    ...overrides,
  };
}

describe("browser identity bootstrap", () => {
  it("exposes nothing in the default Supabase mode", () => {
    expect(
      browserIdentityBootstrap(
        env({
          ACCQUI_BROWSER_IDENTITY_MODE: undefined,
          SUPABASE_SERVICE_ROLE_KEY: "must-not-leak",
          GOOGLE_APPLICATION_CREDENTIALS: "must-not-leak",
        }),
      ),
    ).toEqual({ mode: "supabase", identityPlatform: null });
  });

  it("returns only browser-public Identity Platform fields", () => {
    const result = browserIdentityBootstrap(
      env({
        SUPABASE_SERVICE_ROLE_KEY: "must-not-leak",
        GOOGLE_OAUTH_CLIENT_SECRET: "must-not-leak",
      }),
    );
    expect(result).toEqual({
      mode: "dual",
      identityPlatform: {
        apiKey: "public-api-key",
        tenantId: "tenant-1",
        googleClientId: "public-client-id",
      },
    });
    expect(JSON.stringify(result)).not.toContain("must-not-leak");
  });

  it("fails closed when the server endpoint or required public config is absent", () => {
    expect(
      browserIdentityBootstrap(
        env({ ACCQUI_IDENTITY_PLATFORM_SERVER_SESSIONS_ENABLED: "false" }),
      ),
    ).toEqual({ mode: "dual", identityPlatform: null });
    expect(
      browserIdentityBootstrap(
        env({ NEXT_PUBLIC_ACCQUI_IDENTITY_PLATFORM_API_KEY: "" }),
      ),
    ).toEqual({ mode: "dual", identityPlatform: null });
  });

  it("allows password sign-in when Google is intentionally not configured", () => {
    expect(
      browserIdentityBootstrap(env({ NEXT_PUBLIC_ACCQUI_GOOGLE_CLIENT_ID: "" })),
    ).toMatchObject({
      identityPlatform: { googleClientId: null },
    });
  });
});
