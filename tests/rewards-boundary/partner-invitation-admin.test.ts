import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  prebindRewardsPartnerInvitation,
  provisionRewardsPartnerAccess,
  provisionRewardsPartnerBusiness,
  revokeRewardsPartnerAccess,
  revokeRewardsPartnerInvitation,
} from "@/lib/rewards/partner-invitation-admin-api";

const migration = readFileSync(new URL("../../supabase/migrations/20260913154605_rewards_partner_invitation_admin.sql", import.meta.url), "utf8");
const roleMigration = readFileSync(new URL("../../supabase/migrations/20260921173245_partner_editor_provisioning_roles.sql", import.meta.url), "utf8");
const unifiedAccessMigration = readFileSync(new URL("../../supabase/migrations/20260921193000_unified_business_access_v1.sql", import.meta.url), "utf8");
const action = readFileSync(new URL("../../src/app/admin/rewards/partners/actions.ts", import.meta.url), "utf8");
const invitationId = "00000000-0000-4000-8000-000000000001";
const partnerId = "00000000-0000-4000-8000-000000000002";
const userId = "00000000-0000-4000-8000-000000000003";
const exact = { invitationId, partnerId, userId, role: "manager" as const };

beforeEach(() => vi.stubEnv("REWARDS_API_BASE_URL", "https://rewards.example.test"));
afterEach(() => vi.unstubAllEnvs());

describe("partner invitation admin migration", () => {
  it("blocks every end-user profile role change before trusting super-admin authority", () => {
    expect(migration).toMatch(/new\.role is distinct from old\.role and auth\.uid\(\) is not null/i);
    const guard = migration.slice(migration.indexOf("create or replace function public.prevent_profile_role_escalation"), migration.indexOf("create or replace function public.provision_rewards_partner_invitation"));
    expect(guard).not.toContain("is_admin()");
    expect(guard).toMatch(/drop trigger if exists prevent_profile_role_escalation on public\.profiles/i);
    expect(guard).toMatch(/create trigger prevent_profile_role_escalation[\s\S]*before update of role on public\.profiles/i);
    expect(guard).toMatch(/revoke execute[\s\S]*from public, anon, authenticated/i);
  });

  it("provisions only confirmed readonly users and rotates hash-only pending credentials", () => {
    expect(migration).toMatch(/p_role <> 'readonly'/i);
    expect(migration).toMatch(/auth\.users[\s\S]*email_confirmed_at is not null/i);
    expect(migration).toMatch(/status not in \('pending', 'failed'\)/i);
    expect(migration).toMatch(/set token_hash = p_token_hash[\s\S]*v_state := 'reissued'/i);
    expect(migration).not.toMatch(/jsonb_build_object\([^)]*token_hash/i);
  });

  it("extends provisioning only to owner, manager and readonly while preserving service-role-only RPCs", () => {
    expect(roleMigration).toMatch(/p_role not in \('owner', 'manager', 'readonly'\)/i);
    expect(roleMigration).not.toMatch(/p_role not in \([^)]*'staff'/i);
    expect(roleMigration).toMatch(/auth\.users[\s\S]*email_confirmed_at is not null/i);
    expect(roleMigration).toMatch(/status not in \('pending', 'failed'\)/i);
    expect(roleMigration).not.toMatch(/jsonb_build_object\([^)]*token_hash/i);
    for (const fn of ["provision_rewards_partner_invitation", "revoke_rewards_partner_invitation"]) {
      expect(roleMigration).toContain(`grant execute on function public.${fn}`);
      expect(roleMigration).toContain(`revoke execute on function public.${fn}`);
    }
  });

  it("narrows new v1 provisioning to one editable business access level", () => {
    expect(unifiedAccessMigration).toMatch(/if p_role <> 'manager'/i);
    expect(unifiedAccessMigration).toMatch(/rename to provision_rewards_partner_invitation_legacy_roles/i);
    expect(unifiedAccessMigration).toMatch(/revoke execute[\s\S]*legacy_roles[\s\S]*from public, anon, authenticated, service_role/i);
    expect(unifiedAccessMigration).toContain("grant execute on function public.provision_rewards_partner_invitation");
  });

  it("revokes assignment and invitation atomically and permits pre-acceptance revocation", () => {
    expect(migration).toMatch(/update public\.rewards_partner_access[\s\S]*set status = 'revoked'/i);
    expect(migration).toMatch(/update public\.rewards_partner_invitations[\s\S]*set status = 'revoked'/i);
    expect(migration).toMatch(/\(status = 'revoked'\)/i);
    for (const fn of ["provision_rewards_partner_invitation", "revoke_rewards_partner_invitation"]) {
      expect(migration).toContain(`grant execute on function public.${fn}`);
      expect(migration).toContain(`revoke execute on function public.${fn}`);
    }
  });

  it("uses direct GCP access and keeps provisioning independently gated", () => {
    expect(action).toContain("await provisionRewardsPartnerAccess");
    expect(action).toContain("await revokeRewardsPartnerAccess");
    expect(action).toContain('REWARDS_PARTNER_PROVISIONING_ENABLED !== "true"');
    expect(action).not.toMatch(/supabase|revoke_rewards_partner_invitation|provision_rewards_partner_invitation/i);
  });
});

describe("partner invitation admin API gateway", () => {
  it("activates and revokes the exact Identity Platform UID through Cloud SQL", async () => {
    const uid = "firebase-uid_123";
    const activate = vi.fn<typeof fetch>(async () => Response.json({
      partnerId, userId: uid, role: "manager", status: "active",
      staffId: "00000000-0000-4000-8000-000000000004",
    }, { status: 201 }));
    await expect(provisionRewardsPartnerAccess({
      partnerId, userId: uid, role: "manager", email: "person@example.test", displayName: "Person",
    }, "session-token", "idempotency-key-0001", activate)).resolves.toMatchObject({ state: "active" });
    expect(String(activate.mock.calls[0]?.[0])).toContain("/v1/web/admin/partner-access/provision");

    const revoke = vi.fn<typeof fetch>(async () => Response.json({
      partnerId, userId: uid, status: "revoked", staffId: "00000000-0000-4000-8000-000000000004",
    }));
    await expect(revokeRewardsPartnerAccess({ partnerId, userId: uid, reason: "No longer required" },
      "session-token", "idempotency-key-0002", revoke)).resolves.toMatchObject({ state: "revoked" });
  });
  it("creates an exact private business shell through the gated admin bridge", async () => {
    const body = {
      partnerId, locationId: "00000000-0000-4000-8000-000000000005",
      legalName: "Example Limited", displayName: "Example", category: "Food & Drink",
      description: "A private launch business ready for its first access invitation.",
      tags: ["local", "student-friendly"], brandTint: "#102A43", locationName: "Main branch",
      address: "1 Test Road, London", postcode: "E1 1AA", latitude: 51.52, longitude: -0.07,
    };
    const request = vi.fn<typeof fetch>(async () => Response.json({
      status: "provisioned", partnerId: body.partnerId, locationId: body.locationId,
    }, { status: 201 }));
    await expect(provisionRewardsPartnerBusiness(body, "session-token", "idempotency-key-0001", request))
      .resolves.toEqual({ state: "provisioned", partnerId: body.partnerId, locationId: body.locationId });
    const [url, options] = request.mock.calls[0];
    expect(String(url)).toBe("https://rewards.example.test/v1/web/admin/partners/provision");
    expect(options?.headers).toMatchObject({ authorization: "Bearer session-token", "idempotency-key": "idempotency-key-0001" });
  });

  it("sends exact prebind authority with bearer and idempotency", async () => {
    const request = vi.fn<typeof fetch>(async () => Response.json({
      ...exact, staffId: "00000000-0000-4000-8000-000000000004", status: "prebound",
    }));
    await expect(prebindRewardsPartnerInvitation({
      ...exact, email: "person@example.test", displayName: "Person",
    }, "session-token", "idempotency-key-0001", request)).resolves.toEqual({ state: "prebound" });
    const [url, options] = request.mock.calls[0];
    expect(String(url)).toBe("https://rewards.example.test/v1/web/admin/partner-invitations/prebind");
    expect(options?.headers).toMatchObject({ authorization: "Bearer session-token", "idempotency-key": "idempotency-key-0001" });
  });

  it("rejects a mismatched acknowledgement and maps disabled provisioning", async () => {
    const mismatch = vi.fn(async () => Response.json({ ...exact, partnerId: userId, staffId: "00000000-0000-4000-8000-000000000004", status: "prebound" }));
    await expect(prebindRewardsPartnerInvitation({ ...exact, email: "person@example.test", displayName: "Person" }, "session", "idempotency-key-0001", mismatch)).resolves.toEqual({ state: "unavailable" });
    const disabled = vi.fn(async () => Response.json({ code: "partner_provisioning_unavailable" }, { status: 503 }));
    await expect(prebindRewardsPartnerInvitation({ ...exact, email: "person@example.test", displayName: "Person" }, "session", "idempotency-key-0001", disabled)).resolves.toEqual({ state: "disabled" });
  });

  it("supports exact revocation without depending on the create gate", async () => {
    const request = vi.fn(async () => Response.json({ ...exact, staffId: "00000000-0000-4000-8000-000000000004", status: "revoked" }));
    await expect(revokeRewardsPartnerInvitation({ ...exact, reason: "No longer required" }, "session", "idempotency-key-0001", request)).resolves.toEqual({ state: "revoked" });
  });

  it("preserves an editable manager role through request and acknowledgement", async () => {
    const manager = { invitationId, partnerId, userId, role: "manager" as const };
    const request = vi.fn<typeof fetch>(async () => Response.json({
      ...manager, staffId: "00000000-0000-4000-8000-000000000004", status: "prebound",
    }));
    await expect(prebindRewardsPartnerInvitation({
      ...manager, email: "person@example.test", displayName: "Person",
    }, "session-token", "idempotency-key-0001", request)).resolves.toEqual({ state: "prebound" });
    expect(JSON.parse(String(request.mock.calls[0]?.[1]?.body))).toMatchObject({ role: "manager" });
  });
});
