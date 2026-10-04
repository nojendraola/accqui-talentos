import "server-only";

import { EVENTS_REFUND_CONTACT_EMAIL } from "@/components/events/RefundContact";
import {
  ADMIN_MESSAGING_OUTBOX_LIMIT, ADMIN_MESSAGING_SEND_LIMIT, getAdminMessagingSnapshot,
} from "@/lib/rewards/admin-messaging";

const sendLabels = {
  sent: "Recorded as sent", failed: "Failed", skipped_disabled: "Skipped: sending disabled", skipped_no_key: "Skipped: sender key unavailable",
};

export async function AdminMessagingWorkspace() {
  // The reader verifies Rewards super-admin authority before provider selection
  // or database reads; it returns only the display allowlist.
  const snapshot = await getAdminMessagingSnapshot();
  const notices = {
    forbidden: ["Super-admin access required", "A current, authorised Rewards super-admin session is required to open this workspace."],
    disabled: ["Messaging unavailable here", "The GCP messaging repository is not selected for this deployment."],
    unavailable: ["Messaging unavailable", "The configured GCP messaging repository could not return a usable snapshot. Refresh to try again."],
  } as const;
  return <section className="space-y-6" aria-label="Messaging workspace">
    {snapshot.state !== "ready" ? <section className="rw-panel" role="status"><h2 className="text-lg font-semibold">{notices[snapshot.state][0]}</h2><p className="rw-muted mt-2">{notices[snapshot.state][1]}</p></section> : <>
      <section className="rw-panel" aria-label="Messaging dispatch configuration"><h2 className="text-lg font-semibold">Outbound dispatch {snapshot.dispatchEnabled ? "enabled in configuration" : "disabled"}</h2><p className="rw-muted mt-2">{snapshot.dispatchEnabled ? "The dispatch switch is enabled. This snapshot does not verify worker health or recipient delivery." : "The dispatch switch is off. Stored queue entries and send history may still be present."}</p></section>
      <div><h2 className="text-xl font-semibold">Active queue sample</h2><p className="rw-muted mt-2">Counts within the oldest {ADMIN_MESSAGING_OUTBOX_LIMIT} active outbox entries, across the selected messaging repository. These are queue entries, not campaign totals.</p></div>
      <dl className="grid gap-4 sm:grid-cols-3" aria-label="Active queue sample counts">
        {([["Queued", snapshot.queue.queued], ["Sending", snapshot.queue.sending], ["Failed", snapshot.queue.failed]] as const).map(([label, count]) => <div className="rw-panel" key={label}><dt className="rw-muted">{label}</dt><dd className="mt-2 text-3xl font-semibold">{count}</dd></div>)}
      </dl>
      {snapshot.queueAtLimit ? <p role="status" className="rw-muted">The queue sample limit was reached. Further active entries may exist.</p> : null}
      <section className="rw-panel space-y-4" aria-labelledby="messaging-recent-sends"><h2 id="messaging-recent-sends" className="text-xl font-semibold">Recent send states</h2><p className="rw-muted">Latest {ADMIN_MESSAGING_SEND_LIMIT} recorded attempts. A sent state does not confirm recipient delivery.</p>
        {snapshot.sends.length === 0 ? <p role="status" className="rw-muted">No send attempts were returned.</p> : <ol className="space-y-3">{snapshot.sends.map((send, index) => <li key={index} className="flex flex-wrap justify-between gap-2"><span className="font-semibold">{sendLabels[send.status]}</span><time dateTime={send.createdAt} className="rw-muted">{new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(send.createdAt))} UTC</time></li>)}</ol>}
      </section>
      <section className="rw-panel space-y-2" aria-label="Ticket support"><h2>Ticket support</h2><p className="rw-muted">For a ticket or delivery issue, email <a className="rw-button" href={`mailto:${EVENTS_REFUND_CONTACT_EMAIL}`}>{EVENTS_REFUND_CONTACT_EMAIL}</a>.</p><p className="rw-muted">Include the event name, date and public ticket reference. Do not include names, recipient email addresses, payment details, QR codes or ticket screenshots.</p></section>
    </>}
  </section>;
}

export default AdminMessagingWorkspace;
