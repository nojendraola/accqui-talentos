import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { BadgePoundSterling, MapPin, ShieldCheck, Ticket } from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { isEventsSurfaceEnabled } from "@/lib/events/preview-fixtures";

export const metadata: Metadata = {
  title: "Accqui Rent Rewards — earn points for paying rent",
  description: "Free for renters. Show a rent payment, earn Accqui Points once it is confirmed, and spend them with independent local businesses.",
};

const steps = [
  { icon: BadgePoundSterling, title: "Show one month’s rent", copy: "Add a banking screenshot, receipt or statement. It works whoever you pay—landlord, agency, student halls or a housemate." },
  { icon: ShieldCheck, title: "We confirm it automatically", copy: "Earn 1 point for each whole £1 of verified rent, up to 1,500 points per rent month. Once accepted, the points are ready to spend immediately." },
  { icon: MapPin, title: "Discover places nearby", copy: "Find independent cafés, gyms and shops that take Accqui Points, with the exact cost and terms shown up front." },
  { icon: Ticket, title: "Use a one-time voucher", copy: "Reserve a reward, show the short code at the till, and it’s done. Unused vouchers return your points automatically." },
];

export default async function RentRewardsLanding() {
  await connection();
  const eventsEnabled = isEventsSurfaceEnabled();

  return (
    <div className="dsgn-play partner-public renter-landing">
      <a href="#main" className="play-skip">Skip to content</a>
      <nav className="partner-public__nav" aria-label="Accqui Rent Rewards">
        <Logo variant="wordmark" size="md" href="/" ariaLabel="Accqui home" />
        <div><Link href="/discover">Discover</Link>{eventsEnabled && <Link href="/events">Events</Link>}<Link href="/partners">For businesses</Link><Link href="#how">How it works</Link><Link href="/auth/signin?next=/app">Sign in</Link><Link className="partner-public__cta" href="/auth/signup?next=/app">Join free</Link></div>
      </nav>
      <main id="main" tabIndex={-1}>
        <section className="partner-public__hero renter-landing__hero">
          <div className="partner-public__hero-copy">
            <span>Accqui Rent Rewards</span>
            <h1>Your rent, finally rewarded.</h1>
            <p>Free for every renter in England. Show that you paid your rent, earn up to 1,500 Accqui Points per rent month and 3,000 points during the launch pilot, then spend confirmed points immediately with independent local businesses.</p>
            <div className="partner-public__hero-actions"><Link href="/auth/signup?next=/app">Create a free account</Link><Link href="/auth/signin?next=/app">I already have an account</Link></div>
          </div>
        </section>
        <div className="partner-public__band">No card, no bank connection and no landlord involvement needed.</div>
        <section className="partner-public__section" id="how">
          <div className="partner-public__section-head"><span>How it works</span><h2>Four simple steps.</h2></div>
          <div className="partner-public__model">
            {steps.map(({ icon: Icon, title, copy }, index) => (
              <article key={title}><span>{String(index + 1).padStart(2, "0")}</span><Icon size={22} aria-hidden /><h3>{title}</h3><p>{copy}</p></article>
            ))}
          </div>
        </section>
        <section className="partner-public__section">
          <div className="partner-public__section-head"><span>Clear by design</span><h2>What you can count on.</h2></div>
          <ul className="renter-landing__promises">
            <li><strong>Always free.</strong> You never pay to join, earn or use points.</li>
            <li><strong>Nothing promised early.</strong> Your balance only changes after a payment is confirmed or a voucher is used.</li>
            <li><strong>Every point accounted for.</strong> Your points activity shows each earning, voucher and correction.</li>
            <li><strong>Your data, your choice.</strong> Rent documents are deleted 12 months after the check, or straight away if you delete your account.</li>
          </ul>
        </section>
        <section className="partner-public__close"><h2>Start earning from your next rent payment.</h2><p>It takes about two minutes to join.</p><Link href="/auth/signup?next=/app">Join Accqui Rent Rewards</Link></section>
      </main>
      <footer className="renter-landing__footer"><Link href="/">Home</Link><Link href="/discover">Discover</Link>{eventsEnabled && <Link href="/events">Events</Link>}<Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><Link href="/support">Support</Link><Link href="/partners">For businesses</Link></footer>
    </div>
  );
}
