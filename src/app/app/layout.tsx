import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { RewardsShell } from "@/components/rewards/RewardsShell";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { default: "Rewards", template: "%s · Accqui Rewards" },
  robots: { index: false, follow: false },
};

export default async function RewardsLayout({ children }: { children: React.ReactNode }) {
  if (process.env.NODE_ENV !== "production" && process.env.ACCQUI_REWARDS_DESIGN_PREVIEW === "true") {
    return <RewardsShell displayName="Ola">{children}</RewardsShell>;
  }
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth/signin?next=/app");
  const { data: profile } = await supabase.from("profiles").select("full_name").eq("id", user.id).maybeSingle();
  const displayName = profile?.full_name?.trim() || user.email?.split("@")[0] || "Member";
  return <RewardsShell displayName={displayName}>{children}</RewardsShell>;
}
