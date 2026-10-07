import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PartnerLoyalty } from "@/components/rewards/loyalty/PartnerLoyalty";
import { getPartnerLoyaltyDashboard } from "@/lib/rewards/merchant-loyalty-partner";
import { PARTNER_LOYALTY_PATH } from "@/lib/rewards/merchant-loyalty-contract";
import "@/components/rewards/loyalty/merchant-loyalty.css";
import { partnerPortalHref, partnerSignInHref } from "../navigation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Merchant loyalty", robots: { index: false, follow: false } };
export default async function PartnerLoyaltyPage({ searchParams }: { searchParams: Promise<{ partner?: string | string[] }> }) {
  const query = await searchParams;
  const result = await getPartnerLoyaltyDashboard(query.partner);
  if (result.state === "authentication") redirect(partnerSignInHref(PARTNER_LOYALTY_PATH, query.partner));
  return <PartnerLoyalty result={result} newProgramId={randomUUID()} recoveryHref={partnerPortalHref(PARTNER_LOYALTY_PATH, query.partner)} />;
}
