"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRewardsSuperAdmin } from "@/lib/rewards/partner-access";
import { identityPlatformTenantAuth } from "@/lib/auth/identity-platform-admin";
import { identityPlatformSessionConfig } from "@/lib/auth/identity-platform-config";
import {
  provisionRewardsPartnerAccess,
  provisionRewardsPartnerBusiness,
  revokeRewardsPartnerAccess,
} from "@/lib/rewards/partner-invitation-admin-api";
import { rewardsApiBearerCredential } from "@/lib/rewards/api-credential";
import { isSuperAdminOperationsEnabled } from "@/app/admin/rewards/config";

export type PartnerInvitationAdminState = {
  ok: boolean;
  code: string;
  message: string;
  /** Retained only for compatibility with older clients; direct GCP access never returns a link. */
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
  userId: z.string().min(1).max(128).regex(/^[A-Za-z0-9:._-]+$/),
  partnerId: z.uuid(),
  email: z.email().max(320).transform((value) => value.toLowerCase()),
  displayName: z.string().trim().min(1).max(160),
});
const BUSINESS_ACCESS_ROLE = "manager" as const;
const revokeInput = z.object({
  userId: z.string().min(1).max(128).regex(/^[A-Za-z0-9:._-]+$/),
  partnerId: z.uuid(),
  reason: z.string().trim().min(3).max(1000),
});

const failed = (message: string, code = "unavailable"): PartnerInvitationAdminState => ({
  ok: false, code, message,
});

async function verifiedAdminSession() {
  const actor = await requireRewardsSuperAdmin();
  return { actor, accessToken: await rewardsApiBearerCredential() };
}

async function confirmedTargetUser(userId: string): Promise<{
  id: string;
  email?: string;
  confirmed: boolean;
  anonymous: boolean;
} | null> {
  const config = identityPlatformSessionConfig(process.env);
  if (!config) return null;
  try {
    const user = await identityPlatformTenantAuth(config).getUser(userId);
    return { id: user.uid, email: user.email?.toLowerCase(), confirmed: user.emailVerified, anonymous: false };
  } catch { return null; }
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
  const user = await confirmedTargetUser(parsed.data.userId);
  if (!user || !user.confirmed || user.anonymous || user.id !== parsed.data.userId ||
      user.email !== parsed.data.email) {
    return failed("The target must be an existing confirmed Accqui account with the matching user ID and email.", "invalid_target");
  }

  const api = await provisionRewardsPartnerAccess({
    partnerId: parsed.data.partnerId,
    userId: parsed.data.userId,
    role: BUSINESS_ACCESS_ROLE,
    email: parsed.data.email,
    displayName: parsed.data.displayName,
  }, session.accessToken, randomUUID());
  if (api.state !== "active") {
    return failed(
      api.state === "disabled"
        ? "Rewards provisioning is disabled."
        : "Rewards could not activate this business account.",
      api.state,
    );
  }

  revalidatePath("/admin/rewards/partners");
  return {
    ok: true,
    code: "active",
    message: "Business access is active. The partner can sign in with their Accqui account now.",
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
    userId: formData.get("userId"), partnerId: formData.get("partnerId"),
    reason: formData.get("reason"),
  });
  if (!parsed.success) return failed("A valid account, business and revocation reason are required.", "invalid");
  let session;
  try { session = await verifiedAdminSession(); } catch { return failed("Super-admin access is required.", "forbidden"); }
  const api = await revokeRewardsPartnerAccess({
    partnerId: parsed.data.partnerId,
    userId: parsed.data.userId,
    reason: parsed.data.reason,
  }, session.accessToken, randomUUID());
  if (api.state !== "revoked") {
    return failed("Rewards has not confirmed revocation. Access is not reported as revoked; retry now.", api.state);
  }

  revalidatePath("/admin/rewards/partners");
  return { ok: true, code: "revoked", message: "Partner access is revoked." };
}
