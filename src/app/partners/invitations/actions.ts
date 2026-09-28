"use server";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { currentBrowserIdentity } from "@/lib/auth/current-browser-identity";
import { rewardsApiBearerCredential } from "@/lib/rewards/api-credential";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { activateRewardsPartnerInvitation } from "@/lib/rewards/partner-invitation-api";
import { hashPartnerInvitationToken, isPartnerInvitationToken } from "@/lib/rewards/partner-invitation-token";

const claim = z.object({
  invitation_id: z.uuid(),
  partner_id: z.uuid(),
  role: z.literal("manager"),
  claim_state: z.enum(["claimed", "busy", "active"]),
});

type ActionState = { ok: boolean; code: string; message: string };

const unavailable = (message = "We couldn’t confirm this invitation. Please try again."): ActionState => ({
  ok: false,
  code: "unavailable",
  message,
});

export async function acceptPartnerInvitation(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  if (process.env.REWARDS_PARTNER_INVITATIONS_ENABLED !== "true") {
    return { ok: false, code: "disabled", message: "Online partner invitation acceptance is not available yet." };
  }
  const token = formData.get("token");
  if (!isPartnerInvitationToken(token)) return unavailable("This invitation is invalid or no longer available.");

  const current = await currentBrowserIdentity();
  if (!current.ok || !current.identity.verifiedEmail) {
    return { ok: false, code: "unauthenticated", message: "Sign in with the invited account before accepting." };
  }
  const userId = current.identity.userId;
  let accessToken: string;
  try { accessToken = await rewardsApiBearerCredential(); } catch {
    return { ok: false, code: "unauthenticated", message: "Sign in with the invited account before accepting." };
  }

  const admin = supabaseAdmin();
  const { data: allowed, error: rateError } = await admin.rpc("rate_limit_hit", {
    p_bucket: `partner-invite-accept:${userId}`,
    p_window_seconds: 600,
    p_max: 10,
  });
  if (rateError || allowed !== true) {
    return { ok: false, code: "rate_limited", message: "Too many attempts. Wait a few minutes and try again." };
  }

  let tokenHash: string;
  try {
    tokenHash = hashPartnerInvitationToken(token);
  } catch {
    return unavailable();
  }
  const claimId = randomUUID();
  const claimed = await admin.rpc("claim_rewards_partner_invitation", {
    p_token_hash: tokenHash,
    p_user_id: userId,
    p_claim_id: claimId,
  });
  const parsed = z.array(claim).max(1).safeParse(claimed.data);
  if (claimed.error || !parsed.success || parsed.data.length !== 1) {
    return unavailable("This invitation is invalid or no longer available.");
  }
  const authority = parsed.data[0];
  if (authority.claim_state === "busy") {
    return { ok: false, code: "processing", message: "This invitation is already being checked. Try again shortly." };
  }
  if (authority.claim_state === "active") {
    return { ok: true, code: "active", message: "Your partner access is active." };
  }

  const apiResult = await activateRewardsPartnerInvitation({
    invitationId: authority.invitation_id,
    partnerId: authority.partner_id,
    role: authority.role,
  }, accessToken);
  if (apiResult.state !== "active") {
    await admin.rpc("fail_rewards_partner_invitation", {
      p_invitation_id: authority.invitation_id,
      p_user_id: userId,
      p_claim_id: claimId,
      p_error_code: `rewards_${apiResult.state}`,
    });
    if (apiResult.state === "disabled") {
      return { ok: false, code: "disabled", message: "Online partner invitation acceptance is not available yet." };
    }
    return unavailable("Activation is still pending. No access has been assumed; please try again.");
  }

  const completed = await admin.rpc("complete_rewards_partner_invitation", {
    p_invitation_id: authority.invitation_id,
    p_user_id: userId,
    p_claim_id: claimId,
  });
  if (completed.error || completed.data !== true) {
    return unavailable("Activation is pending final verification. Please try again.");
  }

  const invitation = await admin.from("rewards_partner_invitations")
    .select("access_id, partner_id, role, status")
    .eq("id", authority.invitation_id).eq("user_id", userId).maybeSingle();
  if (invitation.error || !invitation.data || invitation.data.status !== "active" ||
      invitation.data.partner_id !== authority.partner_id || invitation.data.role !== authority.role) {
    return unavailable("Activation is pending final verification. Please try again.");
  }
  const access = await admin.from("rewards_partner_access").select("id")
    .eq("id", invitation.data.access_id).eq("user_id", userId)
    .eq("partner_id", authority.partner_id).eq("role", authority.role)
    .eq("status", "active").maybeSingle();
  if (access.error || !access.data) {
    return unavailable("Activation is pending final verification. Please try again.");
  }
  return { ok: true, code: "active", message: "Your partner access is active." };
}
