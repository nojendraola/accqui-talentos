import type { Metadata } from "next";
import Link from "next/link";
import { staffCall, ScanningServiceError } from "@/lib/events/scanning/server";

export const metadata: Metadata = { title: "Events you can scan" };
export const dynamic = "force-dynamic";

interface StaffEvent { id: string; title: string; status: string; startsAt: string; venueName: string; roles: string[] }

export default async function StaffEventsPage() {
  let items: StaffEvent[] = [];
  let problem: string | null = null;
  try {
    items = (await staffCall<{ items: StaffEvent[] }>("events")).items;
  } catch (error) {
    problem = error instanceof ScanningServiceError ? error.message : "The Events service could not be reached.";
  }
  return (
    <main className="sc-main">
      <h1>Events you can scan</h1>
      {problem ? <p className="sc-alert sc-alert--bad">{problem}</p> : null}
      {!problem && items.length === 0 ? <p>No event roles are granted to this identity.</p> : null}
      <ul className="sc-list">
        {items.map((e) => (
          <li key={e.id} className="sc-card">
            <Link href={`/staff/events/${e.id}`}><b>{e.title}</b></Link>
            <span>{e.venueName} · {new Date(e.startsAt).toLocaleString("en-GB")} · {e.status}</span>
            <span className="sc-muted">Your roles: {e.roles.join(", ")}</span>
          </li>
        ))}
      </ul>
      <p><Link href="/scanner">Open the scanner on this device</Link></p>
    </main>
  );
}
