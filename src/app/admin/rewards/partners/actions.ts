"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSuperAdmin } from "@/lib/admin/guards";
import { browserIdentityMode } from "@/lib/auth/browser-identity-mode";
import { identityPlatformTenantAuth } from "@/lib/auth/identity-platform-admin";
import { identityPlatformSessionConfig } from "@/lib/auth/identity-platform-config";
import {
  prebindRewardsPartnerInvitation,
  provisionRewardsPartnerBusiness,
  revokeRewardsPartnerInvitation,
} from "@/lib/rewards/partner-invitation-admin-api";
import { mintPartnerInvitationToken } from "@/lib/rewards/partner-invitation-token";
import { rewardsApiBearerCredential } from "@/lib/rewards/api-credential";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isSuperAdminOperationsEnabled } from "@/app/admin/rewards/config";

export type PartnerInvitationAdminState = {
  ok: boolean;
  code: string;
  message: string;
  invitationUrl?: string;
  partnerId?: string;
  locationId?: string;
};

const businessInput = z.object({
  legalName: z.string().trim().min(1).max(200),
  displayName: z.string().trim().min(1).max(200),
  category: z.string().trim().min(1).max(120),
  description: z.string().trim().min(20).max(1000),
  tags: z.string().trim().min(1).max(900).transform((value) =>
    [...new Set(value.split(",").map((tag) => tag.trim()).filter(Boolean))]),
  brandTint: z.string().regex(/^#[0-9a-f]{6}$/i),
  locationName: z.string().trim().min(1).max(200),
  address: z.string().trim().min(1).max(500),
  postcode: z.string().trim().min(2).max(12),
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
}).refine((value) => value.tags.length >= 1 && value.tags.length <= 20 &&
  value.tags.every((tag) => tag.length <= 40), { message: "Invalid discovery tags", path: ["tags"] });

const provisionInput = z.object({
  userId: z.uuid(),
  partnerId: z.uuid(),
  email: z.email().max(320).transform((value) => value.toLowerCase()),
  displayName: z.string().trim().min(1).max(160),
});
const BUSINESS_ACCESS_ROLE = "manager" as const;
const revokeInput = z.object({
  invitationId: z.uuid(),
  userId: z.uuid(),
  partnerId: z.uuid(),
  role: z.enum(["owner", "manager", "readonly"]),
  reason: z.string().trim().min(3).max(1000),
});

const failed = (message: string, code = "unavailable"): PartnerInvitationAdminState => ({
  ok: false, code, message,
});

async function verifiedAdminSession() {
  const actor = await requireSuperAdmin();
  return { actor, accessToken: await rewardsApiBearerCredential() };
}

async function confirmedTargetUser(userId: string): Promise<{
  id: string;
  email?: string;
  confirmed: boolean;
  anonymous: boolean;
} | null> {
  const mode = browserIdentityMode(process.env);
  if (mode === "identity-platform") {
    const config = identityPlatformSessionConfig(process.env);
    if (!config) return null;
    try {
      const user = await identityPlatformTenantAuth(config).getUser(userId);
      return {
        id: user.uid,
        email: user.email?.toLowerCase(),
        confirmed: user.emailVerified,
        anonymous: false,
      };
    } catch {
      return null;
    }
  }
  if (mode !== "supabase") return null;
  const target = await supabaseAdmin().auth.admin.getUserById(userId);
  const user = target.data.user;
  if (target.error || !user) return null;
  return {
    id: user.id,
    email: user.email?.toLowerCase(),
    confirmed: Boolean(user.email_confirmed_at),
    anonymous: user.is_anonymous === true,
  };
}

async function rateLimit(actorId: string, bucket: string, max: number): Promise<boolean> {
  const { data, error } = await supabaseAdmin().rpc("rate_limit_hit", {
    p_bucket: `${bucket}:${actorId}`,
    p_window_seconds: 3600,
    p_max: max,
  });
  return !error && data === true;
}

function invitationOrigin(): string | null {
  try {
    const origin = new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "");
    if (origin.protocol === "https:" || (origin.protocol === "http:" && origin.hostname === "localhost")) {
      return origin.origin;
    }
  } catch {}
  return null;
}

export async function provisionPartnerBusiness(
  _previous: PartnerInvitationAdminState,
  formData: FormData,
): Promise<PartnerInvitationAdminState> {
  if (!isSuperAdminOperationsEnabled()) {
    return failed("Super Admin operations are switched off in this environment.", "disabled");
  }
  if (process.env.REWARDS_PARTNER_PROVISIONING_ENABLED !== "true") {
    return failed("Business creation is currently disabled.", "disabled");
  }
  const parsed = businessInput.safeParse({
    legalName: formData.get("legalName"), displayName: formData.get("businessDisplayName"),
    category: formData.get("category"), description: formData.get("description"),
    tags: formData.get("tags"), brandTint: formData.get("brandTint"),
    locationName: formData.get("locationName"), address: formData.get("address"),
    postcode: formData.get("postcode"), latitude: formData.get("latitude"),
    longitude: formData.get("longitude"),
  });
  if (!parsed.success) return failed("Check the business, location and discovery details.", "invalid");
  let session;
  try { session = await verifiedAdminSession(); } catch { return failed("Super-admin access is required.", "forbidden"); }
  if (!await rateLimit(session.actor.userId, "partner-business-provision", 20)) {
    return failed("Too many business changes. Wait before trying again.", "rate_limited");
  }
  const partnerId = randomUUID();
  const locationId = randomUUID();
  const result = await provisionRewardsPartnerBusiness({
    partnerId, locationId, ...parsed.data,
  }, session.accessToken, randomUUID());
  if (result.state !== "provisioned") {
    return failed(
      result.state === "disabled" ? "Rewards business creation is disabled." :
        result.state === "conflict" ? "That business already exists. Review the catalogue before retrying." :
          "The private business could not be created. Nothing was published.",
      result.state,
    );
  }
  revalidatePath("/admin/rewards/partners");
  return {
    ok: true, code: "provisioned",
    message: "Private business created. Its profile and location are hidden until separately published. Use the business UUID below to create access.",
    partnerId: result.partnerId, locationId: result.locationId,
  };
}

export async function provisionPartnerInvitation(
  _previous: PartnerInvitationAdminState,
  formData: FormData,
): Promise<PartnerInvitationAdminState> {
  if (!isSuperAdminOperationsEnabled()) {
    return failed("Super Admin operations are switched off in this environment.", "disabled");
  }
  if (process.env.REWARDS_PARTNER_PROVISIONING_ENABLED !== "true") {
    return failed("Partner invitation creation is currently disabled.", "disabled");
  }
  const parsed = provisionInput.safeParse({
    userId: formData.get("userId"),
    partnerId: formData.get("partnerId"),
    email: formData.get("email"),
    displayName: formData.get("displayName"),
  });
  if (!parsed.success) return failed("Check the user, business and contact details.", "invalid");

  let session;
  try { session = await verifiedAdminSession(); } catch { return failed("Super-admin access is required.", "forbidden"); }
  if (!await rateLimit(session.actor.userId, "partner-invite-provision", 20)) {
    return failed("Too many invitation changes. Wait before trying again.", "rate_limited");
  }

  const db = supabaseAdmin();
  const user = await confirmedTargetUser(parsed.data.userId);
  if (!user || !user.confirmed || user.anonymous || user.id !== parsed.data.userId ||
      user.email !== parsed.data.email) {
    return failed("The target must be an existing confirmed Accqui account with the matching user ID and email.", "invalid_target");
  }

  let credential;
  try { credential = mintPartnerInvitationToken(); } catch { return failed("Invitation credentials are not configured."); }
  const proposedInvitationId = randomUUID();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const provisioned = await db.rpc("provision_rewards_partner_invitation", {
    p_invitation_id: proposedInvitationId,
    p_user_id: parsed.data.userId,
    p_partner_id: parsed.data.partnerId,
    p_role: BUSINESS_ACCESS_ROLE,
    p_token_hash: credential.tokenHash,
    p_authorised_by: session.actor.userId,
    p_expires_at: expiresAt,
  });
  const authority = z.array(z.object({
    invitation_id: z.uuid(), access_id: z.uuid(),
    provision_state: z.enum(["created", "reissued"]),
  })).max(1).safeParse(provisioned.data);
  if (provisioned.error || !authority.success || authority.data.length !== 1) {
    return failed("This account already has incompatible partner access. Review or revoke it first.", "conflict");
  }
  const invitationId = authority.data[0].invitation_id;
  const api = await prebindRewardsPartnerInvitation({
    invitationId,
    partnerId: parsed.data.partnerId,
    userId: parsed.data.userId,
    role: BUSINESS_ACCESS_ROLE,
    email: parsed.data.email,
    displayName: parsed.data.displayName,
  }, session.accessToken, randomUUID());
  if (api.state !== "prebound") {
    return failed(
      api.state === "disabled"
        ? "Rewards provisioning is disabled. No invitation link was released."
        : "Rewards could not pre-bind this invitation. Retry to rotate the credential safely.",
      api.state,
    );
  }

  const invitation = await db.from("rewards_partner_invitations")
    .select("id, access_id, user_id, partner_id, role, status")
    .eq("id", invitationId).eq("user_id", parsed.data.userId)
    .eq("partner_id", parsed.data.partnerId).eq("role", BUSINESS_ACCESS_ROLE)
    .eq("status", "pending").maybeSingle();
  const access = invitation.data ? await db.from("rewards_partner_access")
    .select("id").eq("id", invitation.data.access_id).eq("user_id", parsed.data.userId)
    .eq("partner_id", parsed.data.partnerId).eq("role", BUSINESS_ACCESS_ROLE)
    .eq("status", "invited").maybeSingle() : null;
  const origin = invitationOrigin();
  if (invitation.error || !invitation.data || !access || access.error || !access.data || !origin) {
    return failed("The invitation is pre-bound but failed final read-back. Retry before sharing any link.");
  }

  revalidatePath("/admin/rewards/partners");
  return {
    ok: true,
    code: authority.data[0].provision_state,
    message: "Business invitation is ready. Copy it now; Accqui never stores the plaintext link.",
    invitationUrl: `${origin}/partners/invitations/accept#${credential.token}`,
  };
}

export async function revokePartnerInvitation(
  _previous: PartnerInvitationAdminState,
  formData: FormData,
): Promise<PartnerInvitationAdminState> {
  if (!isSuperAdminOperationsEnabled()) {
    return failed("Super Admin operations are switched off in this environment.", "disabled");
  }
  const parsed = revokeInput.safeParse({
    invitationId: formData.get("invitationId"), userId: formData.get("userId"),
    partnerId: formData.get("partnerId"), role: formData.get("role"), reason: formData.get("reason"),
  });
  if (!parsed.success) return failed("A valid invitation and revocation reason are required.", "invalid");
  let session;
  try { session = await verifiedAdminSession(); } catch { return failed("Super-admin access is required.", "forbidden"); }
  if (!await rateLimit(session.actor.userId, "partner-invite-revoke", 40)) {
    return failed("Too many revocation attempts. Wait before trying again.", "rate_limited");
  }

  const api = await revokeRewardsPartnerInvitation({
    ...parsed.data,
  }, session.accessToken, randomUUID());
  if (api.state !== "revoked") {
    return failed("Rewards has not confirmed revocation. Access is not reported as revoked; retry now.", api.state);
  }

  const db = supabaseAdmin();
  const revoked = await db.rpc("revoke_rewards_partner_invitation", {
    p_invitation_id: parsed.data.invitationId,
    p_user_id: parsed.data.userId,
    p_partner_id: parsed.data.partnerId,
    p_role: parsed.data.role,
    p_authorised_by: session.actor.userId,
    p_reason: parsed.data.reason,
  });
  if (revoked.error || revoked.data !== true) {
    return failed("Rewards access is revoked, but web revocation needs reconciliation. Retry this action.", "reconciliation_required");
  }
  const invitation = await db.from("rewards_partner_invitations").select("status")
    .eq("id", parsed.data.invitationId).eq("user_id", parsed.data.userId)
    .eq("partner_id", parsed.data.partnerId).eq("role", parsed.data.role)
    .eq("status", "revoked").maybeSingle();
  if (invitation.error || !invitation.data) {
    return failed("Revocation completed but final read-back failed. Treat access as disabled and reconcile.", "reconciliation_required");
  }
  revalidatePath("/admin/rewards/partners");
  return { ok: true, code: "revoked", message: "Partner access is revoked in both systems." };
}
