import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// All network, email and account interfaces are mocked. These are request and
// redirect contracts, never evidence of a hosted reset or email delivery.
const mocks = vi.hoisted(() => ({ fetch: vi.fn(), mail: vi.fn(), user: vi.fn(), update: vi.fn(), exchange: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: async () => ({ auth: { getUser: mocks.user, updateUser: mocks.update, exchangeCodeForSession: mocks.exchange } }) }));
vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: vi.fn() }));
vi.mock("@/lib/supabase/product-config", () => ({ productSupabasePublicConfig: () => ({ url: "https://supabase.example.test" }) }));
vi.mock("@/lib/supabase/product-admin-config", () => ({ productSupabaseServiceRoleKey: () => "synthetic-local-key" }));
vi.mock("@/lib/account/profile", () => ({ normalizeProfileName: vi.fn(), updateOwnProfileName: vi.fn() }));
vi.mock("@/lib/email/resend", () => ({ sendPasswordResetLink: mocks.mail, sendMagicLink: vi.fn(), sendTemplateWithResult: vi.fn() }));
vi.mock("@/lib/auth/identity-platform-registration", () => ({ registerIdentityPlatformAccount: vi.fn() }));

import { requestPasswordResetAction, updatePasswordAction } from "@/app/auth/actions";
import { requestIdentityPlatformPasswordReset } from "@/lib/auth/identity-platform-browser";
import { GET as callback } from "@/app/auth/callback/route";
import { recoveryHref } from "@/lib/auth/recovery-navigation";

const origin = "https://careers.example.test";
const next = "/admin/applications?status=shortlisted&page=2";
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "careers");
  vi.stubEnv("NEXT_PUBLIC_CAREERS_SITE_URL", origin);
  vi.stubEnv("ACCQUI_BROWSER_IDENTITY_MODE", "supabase");
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.fetch.mockResolvedValue(new Response(JSON.stringify({ action_link: "https://supabase.example.test/synthetic-recovery-link" }), { status: 200 }));
  mocks.mail.mockResolvedValue(undefined);
  mocks.user.mockResolvedValue({ data: { user: { id: "synthetic-user" } } });
  mocks.update.mockResolvedValue({ error: null });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("recovery request/apply/callback continuations", () => {
  it("mints a Supabase recovery target that keeps the reset page mounted before returning", async () => {
    expect((await requestPasswordResetAction("member@example.test", next)).ok).toBe(true);
    const body = JSON.parse(mocks.fetch.mock.calls[0][1].body);
    const reset = new URL(body.redirect_to);
    expect(reset.origin).toBe(origin);
    expect(reset.pathname).toBe("/auth/reset");
    expect(reset.searchParams.get("returnTo")).toBe(next);
    // The existing hash-session handler follows `next` immediately; absence
    // here is what prevents a successful recovery from skipping the form.
    expect(reset.searchParams.has("next")).toBe(false);
    expect(mocks.mail).toHaveBeenCalledTimes(1);
  });
  it("returns to the selected task only after verified Supabase password update", async () => {
    const result = await updatePasswordAction("synthetic-password", next);
    expect(result.redirectTo).toBe(next);
    expect(mocks.user).toHaveBeenCalledTimes(1);
    expect(mocks.update).toHaveBeenCalledWith({ password: "synthetic-password" });
    mocks.user.mockResolvedValue({ data: { user: null } });
    mocks.update.mockClear();
    expect((await updatePasswordAction("synthetic-password", next)).ok).toBe(false);
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it("does not accept a foreign destination or carry action capabilities on completion", async () => {
    const result = await updatePasswordAction("synthetic-password", "https://evil.test/admin");
    expect(new URL(result.redirectTo!, origin).origin).toBe(origin);
    const sanitized = await updatePasswordAction("synthetic-password", "/admin/applications?token=PRIVATE&status=shortlisted");
    expect(sanitized.redirectTo).toBe("/admin/applications?status=shortlisted");
  });
  it("keeps dual reset unavailable before any provider or mail call", async () => {
    vi.stubEnv("ACCQUI_BROWSER_IDENTITY_MODE", "dual");
    expect((await requestPasswordResetAction("member@example.test", next)).ok).toBe(false);
    expect((await updatePasswordAction("synthetic-password", next)).ok).toBe(false);
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.mail).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it("preserves continuation in the tenant-bound Identity Platform request without adding authority", async () => {
    const config = { apiKey: "synthetic-public-key", tenantId: "synthetic-tenant", authDomain: "example.test", googleClientId: "synthetic-client" };
    mocks.fetch.mockResolvedValue(new Response("{}", { status: 200 }));
    await requestIdentityPlatformPasswordReset(config, "member@example.test", { fetch: mocks.fetch, origin }, next);
    const body = JSON.parse(mocks.fetch.mock.calls[0][1].body);
    expect(body.tenantId).toBe(config.tenantId);
    expect(body.continueUrl).toBe(`${origin}${recoveryHref("/auth/reset", next, origin)}`);
    expect(body).not.toHaveProperty("idToken");
    expect(body).not.toHaveProperty("targetProjectId");
  });
  it("carries action continuation through the actual callback without invoking Supabase in final mode", async () => {
    vi.stubEnv("ACCQUI_BROWSER_IDENTITY_MODE", "identity-platform");
    const continueUrl = `${origin}${recoveryHref("/auth/reset", next, origin)}`;
    const response = await callback(new Request(`${origin}/auth/callback?mode=resetPassword&oobCode=synthetic-code&continueUrl=${encodeURIComponent(continueUrl)}`));
    const target = new URL(response.headers.get("location")!);
    expect(target.origin).toBe(origin);
    expect(target.pathname).toBe("/auth/reset");
    expect(target.searchParams.get("returnTo")).toBe(next);
    expect(mocks.exchange).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});
