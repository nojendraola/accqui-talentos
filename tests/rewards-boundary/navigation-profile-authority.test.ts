import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ server: vi.fn(), user: vi.fn(), save: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: mocks.server }));
vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: vi.fn() }));
vi.mock("@/lib/account/profile", () => ({ normalizeProfileName: (name: string) => name.length >= 2 ? name : null, updateOwnProfileName: mocks.save }));
vi.mock("@/lib/email/resend", () => ({ sendPasswordResetLink: vi.fn(), sendMagicLink: vi.fn(), sendTemplateWithResult: vi.fn() }));
vi.mock("@/lib/auth/identity-platform-registration", () => ({ registerIdentityPlatformAccount: vi.fn() }));

import { updateOwnProfileNameAction } from "@/app/auth/actions";

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("ACCQUI_BROWSER_IDENTITY_MODE", "supabase");
  vi.stubEnv("ACCQUI_PORTAL_READ_MODE", "supabase");
  mocks.server.mockResolvedValue({ auth: { getUser: mocks.user } });
  mocks.user.mockResolvedValue({ data: { user: { id: "verified-synthetic-careers-user" } } });
  mocks.save.mockResolvedValue({ ok: true });
});
afterEach(() => vi.unstubAllEnvs());

describe("direct profile action follows the selected identity and repository", () => {
  it.each(["identity-platform", "dual"])("never accesses a leftover Supabase session in %s mode", async mode => {
    vi.stubEnv("ACCQUI_BROWSER_IDENTITY_MODE", mode);
    expect((await updateOwnProfileNameAction("Synthetic Member")).ok).toBe(false);
    expect(mocks.server).not.toHaveBeenCalled(); expect(mocks.save).not.toHaveBeenCalled();
  });
  it.each(["gcp", "invalid"])("refuses an unsupported %s repository before provider calls", async mode => {
    vi.stubEnv("ACCQUI_PORTAL_READ_MODE", mode);
    expect((await updateOwnProfileNameAction("Synthetic Member")).ok).toBe(false);
    expect(mocks.server).not.toHaveBeenCalled(); expect(mocks.save).not.toHaveBeenCalled();
  });
  it.each(["supabase", "shadow", ""])("retains verified source-authoritative writes in %s mode", async mode => {
    vi.stubEnv("ACCQUI_PORTAL_READ_MODE", mode);
    expect((await updateOwnProfileNameAction("Synthetic Member")).ok).toBe(true);
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith("verified-synthetic-careers-user", "Synthetic Member");
  });
  it("never writes for a signed-out caller", async () => {
    mocks.user.mockResolvedValue({ data: { user: null } });
    expect((await updateOwnProfileNameAction("Synthetic Member")).ok).toBe(false);
    expect(mocks.save).not.toHaveBeenCalled();
  });
});
