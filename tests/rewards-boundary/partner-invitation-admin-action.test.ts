import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireSuperAdmin: vi.fn(), server: vi.fn(), admin: vi.fn(),
  business: vi.fn(), prebind: vi.fn(), revokeApi: vi.fn(), mint: vi.fn(), revalidate: vi.fn(),
}));
vi.mock("@/lib/admin/guards", () => ({ requireSuperAdmin: mocks.requireSuperAdmin }));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: mocks.server }));
vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: mocks.admin }));
vi.mock("@/lib/rewards/partner-invitation-admin-api", () => ({
  provisionRewardsPartnerBusiness: mocks.business,
  prebindRewardsPartnerInvitation: mocks.prebind,
  revokeRewardsPartnerInvitation: mocks.revokeApi,
}));
vi.mock("@/lib/rewards/partner-invitation-token", () => ({ mintPartnerInvitationToken: mocks.mint }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));

import {
  provisionPartnerBusiness,
  provisionPartnerInvitation,
  revokePartnerInvitation,
} from "@/app/admin/rewards/partners/actions";

const actorId = "00000000-0000-4000-8000-000000000010";
const userId = "00000000-0000-4000-8000-000000000011";
const partnerId = "00000000-0000-4000-8000-000000000012";
const invitationId = "00000000-0000-4000-8000-000000000013";
const initial = { ok: false, code: "idle", message: "" };

function chain(data: unknown) {
  const query = { select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn() };
  query.select.mockReturnValue(query); query.eq.mockReturnValue(query);
  query.maybeSingle.mockResolvedValue({ data, error: null });
  return query;
}

function fixture({ api = "prebound", revoke = "revoked", rpcRevoke = true, targetEmail = "person@example.test", role = "manager" } = {}) {
  mocks.requireSuperAdmin.mockResolvedValue({ userId: actorId, email: "founder@example.test", role: "super_admin" });
  mocks.server.mockResolvedValue({ auth: {
    getUser: vi.fn(async () => ({ data: { user: { id: actorId, is_anonymous: false } }, error: null })),
    getSession: vi.fn(async () => ({ data: { session: {
    access_token: "live-session", user: { id: actorId },
  } }, error: null })),
  } });
  const rpc = vi.fn(async (name: string) => {
    if (name === "rate_limit_hit") return { data: true, error: null };
    if (name === "provision_rewards_partner_invitation") return { data: [{ invitation_id: invitationId, access_id: "00000000-0000-4000-8000-000000000014", provision_state: "created" }], error: null };
    if (name === "revoke_rewards_partner_invitation") return { data: rpcRevoke, error: null };
    return { data: null, error: new Error("unexpected rpc") };
  });
  const from = vi.fn((table: string) => table === "rewards_partner_invitations"
    ? chain(table === "rewards_partner_invitations" ? { id: invitationId, access_id: "00000000-0000-4000-8000-000000000014", user_id: userId, partner_id: partnerId, role, status: revoke === "revoked" ? "revoked" : "pending" } : null)
    : chain({ id: "00000000-0000-4000-8000-000000000014" }));
  mocks.admin.mockReturnValue({
    auth: { admin: { getUserById: vi.fn(async () => ({ data: { user: {
      id: userId, email: targetEmail, email_confirmed_at: "2026-09-13T00:00:00Z", is_anonymous: false,
    } }, error: null })) } }, rpc, from,
  });
  mocks.prebind.mockResolvedValue({ state: api });
  mocks.business.mockResolvedValue({
    state: "provisioned", partnerId, locationId: "00000000-0000-4000-8000-000000000015",
  });
  mocks.revokeApi.mockResolvedValue({ state: revoke });
  mocks.mint.mockReturnValue({ token: "A".repeat(43), tokenHash: "b".repeat(64) });
  return { rpc, from };
}

function provisionForm() {
  const form = new FormData();
  form.set("userId", userId); form.set("partnerId", partnerId);
  form.set("email", "person@example.test"); form.set("displayName", "Person");
  return form;
}

function businessForm() {
  const form = new FormData();
  form.set("legalName", "Example Limited"); form.set("businessDisplayName", "Example");
  form.set("category", "Food & Drink");
  form.set("description", "A private launch business ready for its first access invitation.");
  form.set("tags", "local, student-friendly"); form.set("brandTint", "#102A43");
  form.set("locationName", "Main branch"); form.set("address", "1 Test Road, London");
  form.set("postcode", "E1 1AA"); form.set("latitude", "51.52"); form.set("longitude", "-0.07");
  return form;
}

function revokeForm() {
  const form = new FormData();
  form.set("invitationId", invitationId); form.set("userId", userId);
  form.set("partnerId", partnerId); form.set("role", "manager"); form.set("reason", "No longer required");
  return form;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED", "true");
  vi.stubEnv("REWARDS_PARTNER_PROVISIONING_ENABLED", "true");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://accqui.example.test");
});
afterEach(() => vi.unstubAllEnvs());

describe("partner invitation admin actions", () => {
  it("keeps every partner mutation off before authentication or privileged access", async () => {
    vi.stubEnv("REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED", "false");
    await expect(provisionPartnerBusiness(initial, businessForm())).resolves.toMatchObject({ ok: false, code: "disabled" });
    await expect(provisionPartnerInvitation(initial, provisionForm())).resolves.toMatchObject({ ok: false, code: "disabled" });
    await expect(revokePartnerInvitation(initial, revokeForm())).resolves.toMatchObject({ ok: false, code: "disabled" });
    expect(mocks.requireSuperAdmin).not.toHaveBeenCalled();
    expect(mocks.server).not.toHaveBeenCalled();
    expect(mocks.admin).not.toHaveBeenCalled();
    expect(mocks.business).not.toHaveBeenCalled();
    expect(mocks.prebind).not.toHaveBeenCalled();
    expect(mocks.revokeApi).not.toHaveBeenCalled();
  });

  it("creates a private business before invitation access and returns its exact IDs", async () => {
    fixture();
    const result = await provisionPartnerBusiness(initial, businessForm());
    expect(result).toMatchObject({ ok: true, code: "provisioned", partnerId });
    expect(mocks.business).toHaveBeenCalledWith(expect.objectContaining({
      displayName: "Example", tags: ["local", "student-friendly"], latitude: 51.52,
    }), "live-session", expect.any(String));
    expect(mocks.prebind).not.toHaveBeenCalled();
  });

  it("keeps creation default-off before admin or service-role access", async () => {
    vi.stubEnv("REWARDS_PARTNER_PROVISIONING_ENABLED", "false");
    await expect(provisionPartnerInvitation(initial, provisionForm())).resolves.toMatchObject({ ok: false, code: "disabled" });
    expect(mocks.requireSuperAdmin).not.toHaveBeenCalled();
    expect(mocks.admin).not.toHaveBeenCalled();
  });

  it("requires the exact confirmed target user and email", async () => {
    fixture({ targetEmail: "someone-else@example.test" });
    await expect(provisionPartnerInvitation(initial, provisionForm())).resolves.toMatchObject({ ok: false, code: "invalid_target" });
    expect(mocks.prebind).not.toHaveBeenCalled();
  });

  it("returns the one-time fragment link only after API prebind and exact read-back", async () => {
    fixture();
    const result = await provisionPartnerInvitation(initial, provisionForm());
    expect(result).toMatchObject({ ok: true, code: "created" });
    expect(result.invitationUrl).toBe(`https://accqui.example.test/partners/invitations/accept#${"A".repeat(43)}`);
    expect(mocks.prebind).toHaveBeenCalledWith(expect.objectContaining({ invitationId, partnerId, userId, role: "manager" }), "live-session", expect.any(String));
  });

  it("does not release a token when Rewards prebinding fails", async () => {
    fixture({ api: "unavailable" });
    const result = await provisionPartnerInvitation(initial, provisionForm());
    expect(result.ok).toBe(false); expect(result.invitationUrl).toBeUndefined();
  });

  it("revokes Rewards before committing the Supabase revocation", async () => {
    const f = fixture();
    const order: string[] = [];
    mocks.revokeApi.mockImplementation(async () => { order.push("api"); return { state: "revoked" }; });
    f.rpc.mockImplementation(async (name: string) => {
      if (name === "rate_limit_hit") return { data: true, error: null };
      if (name === "revoke_rewards_partner_invitation") { order.push("supabase"); return { data: true, error: null }; }
      return { data: null, error: new Error("unexpected rpc") };
    });
    await expect(revokePartnerInvitation(initial, revokeForm())).resolves.toMatchObject({ ok: true, code: "revoked" });
    expect(order).toEqual(["api", "supabase"]);
  });

  it("reports reconciliation when Rewards revoked but Supabase did not", async () => {
    fixture({ rpcRevoke: false });
    await expect(revokePartnerInvitation(initial, revokeForm())).resolves.toMatchObject({ ok: false, code: "reconciliation_required" });
  });
});
