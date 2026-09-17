import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("google-auth-library", () => ({
  OAuth2Client: class {
    async verifyIdToken({ idToken }: { idToken: string }) {
      if (idToken === "invalid-oidc") throw new Error("invalid token");
      return {
        getPayload: () => ({
          email:
            idToken === "wrong-principal"
              ? "other@accqui-rewards-production.iam.gserviceaccount.com"
              : "accqui-web-schedule-production@accqui-rewards-production.iam.gserviceaccount.com",
          email_verified: true,
        }),
      };
    }
  },
}));

import { authorizeCronRequest } from "@/lib/internal/cron-auth";

const ORIGINAL_ENV = { ...process.env };

function request(token?: string): Request {
  return new Request("https://accqui.example/api/internal/job", {
    method: "POST",
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

describe("authorizeCronRequest", () => {
  beforeEach(() => {
    process.env.CRON_SECRET = "legacy-secret";
    process.env.GCP_SCHEDULER_AUDIENCE = "https://accqui.example";
    process.env.GCP_SCHEDULER_SERVICE_ACCOUNT =
      "accqui-web-schedule-production@accqui-rewards-production.iam.gserviceaccount.com";
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it("accepts the temporary Netlify rollback secret", async () => {
    await expect(authorizeCronRequest(request("legacy-secret"))).resolves.toBe(true);
  });

  it("accepts a Google-signed token only for the exact scheduler principal", async () => {
    await expect(authorizeCronRequest(request("valid-oidc"))).resolves.toBe(true);
    await expect(authorizeCronRequest(request("wrong-principal"))).resolves.toBe(false);
  });

  it("fails closed for absent and invalid credentials", async () => {
    await expect(authorizeCronRequest(request())).resolves.toBe(false);
    await expect(authorizeCronRequest(request("invalid-oidc"))).resolves.toBe(false);
  });
});
