import "server-only";
import { z } from "zod";
import { getOwnPartnerAccess } from "./partner-access";
import { getPartnerWorkspace } from "./partner-workspace";
import { getPartnerLoyaltyPrograms, getPartnerLoyaltyOfferOptions, getPartnerLoyaltySources, MerchantLoyaltyError } from "./merchant-loyalty-transport";
import { isMerchantLoyaltyEnabled, type LoyaltyFailure, type MerchantPolicyView, type LoyaltyOfferOption, type LoyaltySource } from "./merchant-loyalty-contract";

export type PartnerLoyaltyResult = { state: LoyaltyFailure } | {
  state: "ready"; partnerId: string; businessName: string; canEdit: boolean;
  businesses: string[]; hasMoreBusinesses: boolean; items: MerchantPolicyView[]; offerOptions: LoyaltyOfferOption[]; sources: LoyaltySource[];
};
export async function getPartnerLoyaltyDashboard(requested?: unknown): Promise<PartnerLoyaltyResult> {
  if (!isMerchantLoyaltyEnabled()) return { state: "disabled" };
  if (requested !== undefined && !z.uuid().safeParse(requested).success) return { state: "invalid" };
  try {
    const access = await getOwnPartnerAccess();
    if (access.state !== "ready") return { state: access.state === "unauthenticated" ? "authentication" : access.state };
    const active = access.assignments.filter(a => a.status === "active");
    const businesses = [...new Set(active.map(a => a.partner_id))];
    const partnerId = requested === undefined ? businesses[0] : requested as string;
    if (!partnerId || !businesses.includes(partnerId)) return { state: "forbidden" };
    const [workspace, programs, options, sources] = await Promise.all([getPartnerWorkspace(partnerId), getPartnerLoyaltyPrograms(partnerId), getPartnerLoyaltyOfferOptions(partnerId), getPartnerLoyaltySources(partnerId)]);
    if (workspace.id !== partnerId || workspace.status !== "active") return { state: "forbidden" };
    return { state: "ready", partnerId, businessName: workspace.name,
      canEdit: active.some(a => a.partner_id === partnerId && ["owner", "manager"].includes(a.role)),
      businesses, hasMoreBusinesses: access.hasMore, items: programs.items, offerOptions: options.items, sources: sources.items };
  } catch (error) { return { state: error instanceof MerchantLoyaltyError ? error.code : "unavailable" }; }
}
