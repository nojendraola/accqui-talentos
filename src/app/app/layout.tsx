import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { RewardsShell } from "@/components/rewards/RewardsShell";
import { currentBrowserIdentity } from "@/lib/auth/current-browser-identity";
import { memberPointsBalance } from "@/lib/events/reservations";
import {
  getRewardsMemberProfile,
  isVisitCheckInEnabled,
} from "@/lib/rewards/gateway";
import { getRewardsViewModel } from "@/lib/rewards/view-model";
import { isRenterClubEnabled } from "@/lib/rewards/renter-club-contract";
import { isMemberConsentFlowEnabled, memberConsentReturnPath } from "@/lib/rewards/consent-flow";

/** Validate the bounded proxy-owned navigation hint; it never grants access. */
async function signedOutPreferencesPath(): Promise<string> {
  try {
    const path = (await headers()).get("x-accqui-member-preferences-path");
    if (path === "/app/preferences") return path;
    if (!path || path.length > 4096) return "/app";
    const url = new URL(path, "https://rewards.example.test");
    if (url.pathname !== "/app/preferences" || url.searchParams.getAll("next").length !== 1) return "/app";
    const next = memberConsentReturnPath(url.searchParams.get("next"));
    const expected = `/app/preferences?mode=onboarding&next=${encodeURIComponent(next)}`;
    // Equality rejects alternate origins, extra fields, fragments, duplicate
    // modes, encodings and unsafe destinations rather than trusting a prefix.
    return path === expected ? expected : "/app";
  } catch { return "/app"; }
}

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
        showLocalOffers={isRenterClubEnabled()}
        showReferrals={process.env.REWARDS_REFERRAL_ATTRIBUTION_ENABLED === "true"}
        showLoyalty={process.env.REWARDS_MERCHANT_LOYALTY_ENABLED === "true"}
        showPreferences={isMemberConsentFlowEnabled()}
      >
        {children}
      </RewardsShell>
    );
  }
  // Rewards authenticates only with its Identity Platform session. Its member
  // label is resolved through the Rewards API/Cloud SQL boundary below; the
  // Careers `profiles` table is intentionally not part of this product.
  const current = await currentBrowserIdentity();
  if (!current.ok) {
    if (isMemberConsentFlowEnabled()) {
      const path = await signedOutPreferencesPath();
      if (path !== "/app") redirect(`/auth/signin?next=${encodeURIComponent(path)}`);
    }
    redirect("/auth/signin?next=/app");
  }
  // Both reads share the cached Cloud SQL-backed balance request. A SIGNED-IN
  // member sees the authoritative balance (WEB-01), or "—" when it cannot be
  // read. Never a sample figure.
  const [profile, rewards] = await Promise.allSettled([
    getRewardsMemberProfile(current.identity),
    getRewardsViewModel(),
  ]);
  // A read outage is unknown, not a fabricated name/balance or a whole-page
  // crash. Authenticated children enforce their own API access independently.
  return <RewardsShell displayName={profile.status === "fulfilled" ? profile.value.displayName : "Member"} availablePoints={rewards.status === "fulfilled" && rewards.value.mode === "live" ? rewards.value.balance.available : null} showJourneys={isVisitCheckInEnabled()} showLocalOffers={isRenterClubEnabled()} showReferrals={process.env.REWARDS_REFERRAL_ATTRIBUTION_ENABLED === "true"} showLoyalty={process.env.REWARDS_MERCHANT_LOYALTY_ENABLED === "true"} showPreferences={isMemberConsentFlowEnabled()}>{children}</RewardsShell>;
}
