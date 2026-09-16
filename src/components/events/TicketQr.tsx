// A REAL, standard QR code for an ISSUED DEVELOPMENT TEST TICKET.
//
// The payload is the signed credential the booking service issued, which an
// Accqui verifier can check (docs/architecture/events-tickets.md §3). It was
// signed with a DEVELOPMENT key, and verifiers built for production refuse that
// trust domain, so this code admits nobody.
//
// The TEST TICKET · NOT VALID FOR ENTRY label is part of the component, not the
// page, so a caller cannot leave it off. Encoding happens on the server; no
// signing key exists anywhere near this file.
//
// For sample pages with no issued ticket, DemoQr remains the placeholder.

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
  const development = trustDomain === "DEVELOPMENT";

  return (
    <figure style={{ margin: 0, display: "grid", gap: 8, justifyItems: "center" }}>
      <svg
        viewBox={`0 0 ${modules} ${modules}`}
        width={size}
        height={size}
        role="img"
        aria-label={`Test ticket code for ticket ${reference}. Signed with a development key; not valid for entry.`}
        shapeRendering="crispEdges"
        style={{ background: "#fff", borderRadius: 8, display: "block" }}
      >
        <path d={path} fill="#101425" />
      </svg>
      <figcaption className="ev-void">
        {development ? "Test ticket · development key · " : ""}not valid for entry
      </figcaption>
    </figure>
  );
}
