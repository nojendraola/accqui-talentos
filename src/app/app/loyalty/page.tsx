import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { MemberLoyalty, LoyaltyUnavailable } from "@/components/rewards/loyalty/MemberLoyalty";
import { RenterClubMembership } from "@/components/rewards/RenterClubPages";
import { getRewardsViewModel } from "@/lib/rewards/view-model";
import { MEMBER_LOYALTY_PATH, isMerchantLoyaltyEnabled } from "@/lib/rewards/merchant-loyalty-contract";
import { getMemberLoyaltyPrograms, MerchantLoyaltyError } from "@/lib/rewards/merchant-loyalty-transport";
import "@/components/rewards/renter-club.css";
import "@/components/rewards/loyalty/merchant-loyalty.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Merchant loyalty", robots: { index: false, follow: false } };
async function loadLoyalty() {
  const data = await getMemberLoyaltyPrograms();
  const rewards = await getRewardsViewModel().catch(() => null);
  return { data, rewards, serverNow: Date.now() };
}
export default async function LoyaltyPage() {
  if (!isMerchantLoyaltyEnabled()) return <LoyaltyUnavailable code="disabled" />;
  let loaded;
  try { loaded = await loadLoyalty(); }
  catch (error) {
    const code = error instanceof MerchantLoyaltyError ? error.code : "unavailable";
    if (code === "authentication") redirect(`/auth/signin?reauth=1&next=${encodeURIComponent(MEMBER_LOYALTY_PATH)}`);
    return <LoyaltyUnavailable code={code} />;
  }
  // Reuse the actual Club card only with its existing authoritative profile/balance/status reads.
  const { data, rewards, serverNow } = loaded;
  return <>{rewards && data.rentVerified ? <RenterClubMembership rewards={rewards} /> : null}<MemberLoyalty data={data} serverNow={serverNow} /></>;
}
