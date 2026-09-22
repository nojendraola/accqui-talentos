// Checkouts the member has already started for this event.
//
// Resuming one continues THAT order: its per-ticket prices are frozen on the
// order and any points are already held for it by Rewards. It is never
// re-quoted as a new purchase against the balance that remains after its own
// hold — which is exactly how a customer would otherwise see their discount
// "shrink" and their points appear to vanish.
//
// Figures come from the order row the booking service returned, never from the
// URL or from today's balance.

import Link from "next/link";
import { Clock } from "lucide-react";
import { formatPence, formatPoints } from "@/lib/events/preview-fixtures";
import type { Reservation } from "@/lib/events/reservations";

function holdWording(order: Reservation): string | null {
  if (order.pointsApplied <= 0) return null;
  switch (order.pointsHoldStatus) {
    case "HELD":
      return `${formatPoints(order.pointsApplied)} points held for it`;
    case "PENDING":
      return `${formatPoints(order.pointsApplied)} points still being confirmed`;
    default:
      return `${formatPoints(order.pointsApplied)} points`;
  }
}

export function CheckoutsInProgress({
  eventId,
  orders,
}: {
  eventId: string;
  orders: readonly Reservation[];
}) {
  if (orders.length === 0) return null;
  return (
    <section className="ev-banner ev-banner--closed ev-inprogress" aria-label="Checkouts in progress">
      <Clock size={17} aria-hidden />
      <div>
        <b>
          You have {orders.length === 1 ? "a checkout" : `${orders.length} checkouts`} in
          progress for this event.
        </b>{" "}
        Prices are frozen on each order, and any points are held for it — they are not
        lost. Paying completes it; starting a new booking below is a separate order.
        <ul className="ev-inprogress__list">
          {orders.map((order) => {
            const hold = holdWording(order);
            return (
              <li key={order.id}>
                <span>
                  Order {order.id.slice(0, 8).toUpperCase()} · {order.quantity.toLocaleString("en-GB")}{" "}
                  {order.quantity === 1 ? "ticket" : "tickets"} · {formatPence(order.payablePence)}
                  {hold ? ` · ${hold}` : ""}
                </span>
                <Link href={`/app/events/${eventId}/pay?order=${encodeURIComponent(order.id)}`}>
                  Resume payment
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
