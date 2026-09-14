"use client";

// Quantity and points selection, priced live.
//
// ── THIS USES THE REAL CALCULATOR ───────────────────────────────────────────
// Every figure shown here comes from `quoteTickets()` in src/lib/events/pricing.ts
// — the same tested module that will price the order server-side. The preview is
// not re-implementing the arithmetic in the UI, so what you see on screen is what
// the rule actually produces, including the odd-point and remainder behaviour.
//
// ── WHAT IS STILL PRETEND ───────────────────────────────────────────────────
// `availablePoints` is a fixture, not a ledger read. In the real system it comes
// from the authoritative Rewards ledger on the server for every quote, and this
// component would never be trusted to supply it. A browser-computed quote is a
// PREVIEW OF A PRICE, never an agreement: the server must recompute from its own
// inputs, re-check inventory and the member limit, and the customer must accept
// the server's figures before any money moves. Nothing here reserves anything.
//
// State lives in the URL (?quantity=&points=) rather than component state so the
// checkout step reads the same two numbers, the back button behaves, and a link
// to a chosen basket can be shared or reloaded without losing the selection.

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback } from "react";
import { ArrowRight, Info } from "lucide-react";
import {
  POINTS_PER_PENNY,
  quoteTickets,
  type TicketQuote,
} from "@/lib/events/pricing";
import { formatPence, formatPoints } from "@/lib/events/preview-fixtures";

export interface BookingPanelProps {
  eventId: string;
  regularPence: number;
  minimumPence: number;
  /** Per-account cap, already narrowed by remaining allocation. */
  purchasableLimit: number;
  availablePoints: number;
  onSale: boolean;
}

/** Points that could ever be used, given quantity and the floors. Offering a
 *  slider that goes past this would invite a customer to choose points the rule
 *  is about to silently discard. */
export function maxUsablePoints(
  quantity: number,
  regularPence: number,
  minimumPence: number,
  availablePoints: number,
): number {
  const headroomPence = quantity * (regularPence - minimumPence);
  return Math.min(availablePoints, headroomPence * POINTS_PER_PENNY);
}

function readInt(value: string | null, fallback: number): number {
  if (value === null) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

export function BookingPanel(props: BookingPanelProps) {
  const { eventId, regularPence, minimumPence, purchasableLimit, availablePoints, onSale } = props;
  const router = useRouter();
  const params = useSearchParams();

  const quantity = Math.min(Math.max(readInt(params.get("quantity"), 1), 1), Math.max(purchasableLimit, 1));
  const ceiling = maxUsablePoints(quantity, regularPence, minimumPence, availablePoints);
  const requestedPoints = Math.min(readInt(params.get("points"), 0), ceiling);

  const setParams = useCallback(
    (next: { quantity?: number; points?: number }) => {
      const search = new URLSearchParams(params.toString());
      if (next.quantity !== undefined) {
        search.set("quantity", String(next.quantity));
        // Re-clamp points to the new quantity's ceiling, otherwise reducing the
        // basket leaves a points figure the rule can no longer honour on screen.
        const cap = maxUsablePoints(next.quantity, regularPence, minimumPence, availablePoints);
        search.set("points", String(Math.min(requestedPoints, cap)));
      }
      if (next.points !== undefined) search.set("points", String(next.points));
      router.replace(`/app/events/${eventId}?${search.toString()}`, { scroll: false });
    },
    [params, router, eventId, regularPence, minimumPence, availablePoints, requestedPoints],
  );

  const outcome = quoteTickets({
    quantity,
    regularPence,
    minimumPence,
    requestedPoints,
    availablePoints,
  });

  if (!outcome.ok) {
    // Reachable only if an event fixture is misconfigured (for example a floor
    // above its price). Refusing to price is correct; inventing a total is not.
    return (
      <aside className="ev-booking">
        <div className="ev-banner ev-banner--sold" role="alert">
          <Info size={16} aria-hidden />
          <div>
            This event cannot be priced ({outcome.error.code}). Tickets are not on sale.
          </div>
        </div>
      </aside>
    );
  }

  const quote: TicketQuote = outcome.quote;
  const quantities = Array.from({ length: Math.max(purchasableLimit, 1) }, (_, index) => index + 1);

  return (
    <aside className="ev-booking" aria-label="Choose your tickets">
      <div className="ev-booking__price">
        <strong>{formatPence(regularPence)}</strong>
        <span>per ticket · no booking fee</span>
      </div>
      <p className="ev-booking__floor">
        {regularPence > minimumPence ? (
          <>
            Points can bring each ticket down to {formatPence(minimumPence)}, its lowest
            price. Anything below that is not available for this event.
          </>
        ) : (
          <>This event has no points headroom, so the price is the same for everyone.</>
        )}
      </p>

      <div className="ev-field">
        <span className="ev-field__label" id="ev-qty-label">How many tickets?</span>
        <div className="ev-qty" role="group" aria-labelledby="ev-qty-label">
          {quantities.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={value === quantity}
              disabled={!onSale || value > purchasableLimit}
              onClick={() => setParams({ quantity: value })}
            >
              {value}
            </button>
          ))}
        </div>
        <p className="ev-note">
          Up to {purchasableLimit} per account for this event.
        </p>
      </div>

      <div className="ev-field">
        <label className="ev-field__label" htmlFor="ev-points">
          Use your Accqui Points
        </label>
        <div className="ev-points__row">
          <span className="ev-points__value">
            {formatPoints(quote.appliedPoints)} points{" "}
            {quote.discountTotalPence > 0 ? (
              <em>− {formatPence(quote.discountTotalPence)}</em>
            ) : null}
          </span>
          <span className="ev-points__balance">
            {formatPoints(availablePoints)} available
          </span>
        </div>
        <input
          id="ev-points"
          className="ev-slider"
          type="range"
          min={0}
          max={Math.max(ceiling, 0)}
          step={POINTS_PER_PENNY}
          value={requestedPoints}
          disabled={!onSale || ceiling === 0}
          onChange={(event) => setParams({ points: Number(event.target.value) })}
          aria-describedby="ev-points-note"
        />
        <div className="ev-points__quick">
          <button type="button" onClick={() => setParams({ points: 0 })} disabled={!onSale}>
            None
          </button>
          <button
            type="button"
            onClick={() => setParams({ points: Math.floor(ceiling / 2) })}
            disabled={!onSale || ceiling === 0}
          >
            Half
          </button>
          <button
            type="button"
            onClick={() => setParams({ points: ceiling })}
            disabled={!onSale || ceiling === 0}
          >
            Maximum
          </button>
        </div>
        <p className="ev-note" id="ev-points-note">
          200 points = £1. Two points buy one penny, so an odd point cannot be used —
          it stays in your balance.
          {quote.unusedRequestedPoints > 0 ? (
            <>
              {" "}
              <b>
                {formatPoints(quote.unusedRequestedPoints)} of the points you chose cannot
                be used here and will not be taken.
              </b>
            </>
          ) : null}
        </p>
      </div>

      <div className="ev-summary">
        <div className="ev-summary__row">
          <span>
            {quantity} × {formatPence(regularPence)}
          </span>
          <span>{formatPence(quote.regularTotalPence)}</span>
        </div>
        {quote.discountTotalPence > 0 ? (
          <div className="ev-summary__row ev-summary__row--discount">
            <span>Accqui Points ({formatPoints(quote.appliedPoints)})</span>
            <span>− {formatPence(quote.discountTotalPence)}</span>
          </div>
        ) : null}
        <div className="ev-summary__row ev-summary__row--fee">
          <span>Booking fee</span>
          <span>None</span>
        </div>
        <div className="ev-summary__total">
          <span>Total to pay</span>
          <strong>{formatPence(quote.cashTotalPence)}</strong>
        </div>
      </div>

      {quantity > 1 ? (
        <ul className="ev-lines">
          {quote.lines.map((line) => (
            <li key={line.ordinal}>
              <span>Ticket {line.ordinal}</span>
              <span>
                <b>{formatPence(line.cashPence)}</b>{" "}
                {line.appliedPoints > 0 ? <em>+ {formatPoints(line.appliedPoints)} pts</em> : null}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      {onSale ? (
        <a
          className="ev-cta"
          href={`/app/events/${eventId}/checkout?quantity=${quantity}&points=${quote.appliedPoints}`}
        >
          Continue to checkout <ArrowRight size={17} aria-hidden />
        </a>
      ) : (
        <span className="ev-cta" aria-disabled="true">
          Not on sale
        </span>
      )}
    </aside>
  );
}
