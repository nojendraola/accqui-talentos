// Accqui event administration. DEVELOPMENT PREVIEW ONLY.
//
// ── WHY THIS IS NOT UNDER /staff/events ────────────────────────────────────
// Two different authorities exist, and they are not the same permission:
//
//   * EVENT STAFF — a per-event grant to work a door: prepare a scanner pack,
//     activate a phone, resolve an admission conflict. The service reaches it
//     at `/v1/event-staff/...` with a per-event role check. Those screens live
//     at `/staff/events` (accqui-talentos PR #50, the offline scanner).
//
//   * EVENT ADMINISTRATION — an `accqui`-scope permission to create an event,
//     set the price floor Accqui sells against, and change the allocation
//     Accqui paid for. The service reaches it at `/v1/staff/...`.
//
// `services/events-ticketing/src/authorization.js` is explicit that the second
// is never implied by a partner or per-event claim. Putting both surfaces on
// one route would say the opposite in the one place a reader looks first, so
// this subtree is its own.
//
// ── FAIL CLOSED ────────────────────────────────────────────────────────────
// Three independent conditions, checked HERE and again by the service on every
// request: the Events preview guard, EVENTS_DEV_STAFF_ADMIN="true", and a
// configured staff token. Missing any of them, this subtree does not exist.
// In production the website guard refuses, AND the service's production
// authorizer throws on every request, AND its development authorizer cannot be
// constructed at all. Production staff access stays fail-closed: this increment
// adds no production path and removes none of the refusals.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FlaskConical } from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { administrationActor, administrationAvailable } from "@/lib/events/administration/server";
import { artworkStoreAvailable } from "@/lib/events/administration/artwork";
import "@/app/designs/events.css";

export const metadata: Metadata = {
  title: { default: "Event administration", template: "%s · Accqui event administration" },
  robots: { index: false, follow: false },
};

// Every page in this subtree is rendered per request, never prerendered.
//
// Not a performance choice. `administrationAvailable()` reads the environment,
// and a page prerendered at BUILD time would bake in the answer the build
// machine gave — which is "unavailable", so the create form would ship as a
// permanent 404 that no runtime configuration could switch on. Caught by
// reading the build output, where the form was listed as static.
export const dynamic = "force-dynamic";

export default function EventAdministrationLayout({ children }: { children: React.ReactNode }) {
  if (!administrationAvailable()) notFound();

  return (
    <div className="ev-journey ev-admin">
      <header className="ev-header">
        <div className="ev-header__brand">
          <Logo variant="wordmark" size="sm" href="/app" ariaLabel="Accqui home" />
        </div>
        <nav className="ev-header__nav" aria-label="Event administration">
          <Link href="/staff/event-administration">Events</Link>
          <Link href="/staff/event-administration/new">New event</Link>
        </nav>
      </header>

      <div className="ev-demo-banner" role="note">
        <FlaskConical size={17} aria-hidden />
        <div>
          <strong>Development preview — event administration</strong>
          Changes here are real writes to the Events booking service and its PostgreSQL
          database, audited against the development identity <b>{administrationActor()}</b>.
          That identity is <b>not verified</b>: it is a shared token chosen by this
          preview&rsquo;s server configuration, not a person signing in. Real staff identity is
          a separate piece of work, and production administration <b>refuses every request</b>.
          {artworkStoreAvailable() ? (
            <> Artwork is stored by a <b>development stand-in</b> on this machine, not in Cloud
              Storage.</>
          ) : (
            <> Artwork upload is switched off on this preview.</>
          )}
        </div>
      </div>

      {children}
    </div>
  );
}
