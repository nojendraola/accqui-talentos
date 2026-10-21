import type { Metadata } from "next";
import { PartnerPortalNav } from "@/components/rewards/PartnerPortalNav";
import { redirect } from "next/navigation";
import { currentBrowserIdentity } from "@/lib/auth/current-browser-identity";
import { Logo } from "@/components/ui/Logo";
import localFont from "next/font/local";
import { isPartnerReportsEnabled, PARTNER_REPORT_PATH } from "@/lib/rewards/partner-reports";
import { isRenterClubEnabled } from "@/lib/rewards/renter-club-contract";
import { layoutSignInHref } from "@/lib/auth/layout-navigation";

const archivo = localFont({
  "src": "../../fonts/archivo/Archivo-Variable.ttf",
  "variable": "--font-accqui-partner",
  "weight": "100 900",
  "style": "normal",
  "display": "swap",
  "adjustFontFallback": "Arial"
});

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
  if (!current.ok) redirect(await layoutSignInHref("/partners/portal"));
  // Pages independently verify identity and expose only the user's own assignments.
  return <PartnerPortalFrame>{children}</PartnerPortalFrame>;
}

function PartnerPortalFrame({ children, preview = false }: { children: React.ReactNode; preview?: boolean }) {
  // A navigation destination is not data authority: the report and every export
  // independently reauthorize the active business. Keep the new entry default-off.
  const reportLinks = isPartnerReportsEnabled() && isRenterClubEnabled()
    ? [...links.slice(0, -1), [PARTNER_REPORT_PATH, "Reports"], links[links.length - 1]]
    : links;
  const visibleLinks = process.env.REWARDS_MERCHANT_LOYALTY_ENABLED === "true"
    ? [...reportLinks.slice(0, -1), ["/partners/portal/loyalty", "Loyalty"], reportLinks[reportLinks.length - 1]]
    : reportLinks;
  return <div className={`partner-portal partner-portal--accqui ${archivo.variable}`}>
    <header className="partner-portal__top"><Logo variant="wordmark" size="md" href="/partners" ariaLabel="Accqui partner home" /><div><span>{preview ? "Green Room Kitchen · Design preview" : "Secure partner workspace"}</span><form action="/auth/signout" method="post"><button type="submit">Sign out</button></form></div></header>
    <div className="partner-portal__body"><PartnerPortalNav links={visibleLinks} /><main className="partner-portal__content">{children}</main></div>
  </div>;
}
