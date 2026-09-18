import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { RewardsShell } from "@/components/rewards/RewardsShell";
import { memberPointsBalance } from "@/lib/events/reservations";
import { getRewardsViewModel } from "@/lib/rewards/view-model";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { default: "Rewards", template: "%s · Accqui Rewards" },
  robots: { index: false, follow: false },
};

export default async function RewardsLayout({ children }: { children: React.ReactNode }) {
  if (process.env.NODE_ENV !== "production" && process.env.ACCQUI_REWARDS_DESIGN_PREVIEW === "true") {
    // DESIGN PREVIEW ONLY (development). With the Events booking service
    // connected, the header shows the SAME authoritative available balance as
    // the booking screens, or "—" if it cannot be read. Only with no service
    // configured does the invented figure appear, and then it says "Sample".
    const points = await memberPointsBalance();
    return (
      <RewardsShell
        displayName="Ola"
        availablePoints={points.mode === "unavailable" ? null : points.available}
        pointsLabel={points.mode === "sample" ? "Sample" : "Available"}
      >
        {children}
      </RewardsShell>
    );
  }
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth/signin?next=/app");
  const { data: profile } = await supabase.from("profiles").select("full_name").eq("id", user.id).maybeSingle();
  const displayName = profile?.full_name?.trim() || user.email?.split("@")[0] || "Member";
  // A SIGNED-IN member sees the authoritative Rewards balance (WEB-01), or "—"
  // when it cannot be read. Never a sample figure.
  const rewards = await getRewardsViewModel();
  return <RewardsShell displayName={displayName} availablePoints={rewards.mode === "unavailable" ? null : rewards.balance.available}>{children}</RewardsShell>;
}
