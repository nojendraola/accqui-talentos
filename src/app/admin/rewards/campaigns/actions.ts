"use server";

import { rewardsCampaignAdmin } from "@/lib/messaging/rewards-campaign-admin";
import type { CampaignAdminState } from "./campaign-contract";

export async function previewRewardsCampaign(form: FormData): Promise<CampaignAdminState> {
  return rewardsCampaignAdmin.preview(form);
}

export async function enqueueRewardsCampaign(previous: unknown, form: FormData): Promise<CampaignAdminState> {
  return rewardsCampaignAdmin.enqueue(previous, form);
}
