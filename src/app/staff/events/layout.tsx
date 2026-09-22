// Event staff: offline scanning management.
//
// ── THREE DIFFERENT ANSWERS, NOT ONE ───────────────────────────────────────
//   1. NOT CONFIGURED — scanning is not offered here at all: 404.
//   2. NOT SIGNED IN — send them to sign in. Somebody who has not signed in has
//      not been refused anything.
//   3. SIGNED IN — shown who they are recorded as. Whether they may do anything
//      at a given event is a PER-EVENT grant, checked by the service on every
//      request; this layout never decides it, and the list below shows only the
//      events they actually hold a role on.
//
// The screen protects nothing by itself. Every action re-checks the grant at
// the service, which resolves the caller's own session and then reads
// `ticketing.event_staff_grants` for that event.
//
// A DEVICE is not a person and never comes through here: a scanner phone
// authenticates with its own credential on its own scheme, which is what lets
// it keep working offline.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { isEventsSurfaceEnabled } from "@/lib/events/preview-fixtures";
import {
  ScanningServiceError, ScanningSessionRequired, developmentStaffRef, scanningMode, staffCall,
} from "@/lib/events/scanning/server";
import { isLiveTicketing } from "@/lib/events/live-ticketing";
import "@/app/designs/scanner.css";

export const metadata: Metadata = {
  title: { default: "Event staff", template: "%s · Accqui event staff" },
  robots: { index: false, follow: false },
};

// Every answer depends on who is asking, so nothing here is prerendered.
export const dynamic = "force-dynamic";

const SIGN_IN = "/auth/signin?next=%2Fstaff%2Fevents";
// The SERVICE refused a session this browser still holds. Without `reauth=1`
// the sign-in page sees the cookie, decides the person is signed in and sends
// them straight back here, which refuses again: a redirect loop the browser
// ends with "too many redirects" (21 September 2026). My tickets already
// does this for the same reason.
const REAUTH = "/auth/signin?reauth=1&next=%2Fstaff%2Fevents";

export default async function EventStaffLayout({ children }: { children: React.ReactNode }) {
  const mode = scanningMode();
  if (!isEventsSurfaceEnabled() || mode === "off") notFound();

  if (mode === "development") {
    return (
      <div className="sc-page">
        <p className="sc-banner" role="note">
          Development preview. Acting as <b>{developmentStaffRef()}</b>, a development identity
          that is <b>not verified</b> and is not a person. Every action still needs a per-event
          grant. Timing values are development settings; production timing is not approved. Test
          tickets only, signed with a development key.
        </p>
        {children}
      </div>
    );
  }

  // Ask the service who we are, through the same credential every action uses,
  // so the banner cannot disagree with what the service will allow.
  let actor: { ref: string; source: string };
  try {
    ({ actor } = await staffCall<{ actor: { ref: string; source: string } }>("me"));
  } catch (error) {
    if (error instanceof ScanningSessionRequired) redirect(SIGN_IN);
    if (error instanceof ScanningServiceError) {
      if (error.status === 401) redirect(REAUTH);
      if (error.status === 503) return <Unavailable message={error.message} />;
    }
    throw error;
  }

  return (
    <div className="sc-page">
      <p className="sc-banner sc-banner--verified" role="note">
        Signed in as <b data-testid="door-actor">{actor.ref}</b>, verified through Accqui sign-in.
        Every action is recorded against you individually, and each one needs a grant for that
        particular event.{isLiveTicketing() ? null
          : " Timing values are development settings; production timing is not approved. Test tickets only, signed with a development key."}
      </p>
      {children}
    </div>
  );
}

/** The identity authority could not be reached. Never phrased as a refusal. */
function Unavailable({ message }: { message: string }) {
  return (
    <div className="sc-page">
      <main className="sc-main">
        <h1>Not available just now</h1>
        <p className="sc-alert sc-alert--bad" data-testid="identity-unavailable">{message}</p>
        <p>
          This is not a refusal: your sign-in may be perfectly good and unusable only because we
          could not check it. Try again shortly.
        </p>
        <p><Link href="/app/events">Back to events</Link></p>
      </main>
    </div>
  );
}
