import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { RewardsShell } from "@/components/rewards/RewardsShell";
import { memberPointsBalance } from "@/lib/events/reservations";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { default: "Rewards", template: "%s · Accqui Rewards" },
  robots: { index: false, follow: false },
};

export default async function RewardsLayout({ children }: { children: React.ReactNode }) {
  if (process.env.NODE_ENV !== "production" && process.env.ACCQUI_REWARDS_DESIGN_PREVIEW === "true") {
    // With the Events booking service connected, the header shows the SAME
    // authoritative available balance as the booking screens, or "—" if it
    // cannot be read. Only with no service configured does the invented
    // design-preview figure appear, and then it is labelled "Sample".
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
  // No authoritative Rewards read exists on this branch for signed-in members
  // (main's WEB-01 view model provides it). Showing nothing is honest; showing
  // a sample figure to a real member is not.
  return <RewardsShell displayName={displayName} availablePoints={null}>{children}</RewardsShell>;
}
