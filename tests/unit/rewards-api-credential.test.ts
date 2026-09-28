import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  mode: vi.fn(),
  current: vi.fn(),
  cookies: vi.fn(),
  config: vi.fn(),
  verifySession: vi.fn(),
  user: vi.fn(),
  session: vi.fn(),
}));

vi.mock("next/headers", () => ({ cookies: mocks.cookies }));
vi.mock("@/lib/auth/browser-identity-mode", () => ({ browserIdentityMode: mocks.mode }));
vi.mock("@/lib/auth/current-browser-identity", () => ({ currentBrowserIdentity: mocks.current }));
vi.mock("@/lib/auth/identity-platform-config", () => ({ identityPlatformSessionConfig: mocks.config }));
vi.mock("@/lib/auth/identity-platform-session", () => ({ verifyIdentityPlatformSession: mocks.verifySession }));
vi.mock("@/lib/supabase/server", () => ({
  supabaseServer: async () => ({ auth: { getUser: mocks.user, getSession: mocks.session } }),
}));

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

  it("forwards a reverified GCP session cookie only from the exact Rewards identity", async () => {
    mocks.mode.mockReturnValue("identity-platform");
    mocks.current.mockResolvedValue({
      ok: true,
      identity: { userId: "member-1", mode: "identity-platform", assurance: "identity-platform" },
    });

    await expect(rewardsApiBearerCredential()).resolves.toBe("gcp-session-cookie");
    expect(mocks.verifySession).toHaveBeenCalledWith(
      "gcp-session-cookie",
      expect.objectContaining({ sessionCookieName: "__Host-rewards-session" }),
    );
    expect(mocks.user).not.toHaveBeenCalled();
  });

  it("fails closed when the cookie UID differs from the selected browser identity", async () => {
    mocks.mode.mockReturnValue("identity-platform");
    mocks.current.mockResolvedValue({
      ok: true,
      identity: { userId: "member-1", mode: "identity-platform", assurance: "identity-platform" },
    });
    mocks.verifySession.mockResolvedValue({ uid: "member-2" });

    await expect(rewardsApiBearerCredential()).rejects.toMatchObject({
      reason: "unauthenticated",
    } satisfies Partial<RewardsApiCredentialError>);
  });

  it("uses the GCP cookie after exact-UID dual verification", async () => {
    mocks.mode.mockReturnValue("dual");
    mocks.current.mockResolvedValue({
      ok: true,
      identity: { userId: "member-1", mode: "dual", assurance: "dual" },
    });

    await expect(rewardsApiBearerCredential()).resolves.toBe("gcp-session-cookie");
    expect(mocks.session).not.toHaveBeenCalled();
  });

  it("uses Supabase only inside the bounded dual legacy grace path", async () => {
    mocks.mode.mockReturnValue("dual");
    mocks.current.mockResolvedValue({
      ok: true,
      identity: { userId: "legacy-user", mode: "dual", assurance: "dual-legacy-grace" },
    });
    mocks.user.mockResolvedValue({ data: { user: { id: "legacy-user", is_anonymous: false } }, error: null });
    mocks.session.mockResolvedValue({
      data: { session: { access_token: "legacy-token", user: { id: "legacy-user" } } },
      error: null,
    });

    await expect(rewardsApiBearerCredential()).resolves.toBe("legacy-token");
    expect(mocks.verifySession).not.toHaveBeenCalled();
  });
});
