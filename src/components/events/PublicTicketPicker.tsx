"use client";

import Link from "next/link";
import { Minus, Plus, Ticket } from "lucide-react";
import { useState } from "react";

function money(pence: number): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(pence / 100);
}

export function PublicTicketPicker({ eventId, pricePence, available }: {
  eventId: string;
  pricePence: number;
  available: number;
}) {
  const max = Math.max(1, Math.min(10, available));
  const [quantity, setQuantity] = useState(1);
  const total = quantity * pricePence;

  return <section className="market-ticket-picker" id="tickets" aria-labelledby="choose-tickets">
    <div className="market-ticket-picker__head">
      <div><span className="market-kicker">Tickets</span><h2 id="choose-tickets">Choose your tickets</h2></div>
      <span className="market-ticket-picker__stock">{available <= 10 ? `Only ${available} left` : `${available} available`}</span>
    </div>
    <div className="market-ticket-row">
      <div className="market-ticket-row__icon"><Ticket size={22} aria-hidden /></div>
      <div className="market-ticket-row__copy"><strong>Standard ticket</strong><span>Entry for one person</span><small>£0 Accqui booking fee</small></div>
      <strong className="market-ticket-row__price">{money(pricePence)}</strong>
      <div className="market-quantity" aria-label="Ticket quantity">
        <button type="button" aria-label="Remove one ticket" disabled={quantity === 1} onClick={() => setQuantity((q) => Math.max(1, q - 1))}><Minus size={16} /></button>
        <output aria-live="polite" aria-label={`${quantity} tickets`}>{quantity}</output>
        <button type="button" aria-label="Add one ticket" disabled={quantity === max} onClick={() => setQuantity((q) => Math.min(max, q + 1))}><Plus size={16} /></button>
      </div>
    </div>
    <div className="market-ticket-summary">
      <div><span>{quantity} × Standard ticket</span><b>{money(total)}</b></div>
      <div><span>Accqui booking fee</span><b className="market-ticket-summary__free">£0.00</b></div>
      <div className="market-ticket-summary__total"><span>Total</span><strong>{money(total)}</strong></div>
    </div>
    <Link className="market-button market-button--ink market-ticket-picker__cta" href={`/events/${eventId}/checkout?q=${quantity}`}>
      Get {quantity === 1 ? "ticket" : `${quantity} tickets`} · {money(total)}
    </Link>
    <p className="market-ticket-picker__fine">Tickets are reserved when you continue. Availability is confirmed at checkout.</p>
  </section>;
}
