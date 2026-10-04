import "server-only";

import Link from "next/link";
import { z } from "zod";
import { EVENTS_REFUND_CONTACT_EMAIL } from "@/components/events/RefundContact";
import { productSurface } from "@/lib/product-surface";
import { requireRewardsSuperAdmin } from "@/lib/rewards/partner-access";
import {
  AdministrationError, StaffSessionRequired, administrationMode, listEvents,
} from "@/lib/events/administration/server";

const eventSchema = z.object({
  id: z.uuid(),
  title: z.string().min(1).max(500),
  status: z.enum(["DRAFT", "PUBLISHED", "SALES_CLOSED", "CANCELLED"]),
  startsAt: z.iso.datetime({ offset: true }),
  timezone: z.string().min(1),
  venue: z.object({ name: z.string(), city: z.string() }),
  allocation: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  held: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  committed: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  remaining: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
});
const statusLabels = {
  DRAFT: "Draft", PUBLISHED: "Published", SALES_CLOSED: "Sales closed", CANCELLED: "Cancelled",
};

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="rw-panel" role="status"><h2 className="text-lg font-semibold">{title}</h2><p className="rw-muted mt-2">{children}</p></section>;
}

function eventWhen(startsAt: string, timezone: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      dateStyle: "medium", timeStyle: "short", timeZone: timezone,
    }).format(new Date(startsAt));
  } catch { return "Schedule unavailable"; }
}

// Only deployment configuration chooses the destination. Never carry the
// Rewards credential, user details or a return URL across the origin boundary.
function eventsToolsOrigin(): string | null {
  if (productSurface() !== "rewards") return "";
  try {
    const url = new URL(process.env.EVENTS_ADMIN_WEB_ORIGIN?.trim() ?? "https://accqui.com");
    if ((url.protocol !== "https:" && url.protocol !== "http:") ||
      (process.env.NODE_ENV === "production" && url.protocol !== "https:") ||
      url.username || url.password || url.search || url.hash || url.pathname !== "/") return null;
    return url.origin;
  } catch { return null; }
}

type EventsSnapshot = { state: "ready"; events: z.infer<typeof eventSchema>[]; toolsOrigin: string | null }
  | { state: "forbidden" | "disabled" | "denied" | "session-required" | "unavailable" };

async function readEventsWorkspace(): Promise<EventsSnapshot> {
  try {
    await requireRewardsSuperAdmin();
  } catch { return { state: "forbidden" }; }

  // A shared development token cannot stand in for this person's Events grant.
  if (administrationMode() !== "session") {
    return { state: "disabled" };
  }
  try {
    // This existing reader forwards the person's session; the Events service
    // independently rechecks their administration grant on every request.
    const events = z.array(eventSchema).max(200).parse(await listEvents());
    return { state: "ready", events, toolsOrigin: eventsToolsOrigin() };
  } catch (error) {
    if (error instanceof AdministrationError && error.status === 403) return { state: "denied" };
    if (error instanceof StaffSessionRequired || (error instanceof AdministrationError && error.status === 401)) return { state: "session-required" };
    return { state: "unavailable" };
  }
}

export async function AdminEventsWorkspace() {
  const snapshot = await readEventsWorkspace();
  const notices = {
    forbidden: ["Super-admin access required", "A current, authorised Rewards super-admin session is required to open this workspace."],
    disabled: ["Events unavailable", "Individual Events administration is not configured here. Events requires its own administration grant; a Rewards role does not grant it."],
    denied: ["Events access denied", "You do not have an active Events administration grant. Rewards super-admin access does not include Events permissions. Ask the Events programme owner to review your access."],
    "session-required": ["Events sign-in required", "Events could not accept your current session. Sign in again before opening Events administration."],
    unavailable: ["Events unavailable", "The Events service could not return a usable event list. Refresh to try again."],
  } as const;
  let content: React.ReactNode;
  if (snapshot.state !== "ready") {
    content = <Notice title={notices[snapshot.state][0]}>{notices[snapshot.state][1]}</Notice>;
  } else {
    const { events, toolsOrigin } = snapshot;
    const metrics = [
      ["Events in this list", events.length],
      ["Published", events.filter((event) => event.status === "PUBLISHED").length],
      ["Drafts", events.filter((event) => event.status === "DRAFT").length],
      ["Sales closed", events.filter((event) => event.status === "SALES_CLOSED").length],
    ] as const;
    content = <>
        {toolsOrigin === null ? <Notice title="Event tools unavailable">The Events administration web origin is not configured correctly. Ask the deployment owner to check EVENTS_ADMIN_WEB_ORIGIN.</Notice> : <>
          {toolsOrigin ? <p className="rw-muted" role="note">Event tools open on {toolsOrigin}. That origin has a separate session; you may need to sign in there. Your Rewards session is not transferred. Events administration and scanner grants are checked independently there.</p> : null}
          <nav aria-label="Event tools" className="flex flex-wrap gap-3">
            <Link className="rw-button" href={`${toolsOrigin}/staff/event-administration/new`} prefetch={false}>Open event editor</Link>
            <Link className="rw-button" href={`${toolsOrigin}/staff/event-administration/attention`} prefetch={false}>Needs attention</Link>
            <Link className="rw-button" href={`${toolsOrigin}/staff/events`} prefetch={false}>Door scanner</Link>
          </nav>
        </>}
        <p className="rw-muted">Summary of up to 200 events returned by Events administration. Published is a lifecycle state; sale windows may be closed. Scanner access requires a separate per-event staff grant.</p>
        {events.length === 200 ? <p role="status" className="rw-muted">The 200-event list limit was reached. This summary may omit further events.</p> : null}
        <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Event summary">
          {metrics.map(([label, count]) => <div className="rw-panel" key={label}><dt className="rw-muted">{label}</dt><dd className="mt-2 text-3xl font-semibold">{count}</dd></div>)}
        </dl>
        {events.length === 0 ? <Notice title="No events yet">The authorised Events reader returned no events. Open the event editor to prepare a draft.</Notice> :
          <ul className="space-y-4" aria-label="Events">
            {events.map((event) => {
              const path = `${toolsOrigin}/staff/event-administration/${encodeURIComponent(event.id)}`;
              return <li className="rw-panel space-y-4" key={event.id}>
                <div className="flex flex-wrap items-start justify-between gap-3"><h2 className="text-xl font-semibold break-words">{event.title}</h2><span className="rw-kicker">{statusLabels[event.status]}</span></div>
                <p className="rw-muted"><time dateTime={event.startsAt}>{eventWhen(event.startsAt, event.timezone)}</time> · {event.timezone} · {event.venue.name}, {event.venue.city}</p>
                <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  {([["Allocation", event.allocation], ["Held", event.held], ["Sold", event.committed], ["Remaining", event.remaining]] as const).map(([label, value]) => <div key={label}><dt className="rw-muted">{label}</dt><dd className="font-semibold">{value}</dd></div>)}
                </dl>
                {toolsOrigin !== null ? <div className="flex flex-wrap gap-3"><Link className="rw-button" href={path} prefetch={false}>Edit event</Link><Link className="rw-button" href={`${path}/orders`} prefetch={false}>Orders and tickets</Link><Link className="rw-button" href={`${toolsOrigin}/staff/events/${encodeURIComponent(event.id)}`} prefetch={false}>Event scanner</Link></div> : null}
              </li>;
            })}
          </ul>}
        <section className="rw-panel space-y-2" aria-label="Ticket support"><h2>Ticket support</h2><p className="rw-muted">For ticket issues, refund or cancellation requests, email <a className="rw-button" href={`mailto:${EVENTS_REFUND_CONTACT_EMAIL}`}>{EVENTS_REFUND_CONTACT_EMAIL}</a>.</p><p className="rw-muted">Include the event name, date and public ticket reference. Do not include names, recipient email addresses, payment details, QR codes or ticket screenshots.</p></section>
    </>;
  }

  return <section className="space-y-6" aria-label="Events workspace">{content}</section>;
}

export default AdminEventsWorkspace;
