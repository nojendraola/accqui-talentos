import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, CalendarDays, Clock3, MapPin, ShieldCheck } from "lucide-react";
import { notFound } from "next/navigation";
import { PublicPartnerLogo } from "@/components/rewards/PublicPartnerLogo";
import { getPublicPartner } from "@/lib/rewards/public-catalogue";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type Props = { params: Promise<{ partnerId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { partnerId } = await params;
  const result = await getPublicPartner(partnerId);
  if (result.state !== "ready") return { title: "Partner rewards", robots: { index: false, follow: false } };
  return {
    title: `${result.partner.name} rewards`,
    description: `See published Accqui Rewards offers and public location details for ${result.partner.name}.`,
    alternates: { canonical: `/discover/${result.partner.id}` },
    openGraph: {
      title: `${result.partner.name} rewards · Accqui`,
      description: result.partner.description,
      url: `/discover/${result.partner.id}`,
    },
  };
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

function displayDate(value: string): string {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" }).format(new Date(`${value}T12:00:00Z`));
}

export default async function PublicPartnerPage({ params }: Props) {
  const { partnerId } = await params;
  const result = await getPublicPartner(partnerId);
  if (result.state === "not_found") notFound();
  if (result.state === "unavailable") {
    return (
      <div className="public-catalogue-content public-catalogue-content--detail">
        <Link className="public-catalogue-back" href="/discover"><ArrowLeft size={16} aria-hidden />All partners</Link>
        <section className="public-catalogue-state" aria-labelledby="partner-unavailable-title">
          <h1 id="partner-unavailable-title">This partner page is temporarily unavailable</h1>
          <p>We cannot safely load its published details right now. Please return to the catalogue and try again shortly.</p>
          <Link href="/discover">Back to partners</Link>
        </section>
      </div>
    );
  }

  const { partner } = result;
  return (
    <div className="public-catalogue-content public-catalogue-content--detail">
      <Link className="public-catalogue-back" href="/discover"><ArrowLeft size={16} aria-hidden />All partners</Link>
      <section className="public-partner-hero" style={{ "--partner-tint": partner.tint } as React.CSSProperties}>
        <PublicPartnerLogo partner={partner} large />
        <div><span>{partner.category}</span><h1>{partner.name}</h1><p>{partner.description}</p></div>
      </section>

      <section className="public-partner-section" aria-labelledby="offers-title">
        <div className="public-partner-section__head"><span>Available now</span><h2 id="offers-title">Offers at {partner.name}</h2></div>
        {partner.offers.length ? (
          <div className="public-offer-grid">
            {partner.offers.map((offer) => (
              <article key={offer.id}>
                <span>{offer.discountPercent ? `${offer.discountPercent}% off` : offer.pointsCost ? `${offer.pointsCost.toLocaleString("en-GB")} points` : "Member offer"}</span>
                <h3>{offer.title}</h3>
                <p>{offer.description}</p>
                <dl>
                  <div><dt><CalendarDays size={15} aria-hidden />Available until</dt><dd>{displayDate(offer.validTo)}</dd></div>
                  {offer.pointsCost ? <div><dt><ShieldCheck size={15} aria-hidden />Points cost</dt><dd>{offer.pointsCost.toLocaleString("en-GB")} points</dd></div> : null}
                </dl>
                <details><summary>Offer terms</summary><p>{offer.terms}</p></details>
                <Link href={`/auth/signin?next=${encodeURIComponent(`/app/offer/${offer.id}`)}`}>Sign in to use this offer</Link>
              </article>
            ))}
          </div>
        ) : <div className="public-catalogue-state"><h3>No active offers right now</h3><p>Check back soon for newly published rewards.</p></div>}
      </section>

      <section className="public-partner-section" aria-labelledby="locations-title">
        <div className="public-partner-section__head"><span>Visit</span><h2 id="locations-title">Locations and opening hours</h2></div>
        {partner.locations.length ? (
          <div className="public-location-grid">
            {partner.locations.map((location) => (
              <article key={location.id}>
                <MapPin size={20} aria-hidden /><div><h3>{location.name}</h3><address>{location.address}<br />{location.postcode}</address></div>
                {location.openingHours.length ? <details><summary><Clock3 size={15} aria-hidden />Opening hours</summary><ul>{location.openingHours.map((hours) => <li key={`${hours.day}-${hours.opens}-${hours.closes}`}>{DAYS[hours.day]}: {hours.opens}–{hours.closes}</li>)}</ul></details> : <p>Opening hours are being confirmed.</p>}
              </article>
            ))}
          </div>
        ) : <div className="public-catalogue-state"><h3>Location details are being confirmed</h3><p>This partner will appear here only with an approved public location.</p></div>}
      </section>

      <aside className="public-partner-join" aria-labelledby="join-title">
        <div><span>Accqui Rent Rewards</span><h2 id="join-title">Earn points from verified rent, then use them locally.</h2><p>Joining, earning and using Accqui Points is free for renters.</p></div>
        <Link href="/auth/signup?next=/app">Join free</Link>
      </aside>
    </div>
  );
}
