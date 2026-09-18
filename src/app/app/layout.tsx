import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { RewardsShell } from "@/components/rewards/RewardsShell";
import { currentBrowserIdentity } from "@/lib/auth/current-browser-identity";
import { getRewardsViewModel } from "@/lib/rewards/view-model";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { default: "Rewards", template: "%s · Accqui Rewards" },
  robots: { index: false, follow: false },
};

export default async function RewardsLayout({ children }: { children: React.ReactNode }) {
  if (process.env.NODE_ENV !== "production" && process.env.ACCQUI_REWARDS_DESIGN_PREVIEW === "true") {
    return <RewardsShell displayName="Ola" availablePoints={2_470}>{children}</RewardsShell>;
  }
  const current = await currentBrowserIdentity();
  if (!current.ok) redirect("/auth/signin?next=/app");
  const { data: profile } = await supabaseAdmin()
    .from("profiles")
    .select("full_name, email")
    .eq("id", current.identity.userId)
    .maybeSingle();
  const displayName = profile?.full_name?.trim() || profile?.email?.split("@")[0] || "Member";
  const rewards = await getRewardsViewModel();
  return <RewardsShell displayName={displayName} availablePoints={rewards.mode === "unavailable" ? null : rewards.balance.available}>{children}</RewardsShell>;
}
