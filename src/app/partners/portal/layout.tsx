import type { Metadata } from "next";
import { PartnerPortalNav } from "@/components/rewards/PartnerPortalNav";
import { redirect } from "next/navigation";
import { currentBrowserIdentity } from "@/lib/auth/current-browser-identity";
import { Logo } from "@/components/ui/Logo";
import { Archivo } from "next/font/google";

const archivo = Archivo({ subsets: ["latin"], display: "swap", variable: "--font-accqui-partner" });

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: { default: "Partner portal", template: "%s · Accqui Partner" }, robots: { index: false, follow: false } };

const links = [
  ["/partners/portal", "Overview"],
  ["/partners/portal/business", "Business profile"],
  ["/partners/portal/offers", "Offers"],
  ["/partners/portal/locations", "Locations"],
  ["/partners/portal/validate", "Validate reward"],
  ["/partners/portal/support", "Support"],
];

export default async function PartnerPortalLayout({ children }: { children: React.ReactNode }) {
  if (process.env.NODE_ENV !== "production" && process.env.ACCQUI_REWARDS_DESIGN_PREVIEW === "true") {
    return <PartnerPortalFrame preview>{children}</PartnerPortalFrame>;
  }
  const current = await currentBrowserIdentity();
  if (!current.ok) redirect("/auth/signin?next=/partners/portal");
  // Pages independently verify identity and expose only the user's own assignments.
  return <PartnerPortalFrame>{children}</PartnerPortalFrame>;
}

function PartnerPortalFrame({ children, preview = false }: { children: React.ReactNode; preview?: boolean }) {
  return <div className={`partner-portal partner-portal--accqui ${archivo.variable}`}>
    <header className="partner-portal__top"><Logo variant="wordmark" size="md" href="/partners" ariaLabel="Accqui partner home" /><div><span>{preview ? "Green Room Kitchen · Design preview" : "Secure partner workspace"}</span><form action="/auth/signout" method="post"><button type="submit">Sign out</button></form></div></header>
    <div className="partner-portal__body"><PartnerPortalNav links={links} /><main className="partner-portal__content">{children}</main></div>
  </div>;
}
