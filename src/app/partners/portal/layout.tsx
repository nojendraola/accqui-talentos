import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { Logo } from "@/components/ui/Logo";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: { default: "Partner portal", template: "%s · Accqui Partner" }, robots: { index: false, follow: false } };

const links = [
  ["/partners/portal", "Overview"],
  ["/partners/portal/offers", "Offers"],
  ["/partners/portal/journeys", "Return journeys"],
  ["/partners/portal/validate", "Validate reward"],
  ["/partners/portal/customers", "Customer insights"],
  ["/partners/portal/locations", "Locations"],
  ["/partners/portal/team", "Team access"],
  ["/partners/portal/settlement", "Funding & settlement"],
  ["/partners/portal/support", "Support"],
];

export default async function PartnerPortalLayout({ children }: { children: React.ReactNode }) {
  if (process.env.NODE_ENV !== "production" && process.env.ACCQUI_REWARDS_DESIGN_PREVIEW === "true") {
    return <PartnerPortalFrame>{children}</PartnerPortalFrame>;
  }
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth/signin?next=/partners/portal");
  const { data: profile } = await supabase.from("profiles").select("role, full_name, email").eq("id", user.id).maybeSingle();
  // Until tenant-scoped partner memberships are applied in staging, only an
  // existing Accqui admin may open the partner workspace preview.
  if (!profile || (profile.role !== "admin" && profile.role !== "super_admin")) redirect("/partners");
  return <PartnerPortalFrame>{children}</PartnerPortalFrame>;
}

function PartnerPortalFrame({ children }: { children: React.ReactNode }) {
  return <div className="partner-portal">
    <header className="partner-portal__top"><Logo variant="wordmark" size="md" href="/partners" ariaLabel="Accqui partner home" /><div><span>Green Room Kitchen · Preview access</span><form action="/auth/signout" method="post"><button type="submit">Sign out</button></form></div></header>
    <div className="partner-portal__body"><nav className="partner-portal__nav" aria-label="Partner portal">{links.map(([href, label]) => <Link href={href} key={href}>{label}</Link>)}</nav><main className="partner-portal__content">{children}</main></div>
  </div>;
}
