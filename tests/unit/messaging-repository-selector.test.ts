import { describe, expect, it } from "vitest";
import { MessagingRepositoryError } from "@/lib/messaging/contract";
import { resolveMessagingStore } from "@/lib/messaging/selector";

describe("messaging repository selection", () => {
  const base = {
    ACCQUI_MESSAGING_STORE: "cloud-sql",
    ACCQUI_MESSAGING_CLOUDSQL_ENABLED: "true",
    ACCQUI_MESSAGING_CLOUDSQL_WRITES_ENABLED: "true",
    GOOGLE_CLOUD_PROJECT: "accqui-rewards-production",
    ACCQUI_PLATFORM_SQL_DATABASE: "accqui_platform",
  };

  it("defaults to Supabase so deployment alone cannot change authority", () => {
    expect(resolveMessagingStore({})).toBe("supabase");
  });

  it("accepts only the exact staging instance and runtime identity", () => {
    expect(resolveMessagingStore({
      ...base,
      ACCQUI_DEPLOYMENT_ENVIRONMENT: "staging",
      ACCQUI_PLATFORM_SQL_INSTANCE:
        "accqui-rewards-production:europe-west2:accqui-platform-staging",
      ACCQUI_PLATFORM_SQL_USER:
        "accqui-platform-runtime-stg@accqui-rewards-production.iam.gserviceaccount.com",
    })).toBe("cloud-sql");
  });

  it("requires an explicit production authority approval", () => {
    const production = {
      ...base,
      ACCQUI_DEPLOYMENT_ENVIRONMENT: "production",
      ACCQUI_PLATFORM_SQL_INSTANCE:
        "accqui-rewards-production:europe-west2:accqui-platform-production",
      ACCQUI_PLATFORM_SQL_USER:
        "accqui-platform-runtime-prod@accqui-rewards-production.iam",
    };
    expect(() => resolveMessagingStore(production)).toThrowError(
      expect.objectContaining({
        code: "MESSAGING_CONFIGURATION_INVALID",
      } satisfies Partial<MessagingRepositoryError>),
    );
    expect(resolveMessagingStore({
      ...production,
      ACCQUI_MESSAGING_PRODUCTION_AUTHORITY_APPROVED: "true",
    })).toBe("cloud-sql");
  });

  it("fails closed for partial, wrong-project or wrong-identity settings", () => {
    for (const environment of [
      { ...base },
      { ...base, ACCQUI_DEPLOYMENT_ENVIRONMENT: "staging" },
      {
        ...base,
        GOOGLE_CLOUD_PROJECT: "wrong-project",
        ACCQUI_DEPLOYMENT_ENVIRONMENT: "staging",
        ACCQUI_PLATFORM_SQL_INSTANCE:
          "accqui-rewards-production:europe-west2:accqui-platform-staging",
        ACCQUI_PLATFORM_SQL_USER:
          "accqui-platform-runtime-stg@accqui-rewards-production.iam",
      },
      {
        ...base,
        ACCQUI_DEPLOYMENT_ENVIRONMENT: "staging",
        ACCQUI_PLATFORM_SQL_INSTANCE:
          "accqui-rewards-production:europe-west2:accqui-platform-staging",
        ACCQUI_PLATFORM_SQL_USER:
          "accqui-platform-runtime-prod@accqui-rewards-production.iam",
      },
    ]) {
      expect(() => resolveMessagingStore(environment)).toThrowError();
    }
  });
});
