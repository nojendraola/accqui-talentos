// What is waiting for a person.
//
// The worker logs "events attention required" on every pass while anything is
// listed here, and production alerts on that line. Before migration 018 nothing
// could ever leave this list, so the alert never stopped after the first
// refund. Now a person acknowledges an item, saying what they did: that
// removes it from the list and the alert, and changes nothing else — the
// payment record, the order and its tickets stay exactly as they were.
//
// Abandoned work is different: it has a real remedy (retry) and keeps blocking
// the door pack until it is finished, so it cannot be acknowledged away here.

import type { Metadata } from "next";
import Link from "next/link";
import { AdminForm } from "@/components/events/staff/AdminForm";
import { getAttention } from "@/lib/events/administration/server";
import { acknowledgeAttentionAction } from "../actions";

export const metadata: Metadata = { title: "Needs attention" };
export const dynamic = "force-dynamic";

const time = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London" }) : "—");

function Acknowledge({ kind, refValue }: { kind: "PAYMENT_EVENT" | "TICKET_DELIVERY"; refValue: string }) {
  return (
    <AdminForm action={acknowledgeAttentionAction} submitLabel="Acknowledge" pendingLabel="Recording…" tone="ghost"
      testId={`ack-${refValue}`}>
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="ref" value={refValue} />
      <label className="ev-field__label" htmlFor={`note-${refValue}`}>What was done</label>
      <input className="ev-admin__input" id={`note-${refValue}`} name="note" type="text" minLength={3} maxLength={500}
        placeholder="Refunded manually in Stripe; tickets marked not valid for entry" required />
    </AdminForm>
  );
}

export default async function AttentionPage() {
  const queue = await getAttention();
  const empty = queue.escalations.length + queue.abandoned.length + queue.unresolvedDeliveries.length === 0;

  return (
    <main className="ev-admin__main">
      <p className="ev-back"><Link href="/staff/event-administration">← Events</Link></p>
      <div className="ev-head">
        <span>Accqui event administration</span>
        <h1>Needs attention</h1>
        <p>
          Nothing here is resolved automatically. Acknowledging an item records who looked at it and
          what they did; it moves no money and changes no order or ticket.
        </p>
      </div>

      {empty ? <p data-testid="attention-empty">Nothing is waiting for a person.</p> : null}

      {queue.escalations.length ? (
        <section className="ev-panel" aria-labelledby="h-escalations">
          <h2 id="h-escalations">Payment events</h2>
          <p className="ev-note">
            Refunds, disputes and payments the service could not match. A refund here is not handled by
            this event: refund manually in Stripe, and mark the ticket not valid for entry on its order page.
          </p>
          <table className="ev-admin__table">
            <thead><tr><th>Received</th><th>Type</th><th>Payment</th><th>Why</th><th /></tr></thead>
            <tbody>
              {queue.escalations.map((e) => (
                <tr key={e.provider_event_id} data-testid={`escalation-${e.provider_event_id}`}>
                  <td>{time(e.received_at)}</td>
                  <td><code>{e.event_type}</code></td>
                  <td><code>{e.provider_intent_id ?? "—"}</code></td>
                  <td>{e.detail ?? "—"}</td>
                  <td><Acknowledge kind="PAYMENT_EVENT" refValue={e.provider_event_id} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      {queue.unresolvedDeliveries.length ? (
        <section className="ev-panel" aria-labelledby="h-deliveries">
          <h2 id="h-deliveries">Ticket emails with an unknown outcome</h2>
          <p className="ev-note">
            The customer may already have the email. Look the message up at the email provider before
            doing anything; there is deliberately no resend button. The tickets are in My tickets either way.
          </p>
          <table className="ev-admin__table">
            <thead><tr><th>Order</th><th>Attempts</th><th>Last error</th><th>Updated</th><th /></tr></thead>
            <tbody>
              {queue.unresolvedDeliveries.map((d) => (
                <tr key={d.order_id} data-testid={`delivery-${d.order_id}`}>
                  <td><code>{d.order_id}</code></td>
                  <td>{d.attempts}</td>
                  <td>{d.last_error ?? "—"}</td>
                  <td>{time(d.updated_at)}</td>
                  <td><Acknowledge kind="TICKET_DELIVERY" refValue={d.order_id} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      {queue.abandoned.length ? (
        <section className="ev-panel" aria-labelledby="h-abandoned">
          <h2 id="h-abandoned">Work that stopped retrying</h2>
          <p className="ev-note">
            These keep blocking the door pack for their event until they finish. Fix the cause, then retry
            the item; they cannot be acknowledged away.
          </p>
          <table className="ev-admin__table">
            <thead><tr><th>Created</th><th>Kind</th><th>Order</th><th>Attempts</th><th>Last error</th></tr></thead>
            <tbody>
              {queue.abandoned.map((a) => (
                <tr key={a.id}>
                  <td>{time(a.created_at)}</td>
                  <td><code>{a.kind}</code></td>
                  <td><code>{a.order_id ?? "—"}</code></td>
                  <td>{a.attempts}</td>
                  <td>{a.last_error ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}
    </main>
  );
}
