// Accqui event administration.
//
// ── WHY THIS IS NOT UNDER /staff/events ────────────────────────────────────
// Two different authorities exist, and they are not the same permission:
//
//   * EVENT STAFF — a per-event grant to work a door: prepare a scanner pack,
//     activate a phone, resolve an admission conflict. The service reaches it
//     at `/v1/event-staff/...` and checks `ticketing.event_staff_grants`. Those
//     screens live at `/staff/events` (accqui-talentos PR #50, the scanner).
//
//   * EVENT ADMINISTRATION — an `accqui`-scope permission to create an event,
//     set the price floor Accqui sells against, and change the allocation
//     Accqui paid for. The service reaches it at `/v1/staff/...` and checks
//     `ticketing.administration_grants`.
//
// `services/events-ticketing/src/authorization.js` is explicit that the second
// is never implied by a partner claim or a per-event grant. The two grant
// tables have disjoint role vocabularies, so neither can be written with the
// other's values.
//
// ── THREE DIFFERENT ANSWERS, NOT ONE ───────────────────────────────────────
//   1. NOT CONFIGURED — administration is not offered here at all: 404, and
//      these pages do not exist.
//   2. NOT SIGNED IN — send them to sign in and come back. Somebody who has
//      simply not signed in has not been refused anything.
//   3. SIGNED IN, NO GRANT — say so plainly. Hiding it behind a 404 would leave
//      an administrator whose grant was revoked guessing.
//
// The screen distinguishing them protects nothing by itself. The SERVICE
// refuses every privileged request independently: it resolves the caller's own
// session through Rewards and then requires an active grant, every time.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { FlaskConical, ShieldCheck, ShieldAlert } from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { ReadRetry } from "@/components/events/staff/ReadRetry";
import {
  AdministrationError, StaffSessionRequired, administrationAccess, administrationMode,
  developmentActor, type AdministrationActor,
} from "@/lib/events/administration/server";
import { artworkStoreAvailable } from "@/lib/events/administration/artwork";
import "@/app/designs/events.css";

export const metadata: Metadata = {
  title: { default: "Event administration", template: "%s · Accqui event administration" },
  robots: { index: false, follow: false },
};

// Every page in this subtree is rendered per request, never prerendered.
//
// Not a performance choice. Every answer below depends on who is asking, and a
// page prerendered at BUILD time would bake in the build machine's answer —
// which is "not configured", so the screens would ship as a permanent 404 no
// runtime configuration could switch on. Caught last increment by reading the
// build output, where the create form was listed as static.
export const dynamic = "force-dynamic";

const SIGN_IN = "/auth/signin?next=%2Fstaff%2Fevent-administration";
// The SERVICE refused a session this browser still holds. Without `reauth=1`
// the sign-in page sees the cookie, decides the person is signed in and sends
// them straight back here, which refuses again: a redirect loop the browser
// ends with "too many redirects" (21 September 2026). My tickets already
// does this for the same reason.
const REAUTH = "/auth/signin?reauth=1&next=%2Fstaff%2Fevent-administration";

export default async function EventAdministrationLayout({ children }: { children: React.ReactNode }) {
  if (administrationMode() === "off") notFound();

  // Ask the service who we are. This is the same identity-then-grant check every
  // privileged request makes, so what the banner says cannot disagree with what
  // the service will allow.
  let actor: AdministrationActor;
  try {
    ({ actor } = await administrationAccess());
  } catch (error) {
    if (error instanceof StaffSessionRequired) redirect(SIGN_IN);
    if (error instanceof AdministrationError) {
      if (error.status === 401) redirect(REAUTH);
      if (error.status === 403) return <NoGrant message={error.message} />;
      if (error.status === 503) return <Unavailable message={error.message} />;
    }
    throw error;
  }

  const development = actor.source === "development";

  return (
    <div className="ev-journey ev-admin">
      <header className="ev-header">
        <div className="ev-header__brand">
          <Logo variant="wordmark" size="sm" href="/app" ariaLabel="Accqui home" />
        </div>
        <nav className="ev-header__nav" aria-label="Event administration">
          <Link href="/staff/event-administration">Events</Link>
          <Link href="/staff/event-administration/new">New event</Link>
          <Link href="/staff/event-administration/access">Access</Link>
        </nav>
      </header>

      {development ? (
        <div className="ev-demo-banner" role="note">
          <FlaskConical size={17} aria-hidden />
          <div>
            <strong>Development preview — a shared token, not a person</strong>
            This preview is configured with a shared development token, so every change is
            attributed to <b>{developmentActor()}</b> and <b>nobody is individually verified</b>.
            The token cannot be used in production: the service refuses to construct its
            authorizer there.
            {artworkStoreAvailable() ? (
              <> Artwork is stored by a <b>development stand-in</b>, not Cloud Storage.</>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="ev-demo-banner ev-demo-banner--verified" role="note">
          <ShieldCheck size={17} aria-hidden />
          <div>
            <strong>Signed in as {actor.ref}</strong>
            You were verified through Accqui sign-in and you hold an Events administration
            grant. Every change below is recorded against you individually.
            {artworkStoreAvailable() ? (
              <> Artwork is stored by a <b>development stand-in</b> on this machine, not Cloud
                Storage.</>
            ) : null}
          </div>
        </div>
      )}

      {children}
    </div>
  );
}

/** Signed in, and not an administrator. Said plainly rather than hidden. */
function NoGrant({ message }: { message: string }) {
  return (
    <div className="ev-journey ev-admin">
      <main className="ev-admin__main">
        <Logo variant="wordmark" size="sm" href="/events" ariaLabel="Accqui Events" />
        <div className="ev-head">
          <span>Accqui event administration</span>
          <h1>You do not have access</h1>
        </div>
        <p className="ev-state ev-state--error" data-testid="no-grant">
          <ShieldAlert size={18} aria-hidden /> {message}
        </p>
        <p className="ev-note">
          Events administration is granted individually. Being an Accqui member, a partner or a
          TalentOS administrator does not include it. If you should have access, ask whoever runs
          the events programme to grant it.
        </p>
        <p className="ev-note">
          <Link href="/app/events">Back to events</Link>
        </p>
      </main>
    </div>
  );
}

/** The identity authority could not be reached. Never phrased as a refusal. */
function Unavailable({ message }: { message: string }) {
  return (
    <div className="ev-journey ev-admin">
      <main className="ev-admin__main">
        <Logo variant="wordmark" size="sm" href="/events" ariaLabel="Accqui Events" />
        <div className="ev-head">
          <span>Accqui event administration</span>
          <h1>Not available just now</h1>
        </div>
        <p className="ev-state ev-state--error" data-testid="identity-unavailable">{message}</p>
        <p className="ev-note">
          This is not a refusal: your sign-in may be perfectly good and unusable only because we
          could not check it. Try again shortly.
        </p>
        <ReadRetry />
        <p className="ev-note"><Link href="/events">Back to events</Link> · <a href="mailto:support@accqui.com">Contact support</a></p>
      </main>
    </div>
  );
}
