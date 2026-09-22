// Scanning management for one event.
//
// Shows, in this order: sales and the checkout deadline, what blocks the final
// pack (every order listed; nothing can be excluded), the devices (one active at
// most; an active device is replaced only after it surrenders itself), packs
// with SERVER-RECORDED and SCANNER-ACKNOWLEDGED shown separately, admissions,
// conflicts, and the limitations staff must know.

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { staffCall, ScanningServiceError } from "@/lib/events/scanning/server";
import { StaffActionForm } from "@/components/events/scanner/StaffActionForm";
import { PairPhoneForm } from "@/components/events/scanner/PairPhoneForm";
import { staffAction } from "./actions";

export const metadata: Metadata = { title: "Scanning" };
export const dynamic = "force-dynamic";

interface Overview {
  event: { id: string; title: string; status: string; startsAt: string; endsAt: string; venueName: string; salesClosedAt: string | null };
  timing: { checkoutWindowSeconds: number; earliestPreparationSecondsBeforeStart: number; packGraceAfterEndSeconds: number; label: string } | null;
  checkoutDeadline: string | null;
  checkoutReconciliation: { reconciledAt: string; ordersChecked: number; settled: number; stillOpen: number;
    providerSucceeded: number; checkedBy: "WORKER" | "BOOKING_SERVICE" } | null;
  readiness: { ready: boolean; blockers: { code: string; message: string }[]; notes: { code: string; message: string }[]; checkedAt: string };
  devices: { id: string; label: string; status: string; authorityEpoch: number | null; registeredAt: string; activatedAt: string | null;
    surrenderedAt: string | null; lastSeenAt: string | null; latestPackVersion: number | null; acknowledgedPackVersion: number | null;
    acknowledgedAt: string | null; lastSyncedSequence: number; admissionsReceived: number; openConflicts: number;
    storageLossReportedAt: string | null; storageLossReason: string | null; storageLossLocalSequence: number | null }[];
  packs: { packVersion: number; deviceId: string; authorityEpoch: number; preparedBy: string; preparedAt: string; validUntil: string;
    ticketCount: number; serverRecorded: boolean; scannerAcknowledged: boolean }[];
  tickets: number;
  admissionsReceived: number;
  conflicts: { recordId: string; ticketReference: string; deviceId: string; admittedAt: string; receivedAt: string;
    resolved: boolean; resolutionNote: string | null; resolvedBy: string | null }[];
  limitations: string[];
}

const time = (value: string | null) => (value ? new Date(value).toLocaleString("en-GB") : "—");
const duration = (seconds: number) => (seconds % 3600 === 0 ? `${seconds / 3600} h` : seconds % 60 === 0 ? `${seconds / 60} min` : `${seconds} s`);

export default async function EventScanningPage({ params }: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await params;
  let data: Overview;
  try {
    data = await staffCall<Overview>(`events/${encodeURIComponent(eventId)}/scanning`);
  } catch (error) {
    if (error instanceof ScanningServiceError && (error.status === 404 || error.status === 403)) notFound();
    throw error;
  }
  const { event } = data;
  const deviceLabel = (id: string) => data.devices.find((d) => d.id === id)?.label ?? id.slice(0, 8);
  const active = data.devices.find((d) => d.status === "ACTIVE");

  return (
    <main className="sc-main">
      <p><Link href="/staff/events">← Events</Link></p>
      <h1>{event.title}</h1>
      <p className="sc-muted">{event.venueName} · {time(event.startsAt)} to {time(event.endsAt)} · <b>{event.status}</b></p>

      <section className="sc-card" aria-labelledby="h-sales">
        <h2 id="h-sales">1. Sales and checkout deadline</h2>
        {data.timing ? (
          <p className="sc-muted">
            {data.timing.label}: checkout window {duration(data.timing.checkoutWindowSeconds)}; earliest pack preparation{" "}
            {duration(data.timing.earliestPreparationSecondsBeforeStart)} before the start; packs valid until the event end plus{" "}
            {duration(data.timing.packGraceAfterEndSeconds)}.
          </p>
        ) : <p className="sc-alert sc-alert--bad">No scanning timing is configured.</p>}
        {event.status === "PUBLISHED" ? (
          <StaffActionForm action={staffAction} eventId={event.id} intent="close-sales" label="Close sales" />
        ) : (
          <p>Sales closed: <b>{time(event.salesClosedAt)}</b>. Checkout deadline: <b>{time(data.checkoutDeadline)}</b>.</p>
        )}
        <p className="sc-muted">
          At the deadline no new payment can start, and open payments are reconciled with the payment provider. Nothing is released
          automatically while a payment may still complete.
        </p>
        {data.checkoutReconciliation ? (
          <p>
            Last check with the payment provider {time(data.checkoutReconciliation.reconciledAt)}
            {data.checkoutReconciliation.checkedBy === "WORKER" ? " (automatic, at the deadline)" : " (by staff)"}:{" "}
            {data.checkoutReconciliation.ordersChecked} open payment(s) checked, {data.checkoutReconciliation.settled} recorded as paid,{" "}
            {data.checkoutReconciliation.providerSucceeded} reported paid but not yet recorded.
          </p>
        ) : null}
        {event.status === "SALES_CLOSED" ? (
          <StaffActionForm action={staffAction} eventId={event.id} intent="reconcile" label="Reconcile open payments now" tone="secondary" />
        ) : null}
      </section>

      <section className="sc-card" aria-labelledby="h-ready">
        <h2 id="h-ready">2. Final pack readiness</h2>
        {data.readiness.ready ? (
          <p className="sc-alert sc-alert--good">Ready. Every order is resolved.</p>
        ) : (
          <div className="sc-alert sc-alert--bad">
            <p>Not ready. Resolve each item; orders cannot be excluded from the pack.</p>
            <ul data-testid="readiness-blockers">{data.readiness.blockers.map((b, i) => <li key={`${b.code}-${i}`}>{b.message}</li>)}</ul>
          </div>
        )}
        {data.readiness.blockers.some((b) => b.code === "PAYMENT_SUCCEEDED_UNRECORDED") ? (
          <div className="sc-alert sc-alert--info" data-testid="unrecorded-payment-explainer">
            <p><b>Why a paid order is blocking the pack</b></p>
            <p>
              At the checkout deadline Accqui automatically asked the payment provider about payments still in progress. The
              provider says at least one customer has paid, but Accqui&apos;s own payment record has not been updated yet.
            </p>
            <p>
              The automatic check is only allowed to look, not to record payments. Until the payment is recorded, the customer has
              no tickets, so a pack prepared now would leave them out. Nothing is released and the customer is not charged again.
            </p>
            <p>
              <b>What to do:</b> an event manager selects &ldquo;Reconcile open payments now&rdquo; below. That records the payment and
              issues the tickets. Then prepare the pack.
            </p>
            <StaffActionForm action={staffAction} eventId={event.id} intent="reconcile" label="Reconcile open payments now" />
          </div>
        ) : null}
        {data.readiness.notes.length ? <ul className="sc-muted">{data.readiness.notes.map((n) => <li key={n.code}>{n.message}</li>)}</ul> : null}
        <StaffActionForm action={staffAction} eventId={event.id} intent="prepare-pack" label="Prepare pack for the active device" />
      </section>

      <section className="sc-card" aria-labelledby="h-devices">
        <h2 id="h-devices">3. Scanning devices</h2>
        <p className="sc-muted">
          One active device per event. An active device is replaced only after it synchronises every admission, has its conflicts
          resolved, disables itself and surrenders. If it is lost, broken or unreachable, pause digital admission and escalate: it
          cannot be replaced from here.
        </p>
        {data.devices.filter((d) => d.storageLossReportedAt).map((d) => (
          <div key={`loss-${d.id}`} className="sc-alert sc-alert--bad" role="alert" data-testid="storage-loss-alert">
            <p><b>&ldquo;{d.label}&rdquo; reported lost scanner storage</b> at {time(d.storageLossReportedAt)} ({d.storageLossReason}).</p>
            <p>
              Admissions it saved may be gone, including any it never sent. It cannot download a pack, hand over, or be replaced from
              here, and no pack can be prepared while it holds authority. <b>Pause digital admission for this event and escalate.</b>
            </p>
          </div>
        ))}
        {active && data.devices.some((d) => d.status === "REGISTERED") ? (
          <p className="sc-alert sc-alert--info">
            A phone is waiting while &ldquo;{active.label}&rdquo; holds scanning authority. It cannot be activated until that phone synchronises
            and surrenders. If that phone is lost, cannot be reached, or had its browser data cleared, do not try to work around it:
            pause digital admission and escalate.
          </p>
        ) : null}
        {data.devices.length === 0 ? <p>No device yet. Pair a phone below.</p> : null}
        <table className="sc-table">
          <thead><tr><th>Device</th><th>Status</th><th>Newest pack recorded</th><th>Pack acknowledged by phone</th><th>Admissions received</th><th /></tr></thead>
          <tbody>
            {data.devices.map((d) => (
              <tr key={d.id} data-testid={`device-${d.label}`}>
                <td>{d.label}<br /><span className="sc-muted">{d.id.slice(0, 8)} · seen {time(d.lastSeenAt)}</span></td>
                <td>{d.status}{d.authorityEpoch ? ` (authority ${d.authorityEpoch})` : ""}{d.storageLossReportedAt ? " · STORAGE LOST" : ""}</td>
                <td>{d.latestPackVersion ?? "—"}</td>
                <td>{d.acknowledgedPackVersion ? `v${d.acknowledgedPackVersion} at ${time(d.acknowledgedAt)}` : "Not acknowledged"}</td>
                <td>{d.admissionsReceived} (synchronised to #{d.lastSyncedSequence}){d.openConflicts ? `, ${d.openConflicts} open conflict(s)` : ""}</td>
                <td>
                  {d.status === "REGISTERED" && !active ? (
                    <StaffActionForm action={staffAction} eventId={event.id} intent="activate" label="Activate" hidden={{ deviceId: d.id }} />
                  ) : null}
                  {d.status === "REGISTERED" ? (
                    <StaffActionForm action={staffAction} eventId={event.id} intent="retire" label="Retire" tone="secondary" hidden={{ deviceId: d.id }} />
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <PairPhoneForm action={staffAction} eventId={event.id}
          disabledReason={active ? "Pairing registers a phone; it can only be activated after the active phone surrenders." : undefined} />
      </section>

      <section className="sc-card" aria-labelledby="h-packs">
        <h2 id="h-packs">4. Packs</h2>
        <p className="sc-muted">Recorded on the server is not the same as acknowledged by the phone. Until the phone acknowledges a pack, it is still scanning from its older one.</p>
        <table className="sc-table">
          <thead><tr><th>Version</th><th>Device</th><th>Tickets</th><th>Prepared</th><th>Valid until</th><th>Server</th><th>Phone</th></tr></thead>
          <tbody>
            {data.packs.map((p) => (
              <tr key={p.packVersion} data-testid={`pack-${p.packVersion}`}>
                <td>v{p.packVersion}</td><td>{deviceLabel(p.deviceId)} (authority {p.authorityEpoch})</td><td>{p.ticketCount}</td>
                <td>{time(p.preparedAt)} by {p.preparedBy}</td><td>{time(p.validUntil)}</td>
                <td>Recorded</td><td>{p.scannerAcknowledged ? "Acknowledged" : "Not acknowledged"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>Tickets issued: {data.tickets}. Admissions received from phones: <b data-testid="admissions-received">{data.admissionsReceived}</b>.</p>
      </section>

      <section className="sc-card" aria-labelledby="h-conflicts">
        <h2 id="h-conflicts">5. Admission conflicts</h2>
        {data.conflicts.length === 0 ? <p>None.</p> : null}
        <ul className="sc-list">
          {data.conflicts.map((c) => (
            <li key={c.recordId} className="sc-card">
              Ticket {c.ticketReference} was admitted again on {deviceLabel(c.deviceId)} at {time(c.admittedAt)}.
              {c.resolved ? <p>Resolved by {c.resolvedBy}: {c.resolutionNote}</p> : (
                <StaffActionForm action={staffAction} eventId={event.id} intent="resolve-conflict" label="Record resolution" hidden={{ recordId: c.recordId }}>
                  <label className="sc-field">What happened at the door<textarea name="note" required maxLength={1000} /></label>
                </StaffActionForm>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="sc-card" aria-labelledby="h-limits">
        <h2 id="h-limits">Limitations</h2>
        <ul>{data.limitations.map((l) => <li key={l}>{l}</li>)}</ul>
      </section>
    </main>
  );
}
