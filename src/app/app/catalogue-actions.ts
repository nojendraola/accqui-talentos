"use server";

import { prepareRecentViewWrite } from "@/lib/rewards/gateway";

/** Reuse the verified member transport; no identity or catalogue data is returned. */
export async function recordPartnerRecentView(partnerId: string): Promise<void> {
  const write = await prepareRecentViewWrite(partnerId);
  await write();
}
