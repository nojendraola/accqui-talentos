import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { EventsAtmosphere } from "@/components/events/EventsAtmosphere";
import { PublicEventsNav } from "@/components/events/PublicEventsNav";
import { Logo } from "@/components/ui/Logo";
import { isEventsSurfaceEnabled } from "@/lib/events/preview-fixtures";
import "@/app/designs/events.css";

export const metadata: Metadata = {
  title: { default: "Events", template: "%s · Accqui Events" },
  description:
    "Find events near you and book direct with Accqui. Clear ticket prices and no booking fee.",
};

export const dynamic = "force-dynamic";

export default function PublicEventsLayout({ children }: { children: React.ReactNode }) {
  if (!isEventsSurfaceEnabled()) notFound();

  return (
    <div className="dsgn-play ev-journey ev-public">
      <a href="#main" className="play-skip">Skip to content</a>
      <EventsAtmosphere />
      <PublicEventsNav />
      <main id="main" tabIndex={-1}>
        {children}
      </main>
      <footer className="ev-public-footer">
        <Logo variant="wordmark" size="sm" href="/" ariaLabel="Accqui home" />
        <p>Good nights out. Clear prices. No booking fee.</p>
        <div>
          <Link href="/support">Support</Link>
          <Link href="/terms">Terms</Link>
          <Link href="/privacy">Privacy</Link>
        </div>
      </footer>
    </div>
  );
}
