import { productHome, type ProductSurface } from "@/lib/product-surface";
import { navigationPathInFamily } from "./navigation-return";

/** Presentation only: this never selects an identity provider or tenant. */
export function authShellContext(surface: ProductSurface, nextPath: string) {
  const careers = surface === "careers" || (surface === "main" && (navigationPathInFamily(nextPath, "/portal")
    || (navigationPathInFamily(nextPath, "/admin") && !navigationPathInFamily(nextPath, "/admin/rewards"))));
  if (careers) return {
    home: "/careers", homeLabel: "Accqui Careers", eyebrow: "Your career at Accqui",
    title: "Your next step.", emphasis: "More possibilities.",
    description: "Follow your application, prepare for interviews and manage your Careers account in one place.",
    cardLabel: "APPLICANT", cardSmall: "Your application", cardTitle: "Stay up to date",
    sideLabel: "YOUR NEXT STEP", sideTitle: "A", sideDescription: "Careers workspace", sideSmall: "Applications and interviews",
    note: "Your Careers account keeps your application journey together.", kicker: "Your Accqui Careers account", rewards: false,
  };
  const business = navigationPathInFamily(nextPath, "/partners/portal");
  const admin = navigationPathInFamily(nextPath, "/admin/rewards");
  if (business || admin) return {
    home: business ? "/partners" : productHome(surface), homeLabel: business ? "Accqui Partners" : "Accqui Rent Rewards",
    eyebrow: business ? "Your business workspace" : "Rewards administration",
    title: business ? "Your business." : "Your workspace.", emphasis: "Connected to Accqui.",
    description: business ? "Manage your business profile, offers and locations through your authorised partner workspace." : "Review Rewards activity and manage approved operations through your authorised admin workspace.",
    cardLabel: business ? "PARTNER" : "ADMIN", cardSmall: "Workspace access", cardTitle: "Secure sign-in",
    sideLabel: business ? "BUSINESS TOOLS" : "REWARDS TOOLS", sideTitle: "A", sideDescription: "Accqui workspace", sideSmall: "Access depends on your role",
    note: "Workspace access is checked separately after sign-in.", kicker: "Your Accqui workspace account", rewards: false,
  };
  const events = surface === "main" && navigationPathInFamily(nextPath, "/app/events");
  return {
    home: events ? "/events" : productHome(surface), homeLabel: events ? "Accqui Events" : surface === "rewards" ? "Accqui Rent Rewards" : "Accqui",
    eyebrow: "Rent rewards + events", title: "Your rent.", emphasis: "More possibilities.",
    description: "Earn points on eligible rent, use them with local partners and put them towards event tickets—with £0 Accqui booking fees.",
    cardLabel: "MEMBER", cardSmall: "Rent status", cardTitle: "Points confirmed",
    sideLabel: "EVENT BOOKING", sideTitle: "0", sideDescription: "Accqui booking fee", sideSmall: "Ticket price still applies",
    note: "Points are for eligible rewards and tickets, not cash withdrawal.", kicker: "Your Accqui account", rewards: true,
  };
}
