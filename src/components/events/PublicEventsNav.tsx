import Link from "next/link";
import { CalendarDays, Ticket } from "lucide-react";
import { Logo } from "@/components/ui/Logo";

export function PublicEventsNav() {
  return (
    <header className="ev-public-nav">
      <Logo
        variant="wordmark"
        size="sm"
        href="/"
        ariaLabel="Accqui home"
      />
      <nav className="ev-public-nav__links" aria-label="Events navigation">
        <Link className="is-active" href="/events" aria-current="page">
          <CalendarDays size={15} aria-hidden /> Events
        </Link>
        <Link href="/rent-rewards">Rent Rewards</Link>
        <Link href="/discover">Discover</Link>
        <Link href="/partners">For businesses</Link>
        <Link className="ev-public-nav__tickets" href="/app/events/tickets">
          <Ticket size={15} aria-hidden /> Account tickets
        </Link>
      </nav>
    </header>
  );
}
