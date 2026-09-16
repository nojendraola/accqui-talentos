"use client";

// Quantity and points selection, priced live.
//
// ── THIS USES THE REAL CALCULATOR ───────────────────────────────────────────
// Every figure shown here comes from `quoteTickets()` and `maxApplicablePoints()`
// in src/lib/events/pricing.ts — the same tested rule the booking service
// applies. A browser-computed quote is a PREVIEW OF A PRICE, never an
// agreement: the service recomputes from its own inputs against the
// authoritative Rewards balance and the live inventory, and the customer accepts
// the server's figures before any money moves. Nothing here reserves anything.
//
// ── QUANTITY ────────────────────────────────────────────────────────────────
// There is NO per-account purchase limit (product decision, 16 September 2026).
// The control is bounded by what Accqui has left, which is advisory: the
// service's conditional inventory update is the only authority, and it refuses
// anything beyond the remaining allocation as sold out.
//
// ── POINTS ──────────────────────────────────────────────────────────────────
// The AVAILABLE balance and the MAXIMUM THIS ORDER CAN USE are different numbers
// and are shown separately. In connected mode the balance is the authoritative
// Rewards figure; if it could not be read, no points can be applied and the
// panel says so. The sample balance appears only in labelled sample mode.
//
// State lives in the URL (?quantity=&points=) so checkout reads the same two
// numbers, the back button behaves, and a chosen basket survives a reload.

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useState } from "react";
import { ArrowRight, Info, Minus, Plus } from "lucide-react";
import {
  POINTS_PER_PENNY,
  groupTicketLines,
  maxApplicablePoints,
  quoteTickets,
  type TicketQuote,
} from "@/lib/events/pricing";
import { formatPence, formatPoints } from "@/lib/events/preview-fixtures";

export type PanelPoints =
  | { mode: "sample"; available: number }
  | { mode: "live"; available: number; held: number }
  | { mode: "unavailable" };

export interface BookingPanelProps {
  eventId: string;
  regularPence: number;
  minimumPence: number;
  /** What Accqui has left. The only bound on quantity. Advisory. */
  remainingTickets: number;
  points: PanelPoints;
  onSale: boolean;
}

function readInt(value: string | null, fallback: number): number {
  if (value === null) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

/** Strictly a whole number written with digits, nothing else. */
function parseQuantity(raw: string): number | null {
  if (!/^\d{1,7}$/.test(raw.trim())) return null;
  return Number.parseInt(raw.trim(), 10);
}

export function BookingPanel(props: BookingPanelProps) {
  const { eventId, regularPence, minimumPence, remainingTickets, points, onSale } = props;
  const router = useRouter();
  const params = useSearchParams();
  const maxQuantity = Math.max(remainingTickets, 1);
  const availablePoints = points.mode === "unavailable" ? 0 : points.available;

  const urlQuantity = Math.min(Math.max(readInt(params.get("quantity"), 1), 1), maxQuantity);
  // The quantity the customer last chose, held until the URL catches up.
  // router.replace updates the URL asynchronously; without this, quick presses
  // of + each read the OLD quantity from the URL and increments were lost
  // (found by CI, 16 Sep 2026). Cleared as soon as the URL agrees.
  const [pendingQuantity, setPendingQuantity] = useState<number | null>(null);
  if (pendingQuantity !== null && pendingQuantity === urlQuantity) setPendingQuantity(null);
  const quantity = pendingQuantity ?? urlQuantity;
  const ceiling = points.mode === "unavailable"
    ? 0
    : maxApplicablePoints(quantity, regularPence, minimumPence, availablePoints);
  const floorCeiling = maxApplicablePoints(quantity, regularPence, minimumPence, Number.MAX_SAFE_INTEGER - 1);
  const requestedPoints = Math.min(readInt(params.get("points"), 0), ceiling);

  // What the customer is typing, kept apart from the URL until it is a valid
  // quantity, so a half-typed "1" on the way to "12" is not fought over.
  const [draft, setDraft] = useState<string | null>(null);
  const draftValue = draft ?? String(quantity);
  const draftNumber = parseQuantity(draftValue);
  const draftError = draft !== null && (draftNumber === null || draftNumber < 1 || draftNumber > maxQuantity)
    ? `Enter a whole number from 1 to ${maxQuantity.toLocaleString("en-GB")}.`
    : null;

  const setParams = useCallback(
    (next: { quantity?: number; points?: number }) => {
      const search = new URLSearchParams(params.toString());
      if (next.quantity !== undefined) {
        search.set("quantity", String(next.quantity));
        // Re-clamp points to the new basket, otherwise reducing it leaves a
        // points figure the rule can no longer honour on screen.
        const cap = points.mode === "unavailable"
          ? 0
          : maxApplicablePoints(next.quantity, regularPence, minimumPence, availablePoints);
        search.set("points", String(Math.min(next.points ?? requestedPoints, cap)));
      } else if (next.points !== undefined) {
        search.set("points", String(next.points));
      }
      router.replace(`/app/events/${eventId}?${search.toString()}`, { scroll: false });
    },
    [params, router, eventId, regularPence, minimumPence, availablePoints, requestedPoints, points.mode],
  );

  const commitQuantity = (value: number) => {
    const clamped = Math.min(Math.max(value, 1), maxQuantity);
    setDraft(null);
    if (clamped !== quantity) {
      setPendingQuantity(clamped);
      setParams({ quantity: clamped });
    }
  };

  const outcome = quoteTickets({
    quantity,
    regularPence,
    minimumPence,
    requestedPoints,
    availablePoints,
  });

  if (!outcome.ok) {
    // Reachable only if an event is misconfigured (for example a floor above its
    // price). Refusing to price is correct; inventing a total is not.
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
  const groups = groupTicketLines(quote.lines);
  // Stable ids: one booking panel per page, and tests and assistive-technology
  // references rely on them.
  const qtyInputId = "ev-qty";
  const qtyHelpId = "ev-qty-help";
  const qtyErrorId = "ev-qty-error";
  const limitedByBalance = points.mode !== "unavailable" && ceiling < floorCeiling;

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
        <label className="ev-field__label" htmlFor={qtyInputId}>How many tickets?</label>
        <div className="ev-stepper">
          <button
            type="button"
            className="ev-stepper__button"
            aria-label="One fewer ticket"
            aria-controls={qtyInputId}
            disabled={!onSale || quantity <= 1}
            onClick={() => commitQuantity(quantity - 1)}
          >
            <Minus size={18} aria-hidden />
          </button>
          <input
            id={qtyInputId}
            className="ev-stepper__input"
            type="number"
            inputMode="numeric"
            min={1}
            max={maxQuantity}
            step={1}
            value={draftValue}
            disabled={!onSale}
            aria-describedby={draftError ? `${qtyHelpId} ${qtyErrorId}` : qtyHelpId}
            aria-invalid={draftError ? true : undefined}
            onChange={(event) => {
              const raw = event.target.value;
              setDraft(raw);
              const value = parseQuantity(raw);
              if (value !== null && value >= 1 && value <= maxQuantity && value !== quantity) {
                setPendingQuantity(value);
                setParams({ quantity: value });
              }
            }}
            onBlur={() => {
              // Leaving the field settles it: a valid number stays, anything
              // else returns to the last valid quantity rather than guessing.
              if (draftNumber !== null && draftNumber >= 1 && draftNumber <= maxQuantity) {
                commitQuantity(draftNumber);
              } else {
                setDraft(null);
              }
            }}
          />
          <button
            type="button"
            className="ev-stepper__button"
            aria-label="One more ticket"
            aria-controls={qtyInputId}
            disabled={!onSale || quantity >= maxQuantity}
            onClick={() => commitQuantity(quantity + 1)}
          >
            <Plus size={18} aria-hidden />
          </button>
        </div>
        <p className="ev-note" id={qtyHelpId}>
          {onSale
            ? `${remainingTickets.toLocaleString("en-GB")} ${remainingTickets === 1 ? "ticket" : "tickets"} left in Accqui’s allocation. No per-person limit.`
            : "No tickets can be chosen for this event right now."}
        </p>
        {draftError ? (
          <p className="ev-note ev-note--error" id={qtyErrorId} role="alert">{draftError}</p>
        ) : null}
      </div>

      <div className="ev-field">
        <label className="ev-field__label" htmlFor="ev-points">
          Use your Accqui Points
        </label>

        <dl className="ev-points__facts">
          <div>
            <dt>{points.mode === "sample" ? "Sample balance" : "Available to spend"}</dt>
            <dd>
              {points.mode === "unavailable" ? "Unavailable" : `${formatPoints(points.available)} points`}
            </dd>
          </div>
          <div>
            <dt>Most this order can use</dt>
            <dd>{formatPoints(ceiling)} points</dd>
          </div>
        </dl>

        {points.mode === "unavailable" ? (
          <p className="ev-note ev-note--error" role="status">
            Your points balance could not be read just now, so no points can be applied.
            You can still book without points, or come back and try again.
          </p>
        ) : null}
        {points.mode === "sample" ? (
          <p className="ev-note">Sample data: this balance is invented and nothing is spent.</p>
        ) : null}
        {points.mode === "live" && points.held > 0 ? (
          <p className="ev-note">
            {formatPoints(points.held)} of your points are held for checkouts still in
            progress. They are not lost: they are spent if that payment completes, or
            returned if the order is released.
          </p>
        ) : null}

        <div className="ev-points__row">
          <span className="ev-points__value">
            {formatPoints(quote.appliedPoints)} points{" "}
            {quote.discountTotalPence > 0 ? (
              <em>− {formatPence(quote.discountTotalPence)}</em>
            ) : null}
          </span>
          <span className="ev-points__balance">
            {ceiling > 0
              ? limitedByBalance
                ? "limited by your available points"
                : "limited by the lowest ticket price"
              : null}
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
          aria-valuetext={`${formatPoints(requestedPoints)} points of ${formatPoints(ceiling)}`}
        />
        <div className="ev-points__quick">
          <button type="button" onClick={() => setParams({ points: 0 })} disabled={!onSale}>
            None
          </button>
          <button
            type="button"
            onClick={() => setParams({ points: Math.floor(ceiling / 2 / POINTS_PER_PENNY) * POINTS_PER_PENNY })}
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
            {quantity.toLocaleString("en-GB")} × {formatPence(regularPence)}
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
          {groups.map((group) => (
            <li key={group.firstOrdinal}>
              <span>
                {group.count === 1
                  ? `Ticket ${group.firstOrdinal}`
                  : `Tickets ${group.firstOrdinal}–${group.lastOrdinal}`}
              </span>
              <span>
                <b>{formatPence(group.cashPence)}</b>{" "}
                {group.appliedPoints > 0 ? <em>+ {formatPoints(group.appliedPoints)} pts</em> : null}
                {group.count > 1 ? " each" : null}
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
