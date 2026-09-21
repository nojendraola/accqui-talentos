// A REAL, standard QR code for an ISSUED ticket.
//
// The payload is the signed credential the booking service issued, which an
// Accqui verifier can check (docs/architecture/events-tickets.md §3). A ticket
// signed with a DEVELOPMENT key is refused by verifiers built for production,
// so that code admits nobody.
//
// The label comes from the TICKET'S OWN trust domain (ticketCodeLabels), not
// from the site, and is part of the component, not the page, so a caller
// cannot leave the TEST TICKET · NOT VALID FOR ENTRY label off a development
// ticket. Encoding happens on the server; no signing key exists anywhere near
// this file.
//
// For sample pages with no issued ticket, DemoQr remains the placeholder.

import { ticketCodeLabels } from "@/lib/events/live-ticketing";
import { ticketQrMatrix } from "./ticket-qr-matrix";

export function TicketQr({
  credential,
  reference,
  trustDomain,
  size = 168,
}: {
  credential: string;
  reference: string;
  trustDomain: string;
  size?: number;
}) {
  const { size: modules, path } = ticketQrMatrix(credential);
  const { caption, ariaLabel } = ticketCodeLabels(trustDomain, reference);

  return (
    <figure style={{ margin: 0, display: "grid", gap: 8, justifyItems: "center" }}>
      <svg
        viewBox={`0 0 ${modules} ${modules}`}
        width={size}
        height={size}
        role="img"
        aria-label={ariaLabel}
        shapeRendering="crispEdges"
        style={{ background: "#fff", borderRadius: 8, display: "block" }}
      >
        <path d={path} fill="#101425" />
      </svg>
      {caption ? <figcaption className="ev-void">{caption}</figcaption> : null}
    </figure>
  );
}
