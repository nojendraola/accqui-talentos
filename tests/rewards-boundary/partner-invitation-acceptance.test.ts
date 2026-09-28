import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activateRewardsPartnerInvitation } from "@/lib/rewards/partner-invitation-api";
import { hashPartnerInvitationToken, isPartnerInvitationToken, mintPartnerInvitationToken } from "@/lib/rewards/partner-invitation-token";

const migration = readFileSync(new URL("../../supabase/migrations/20260912235408_rewards_partner_invitation_acceptance.sql", import.meta.url), "utf8");
const action = readFileSync(new URL("../../src/app/partners/invitations/actions.ts", import.meta.url), "utf8");
const component = readFileSync(new URL("../../src/components/rewards/PartnerInvitationAccept.tsx", import.meta.url), "utf8");
const authority = {
  invitationId: "00000000-0000-4000-8000-000000000001",
  partnerId: "00000000-0000-4000-8000-000000000002",
  role: "manager" as const,
};

beforeEach(() => {
  vi.stubEnv("REWARDS_API_BASE_URL", "https://rewards.example.test");
  vi.stubEnv("REWARDS_PARTNER_INVITE_PEPPER", "p".repeat(32));
});
afterEach(() => vi.unstubAllEnvs());

describe("partner invitation database contract", () => {
  it("binds one hash-only invitation to the exact assignment tuple", () => {
    expect(migration).toMatch(/unique \(id, user_id, partner_id, role\)/i);
    expect(migration).toMatch(/foreign key \(access_id, user_id, partner_id, role\)/i);
    expect(migration).toMatch(/token_hash text not null unique/i);
    expect(migration).not.toMatch(/delivery_email|invited_email|plaintext_token/i);
  });
  it("keeps the credential table and transaction RPCs service-role only", () => {
    expect(migration).toMatch(/enable row level security/i);
    expect(migration).toMatch(/revoke all on table public\.rewards_partner_invitations[\s\S]*from public, anon, authenticated/i);
    expect(migration).not.toMatch(/create policy[\s\S]*rewards_partner_invitations/i);
    for (const fn of ["claim_rewards_partner_invitation", "complete_rewards_partner_invitation", "fail_rewards_partner_invitation"]) {
      expect(migration).toContain(`grant execute on function public.${fn}`);
      expect(migration).toContain(`revoke execute on function public.${fn}`);
    }
  });
  it("uses a bounded lease and finalises assignment plus audit atomically", () => {
    expect(migration).toMatch(/claim_expires_at = now\(\) \+ interval '2 minutes'/i);
    expect(migration).toMatch(/access\.status = 'invited'/i);
    expect(migration).toMatch(/update public\.rewards_partner_access[\s\S]*set status = 'active'/i);
    expect(migration).toMatch(/insert into public\.audit_logs[\s\S]*partner_invitation\.accepted/i);
    expect(migration).not.toMatch(/jsonb_build_object\([^)]*token/i);
  });
});

describe("partner invitation token", () => {
  it("mints 256-bit URL-safe credentials and stores only a peppered digest", () => {
    const minted = mintPartnerInvitationToken();
    expect(isPartnerInvitationToken(minted.token)).toBe(true);
    expect(minted.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(minted.tokenHash).not.toContain(minted.token);
    expect(hashPartnerInvitationToken(minted.token)).toBe(minted.tokenHash);
  });
  it("fails closed for malformed tokens or a missing/short pepper", () => {
    expect(isPartnerInvitationToken("short")).toBe(false);
    expect(() => hashPartnerInvitationToken("short")).toThrow();
    vi.stubEnv("REWARDS_PARTNER_INVITE_PEPPER", "short");
    expect(() => hashPartnerInvitationToken("A".repeat(43))).toThrow(/not configured/);
  });
});

describe("Rewards invitation activation gateway", () => {
  it("posts only the exact authority tuple with the signed-in bearer token", async () => {
    const calls: unknown[][] = [];
    const request = vi.fn(async (...args: Parameters<typeof fetch>) => {
      calls.push(args);
      return Response.json({ ...authority, status: "active" });
    });
    await expect(activateRewardsPartnerInvitation(authority, "session-token", request)).resolves.toEqual({ state: "active" });
    const [url, options] = calls[0] as [URL, RequestInit];
    expect(String(url)).toBe("https://rewards.example.test/v1/web/partner-invitations/activate");
    expect(options).toMatchObject({ method: "POST", cache: "no-store", redirect: "error",
      headers: { authorization: "Bearer session-token", "content-type": "application/json" } });
    expect(JSON.parse(String(options?.body))).toEqual(authority);
  });
  it("rejects a mismatched acknowledgement and malformed authority", async () => {
    const mismatch = vi.fn(async () => Response.json({ ...authority, partnerId: "00000000-0000-4000-8000-000000000009", status: "active" }));
    await expect(activateRewardsPartnerInvitation(authority, "session-token", mismatch)).resolves.toEqual({ state: "unavailable" });
    const never = vi.fn();
    await expect(activateRewardsPartnerInvitation({ ...authority, invitationId: "bad" }, "session-token", never)).resolves.toEqual({ state: "forbidden" });
    expect(never).not.toHaveBeenCalled();
  });
  it.each([[403, "forbidden"], [409, "conflict"]] as const)("maps HTTP %s to %s", async (status, state) => {
    const request = vi.fn(async () => new Response(null, { status }));
    await expect(activateRewardsPartnerInvitation(authority, "session-token", request)).resolves.toEqual({ state });
  });
  it("distinguishes the disabled gate from an outage", async () => {
    const disabled = vi.fn(async () => Response.json({ code: "partner_invitations_unavailable" }, { status: 503 }));
    await expect(activateRewardsPartnerInvitation(authority, "session-token", disabled)).resolves.toEqual({ state: "disabled" });
    const outage = vi.fn(async () => Response.json({ code: "outage" }, { status: 503 }));
    await expect(activateRewardsPartnerInvitation(authority, "session-token", outage)).resolves.toEqual({ state: "unavailable" });
  });
});

describe("same-origin acceptance boundary", () => {
  it("gates, rate-limits, claims, calls Rewards, completes and reads both authorities back", () => {
    const order = ["REWARDS_PARTNER_INVITATIONS_ENABLED", "rate_limit_hit", "claim_rewards_partner_invitation",
      "await activateRewardsPartnerInvitation", "complete_rewards_partner_invitation", "rewards_partner_invitations", "rewards_partner_access"];
    for (let index = 1; index < order.length; index += 1) {
      expect(action.indexOf(order[index])).toBeGreaterThan(action.indexOf(order[index - 1]));
    }
    expect(action).toContain("current.identity.verifiedEmail");
    expect(action).not.toMatch(/console\.|\.email\b/);
  });
  it("captures the fragment, clears it from browser history and never puts it in an auth URL", () => {
    expect(component).toContain("window.location.hash.slice(1)");
    expect(component).toContain("history.replaceState");
    expect(component).toContain("sessionStorage");
    expect(component).not.toMatch(/next=.*token|href=.*token/);
  });
});
