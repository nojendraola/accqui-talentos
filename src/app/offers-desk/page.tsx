import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { randomUUID } from "node:crypto";
import { REWARDS_OFFERS_DESK_URL } from "@/lib/admin/nav";
import { Logo } from "@/components/ui/Logo";
import { authorizeOffersDesk } from "@/lib/offers-desk/access";
import { DESK_OFFERS } from "@/lib/offers-desk/catalogue";
import { findShowcasePartner, inkFor } from "@/lib/rewards/partner-showcase";
import { deskOverview, listDeskStaff, listRecipients, type DeskStaff, type RecipientRow } from "@/lib/offers-desk/repository";
import { OffersDesk, type DeskOfferView } from "./OffersDesk";
import "./offers-desk.css";
import { productHome, productSurface } from "@/lib/product-surface";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Offers desk", robots: { index: false, follow: false } };

function Shell({ children, role }: { children: React.ReactNode; role?: string }) {
  return <main className="marketplace offers-desk">
    <header className="desk-top">
      <Logo variant="wordmark" size="md" href={productHome(productSurface())} ariaLabel="Accqui home" />
      <div><strong>Offers desk</strong>{role ? <span className="desk-role">{role === "desk" ? "Desk staff" : role === "super_admin" ? "Super admin" : "Admin"}</span> : null}</div>
      {role && role !== "desk" ? <Link href={productSurface() === "rewards" ? "/admin/rewards" : "/admin"}>Back to admin</Link> : <span />}
    </header>
    {children}
  </main>;
}

export default async function OffersDeskPage() {
  if (productSurface() !== "rewards") redirect(REWARDS_OFFERS_DESK_URL);

  const auth = await authorizeOffersDesk();
  if (!auth.ok && auth.status === 401) redirect("/auth/signin?reauth=1&next=/offers-desk");
  if (!auth.ok && auth.status === 503) {
    return <Shell><section className="desk-card desk-empty"><h1>The desk could not load</h1><p>Nothing has been lost. Please refresh in a moment; if it keeps happening, tell an Accqui admin.</p></section></Shell>;
  }
  if (!auth.ok) {
    return <Shell><section className="desk-card desk-empty"><h1>No access to the offers desk</h1><p>Ask an Accqui super admin to give your account desk access.</p></section></Shell>;
  }

  let overview: Awaited<ReturnType<typeof deskOverview>>;
  let people: RecipientRow[];
  let staff: DeskStaff[] = [];
  try {
    [overview, people, staff] = await Promise.all([
      deskOverview(),
      listRecipients(),
      auth.ctx.role === "super_admin" ? listDeskStaff() : Promise.resolve([]),
    ]);
  } catch {
    return <Shell role={auth.ctx.role}><section className="desk-card desk-empty"><h1>The desk could not load</h1><p>Nothing has been lost. Please refresh in a moment; if it keeps happening, tell an Accqui admin.</p></section></Shell>;
  }

  const offers: DeskOfferView[] = DESK_OFFERS.map((offer) => {
    const tint = findShowcasePartner(offer.partnerId)?.tint ?? "#0f111e";
    return {
      key: offer.key,
      partnerId: offer.partnerId,
      partnerName: offer.partnerName,
      title: offer.title,
      terms: offer.terms,
      ...(offer.limit ? { limit: offer.limit } : {}),
      issued: overview.counts.get(offer.key) ?? 0,
      tint,
      ink: inkFor(tint),
    };
  });

  return <Shell role={auth.ctx.role}>
    <OffersDesk offers={offers} people={people} staff={staff} stats={overview.stats} role={auth.ctx.role} submissionKey={randomUUID()} />
  </Shell>;
}
