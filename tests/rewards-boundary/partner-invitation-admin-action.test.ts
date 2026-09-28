import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(), credential: vi.fn(), getUser: vi.fn(),
  business: vi.fn(), provision: vi.fn(), revoke: vi.fn(), revalidate: vi.fn(),
}));
vi.mock("@/lib/rewards/partner-access", () => ({ requireRewardsSuperAdmin: mocks.requireAdmin }));
vi.mock("@/lib/rewards/api-credential", () => ({ rewardsApiBearerCredential: mocks.credential }));
vi.mock("@/lib/auth/identity-platform-config", () => ({ identityPlatformSessionConfig: () => ({ tenantId: "rewards" }) }));
vi.mock("@/lib/auth/identity-platform-admin", () => ({ identityPlatformTenantAuth: () => ({ getUser: mocks.getUser }) }));
vi.mock("@/lib/rewards/partner-invitation-admin-api", () => ({
  provisionRewardsPartnerBusiness: mocks.business,
  provisionRewardsPartnerAccess: mocks.provision,
  revokeRewardsPartnerAccess: mocks.revoke,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));

import { provisionPartnerBusiness, provisionPartnerInvitation, revokePartnerInvitation } from "@/app/admin/rewards/partners/actions";

const userId = "firebase-uid_123";
const partnerId = "00000000-0000-4000-8000-000000000012";
const initial = { ok: false, code: "idle", message: "" };

function accessForm() {
  const form = new FormData();
  form.set("userId", userId); form.set("partnerId", partnerId);
  form.set("email", "person@example.test"); form.set("displayName", "Person");
  return form;
}
function revokeForm() {
  const form = new FormData();
  form.set("userId", userId); form.set("partnerId", partnerId); form.set("reason", "No longer required");
  return form;
}
function businessForm() {
  const form = new FormData();
  form.set("legalName", "Example Limited"); form.set("businessDisplayName", "Example");
  form.set("category", "Food & Drink"); form.set("description", "A private launch business ready for direct access.");
  form.set("tags", "local, student-friendly"); form.set("brandTint", "#102A43");
  form.set("locationName", "Main branch"); form.set("address", "1 Test Road, London");
  form.set("postcode", "E1 1AA"); form.set("latitude", "51.52"); form.set("longitude", "-0.07");
  return form;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED", "true");
  vi.stubEnv("REWARDS_PARTNER_PROVISIONING_ENABLED", "true");
  mocks.requireAdmin.mockResolvedValue({ userId: "founder-uid", email: "founder@example.test", role: "super_admin" });
  mocks.credential.mockResolvedValue("gcp-session");
  mocks.getUser.mockResolvedValue({ uid: userId, email: "person@example.test", emailVerified: true });
  mocks.business.mockResolvedValue({ state: "provisioned", partnerId, locationId: "00000000-0000-4000-8000-000000000015" });
  mocks.provision.mockResolvedValue({ state: "active", staffId: "00000000-0000-4000-8000-000000000016" });
  mocks.revoke.mockResolvedValue({ state: "revoked", staffId: "00000000-0000-4000-8000-000000000016" });
});
afterEach(() => vi.unstubAllEnvs());

describe("GCP business access admin actions", () => {
  it("keeps all mutations default-off before authentication", async () => {
    vi.stubEnv("REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED", "false");
    await expect(provisionPartnerBusiness(initial, businessForm())).resolves.toMatchObject({ ok: false, code: "disabled" });
    await expect(provisionPartnerInvitation(initial, accessForm())).resolves.toMatchObject({ ok: false, code: "disabled" });
    await expect(revokePartnerInvitation(initial, revokeForm())).resolves.toMatchObject({ ok: false, code: "disabled" });
    expect(mocks.requireAdmin).not.toHaveBeenCalled();
  });

  it("creates a private Cloud SQL business before access", async () => {
    await expect(provisionPartnerBusiness(initial, businessForm())).resolves.toMatchObject({ ok: true, code: "provisioned", partnerId });
    expect(mocks.business).toHaveBeenCalledWith(expect.objectContaining({ displayName: "Example", tags: ["local", "student-friendly"] }), "gcp-session", expect.any(String));
  });

  it("activates the exact confirmed Identity Platform UID directly", async () => {
    const result = await provisionPartnerInvitation(initial, accessForm());
    expect(result).toMatchObject({ ok: true, code: "active" });
    expect(result).not.toHaveProperty("invitationUrl");
    expect(mocks.provision).toHaveBeenCalledWith({
      partnerId, userId, role: "manager", email: "person@example.test", displayName: "Person",
    }, "gcp-session", expect.any(String));
  });

  it("rejects email or UID mismatch instead of linking by email", async () => {
    mocks.getUser.mockResolvedValue({ uid: userId, email: "other@example.test", emailVerified: true });
    await expect(provisionPartnerInvitation(initial, accessForm())).resolves.toMatchObject({ ok: false, code: "invalid_target" });
    expect(mocks.provision).not.toHaveBeenCalled();
  });

  it("revokes exact Cloud SQL business access without a Supabase second write", async () => {
    await expect(revokePartnerInvitation(initial, revokeForm())).resolves.toMatchObject({ ok: true, code: "revoked" });
    expect(mocks.revoke).toHaveBeenCalledWith({ partnerId, userId, reason: "No longer required" }, "gcp-session", expect.any(String));
  });
});
