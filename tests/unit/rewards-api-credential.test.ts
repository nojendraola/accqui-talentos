import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  cookies: vi.fn(),
  config: vi.fn(),
  verifySession: vi.fn(),
}));

vi.mock("next/headers", () => ({ cookies: mocks.cookies }));
vi.mock("@/lib/auth/identity-platform-config", () => ({ identityPlatformSessionConfig: mocks.config }));
vi.mock("@/lib/auth/identity-platform-session", () => ({ verifyIdentityPlatformSession: mocks.verifySession }));

import {
  RewardsApiCredentialError,
  rewardsApiBearerCredential,
} from "@/lib/rewards/api-credential";

describe("Rewards API bearer credential", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.config.mockReturnValue({ sessionCookieName: "__Host-rewards-session" });
    mocks.cookies.mockResolvedValue({
      get: vi.fn().mockReturnValue({ value: "gcp-session-cookie" }),
    });
    mocks.verifySession.mockResolvedValue({ uid: "member-1", verifiedEmail: "member@example.test" });
  });

  it("forwards a revocation-checked GCP session cookie", async () => {
    await expect(rewardsApiBearerCredential()).resolves.toBe("gcp-session-cookie");
    expect(mocks.verifySession).toHaveBeenCalledWith(
      "gcp-session-cookie",
      expect.objectContaining({ sessionCookieName: "__Host-rewards-session" }),
    );
  });

  it("fails closed when Identity Platform rejects the session", async () => {
    const error = new Error("rejected");
    error.name = "IdentityPlatformSessionRejectedError";
    mocks.verifySession.mockRejectedValue(error);

    await expect(rewardsApiBearerCredential()).rejects.toMatchObject({
      reason: "unauthenticated",
    } satisfies Partial<RewardsApiCredentialError>);
  });

  it("fails closed when the Rewards session cookie is absent", async () => {
    mocks.cookies.mockResolvedValue({
      get: vi.fn().mockReturnValue(undefined),
    });

    await expect(rewardsApiBearerCredential()).rejects.toMatchObject({
      reason: "unauthenticated",
    } satisfies Partial<RewardsApiCredentialError>);
  });
});
