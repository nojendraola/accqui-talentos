import type { Metadata } from "next";
import Link from "next/link";
import { MapPin, RefreshCw } from "lucide-react";
import { PublicCatalogueBrowser } from "@/components/rewards/PublicCatalogueBrowser";
import { listPublicPartners } from "@/lib/rewards/public-catalogue";

// Partner publication and offer validity are operational data. Rendering on
// every request prevents a build-time empty catalogue from remaining cached
// after a partner is published or an offer reaches its start date.
export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: "Discover local rewards",
  description: "Browse published Accqui partners and active local offers. Join free to earn points from verified rent and use a reward.",
  alternates: { canonical: "/discover" },
  openGraph: {
    title: "Discover local rewards · Accqui",
    description: "Explore participating local businesses and their currently available Accqui Rewards offers.",
    url: "/discover",
  },
};

export default async function PublicCataloguePage() {
  const result = await listPublicPartners();
  return (
    <>
      <section className="public-catalogue-hero">
        <span>Local discovery</span>
        <h1>Find your next favourite place.</h1>
        <p>Browse participating local businesses and see every available offer before you sign in. Join free when you are ready to earn or spend Accqui Points.</p>
      </section>
      <div className="public-catalogue-content">
        {result.state === "ready" ? <PublicCatalogueBrowser partners={result.partners} /> : null}
        {result.state === "empty" ? (
          <section className="public-catalogue-state" aria-labelledby="empty-title">
            <MapPin size={25} aria-hidden />
            <h2 id="empty-title">Local partners are on the way</h2>
            <p>Approved businesses and their active offers will appear here as soon as they are published.</p>
            <Link href="/auth/signup?next=/app">Join free while you wait</Link>
          </section>
        ) : null}
        {result.state === "unavailable" ? (
          <section className="public-catalogue-state" aria-labelledby="unavailable-title">
            <RefreshCw size={25} aria-hidden />
            <h2 id="unavailable-title">Partner discovery is temporarily unavailable</h2>
            <p>We cannot safely load the public catalogue right now. No private partner information has been shown. Please try again shortly.</p>
            <Link href="/discover">Try again</Link>
          </section>
        ) : null}
      </div>
    </>
  );
}
