import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  server: vi.fn(),
  admin: vi.fn(),
  activate: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ supabaseServer: mocks.server }));
vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: mocks.admin }));
vi.mock("@/lib/rewards/partner-invitation-api", () => ({ activateRewardsPartnerInvitation: mocks.activate }));

import { acceptPartnerInvitation } from "@/app/partners/invitations/actions";

const userId = "00000000-0000-4000-8000-000000000010";
const invitationId = "00000000-0000-4000-8000-000000000001";
const partnerId = "00000000-0000-4000-8000-000000000002";
const accessId = "00000000-0000-4000-8000-000000000003";
const token = "A".repeat(43);
const initial = { ok: false, code: "idle", message: "" };

function form(value = token) {
  const data = new FormData();
  data.set("token", value);
  return data;
}

function fixture({ confirmed = true, apiState = "active", claimState = "claimed", rateAllowed = true } = {}) {
  const getUser = vi.fn(async () => ({ data: { user: {
    id: userId, email: "person@example.test", is_anonymous: false,
    email_confirmed_at: confirmed ? "2026-09-13T00:00:00Z" : null,
  } }, error: null }));
  const getSession = vi.fn(async () => ({ data: { session: {
    user: { id: userId }, access_token: "signed-session-token",
  } }, error: null }));
  mocks.server.mockResolvedValue({ auth: { getUser, getSession } });

  const rpc = vi.fn(async (name: string) => {
    if (name === "rate_limit_hit") return { data: rateAllowed, error: null };
    if (name === "claim_rewards_partner_invitation") return { data: [{
      invitation_id: invitationId, partner_id: partnerId, role: "manager", claim_state: claimState,
    }], error: null };
    if (name === "complete_rewards_partner_invitation") return { data: true, error: null };
    if (name === "fail_rewards_partner_invitation") return { data: true, error: null };
    return { data: null, error: new Error("unexpected rpc") };
  });
  const invitationQuery = chain({ access_id: accessId, partner_id: partnerId, role: "manager", status: "active" });
  const accessQuery = chain({ id: accessId });
  const from = vi.fn((table: string) => table === "rewards_partner_invitations" ? invitationQuery : accessQuery);
  mocks.admin.mockReturnValue({ rpc, from });
  mocks.activate.mockResolvedValue({ state: apiState });
  return { getUser, getSession, rpc, from };
}

function chain(data: unknown) {
  const query = { select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn() };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  query.maybeSingle.mockResolvedValue({ data, error: null });
  return query;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("REWARDS_PARTNER_INVITATIONS_ENABLED", "true");
  vi.stubEnv("REWARDS_PARTNER_INVITE_PEPPER", "p".repeat(32));
});
afterEach(() => vi.unstubAllEnvs());

describe("partner invitation acceptance action", () => {
  it("is independently default-off before authentication or privileged access", async () => {
    vi.stubEnv("REWARDS_PARTNER_INVITATIONS_ENABLED", "false");
    expect(await acceptPartnerInvitation(initial, form())).toMatchObject({ ok: false, code: "disabled" });
    expect(mocks.server).not.toHaveBeenCalled();
    expect(mocks.admin).not.toHaveBeenCalled();
  });

  it("rejects malformed credentials before authentication", async () => {
    expect(await acceptPartnerInvitation(initial, form("short"))).toMatchObject({ ok: false, code: "unavailable" });
    expect(mocks.server).not.toHaveBeenCalled();
  });

  it("requires a confirmed exact session before service-role access", async () => {
    fixture({ confirmed: false });
    expect(await acceptPartnerInvitation(initial, form())).toMatchObject({ ok: false, code: "unauthenticated" });
    expect(mocks.admin).not.toHaveBeenCalled();
  });

  it("fails the claimed operation when Rewards activation is unavailable", async () => {
    const f = fixture({ apiState: "unavailable" });
    expect(await acceptPartnerInvitation(initial, form())).toMatchObject({ ok: false, code: "unavailable" });
    expect(f.rpc).toHaveBeenCalledWith("fail_rewards_partner_invitation", expect.objectContaining({
      p_invitation_id: invitationId,
      p_user_id: userId,
      p_error_code: "rewards_unavailable",
    }));
    expect(f.rpc).not.toHaveBeenCalledWith("complete_rewards_partner_invitation", expect.anything());
  });

  it("reports active only after completion and exact two-authority read-back", async () => {
    const f = fixture();
    expect(await acceptPartnerInvitation(initial, form())).toEqual({
      ok: true, code: "active", message: "Your partner access is active.",
    });
    expect(mocks.activate).toHaveBeenCalledWith({ invitationId, partnerId, role: "manager" }, "signed-session-token");
    expect(f.rpc).toHaveBeenCalledWith("complete_rewards_partner_invitation", expect.objectContaining({
      p_invitation_id: invitationId,
      p_user_id: userId,
    }));
    expect(f.from).toHaveBeenNthCalledWith(1, "rewards_partner_invitations");
    expect(f.from).toHaveBeenNthCalledWith(2, "rewards_partner_access");
  });

  it("does not contact Rewards when the rate limit fails", async () => {
    fixture({ rateAllowed: false });
    expect(await acceptPartnerInvitation(initial, form())).toMatchObject({ ok: false, code: "rate_limited" });
    expect(mocks.activate).not.toHaveBeenCalled();
  });
});
