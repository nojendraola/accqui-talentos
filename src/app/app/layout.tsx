import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { RewardsShell } from "@/components/rewards/RewardsShell";
import { getOwnProfile } from "@/lib/account/profile";
import { currentBrowserIdentity } from "@/lib/auth/current-browser-identity";
import { memberPointsBalance } from "@/lib/events/reservations";
import { isVisitCheckInEnabled } from "@/lib/rewards/gateway";
import { isEventsSurfaceEnabled } from "@/lib/events/preview-fixtures";
import { getRewardsViewModel } from "@/lib/rewards/view-model";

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
        showJourneys={isVisitCheckInEnabled()}
        showEvents={isEventsSurfaceEnabled()}
      >
        {children}
      </RewardsShell>
    );
  }
  // Main's provider-neutral identity and profile reads, kept as-is.
  const current = await currentBrowserIdentity();
  if (!current.ok) redirect("/auth/signin?next=/app");
  const profile = await getOwnProfile(current.identity.userId);
  const displayName = profile.ok
    ? profile.profile.fullName?.trim() || profile.profile.email.split("@")[0] || "Member"
    : "Member";
  // A SIGNED-IN member sees the authoritative Rewards balance (WEB-01), or "—"
  // when it cannot be read. Never a sample figure.
  const rewards = await getRewardsViewModel();
  return <RewardsShell displayName={displayName} availablePoints={rewards.mode === "unavailable" ? null : rewards.balance.available} showJourneys={isVisitCheckInEnabled()} showEvents={isEventsSurfaceEnabled()}>{children}</RewardsShell>;
}
