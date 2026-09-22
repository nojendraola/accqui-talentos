"use client";

// Pair a phone: registers a device and shows its pairing code ONCE, as a QR
// code for the phone's camera and as text. The code carries the device secret,
// so it is only ever displayed on this staff screen and not kept afterwards.

import { useActionState, useMemo } from "react";
import { ticketQrMatrix } from "@/components/events/ticket-qr-matrix";
import type { ActionState } from "@/app/staff/events/[eventId]/actions";

export function PairPhoneForm({ action, eventId, disabledReason }: {
  action: (prev: ActionState, form: FormData) => Promise<ActionState>;
  eventId: string;
  disabledReason?: string;
}) {
  const [state, formAction, pending] = useActionState(action, { ok: null, message: "" });
  const qr = useMemo(() => (state.pairing ? ticketQrMatrix(state.pairing.code) : null), [state.pairing]);
  return (
    <div className="sc-form">
      <form action={formAction} className="sc-form">
        <input type="hidden" name="eventId" value={eventId} />
        <input type="hidden" name="intent" value="pair" />
        <label className="sc-field">Name for the phone<input name="label" maxLength={80} defaultValue="Door phone" /></label>
        {disabledReason ? <p className="sc-alert sc-alert--info">{disabledReason}</p> : null}
        <button type="submit" className="sc-button sc-button--secondary" disabled={pending}>
          {pending ? "Working…" : "Pair a new phone"}
        </button>
      </form>
      <div aria-live="polite">
        {state.ok === false ? <p className="sc-alert sc-alert--bad">{state.message}</p> : null}
        {state.ok && state.pairing && qr ? (
          <div className="sc-pairing" data-testid="pairing">
            <p className="sc-alert sc-alert--good">{state.message}</p>
            <svg viewBox={`0 0 ${qr.size} ${qr.size}`} className="sc-pairing-qr" role="img" aria-label={`Pairing code for ${state.pairing.label}`}
              shapeRendering="crispEdges">
              <rect width={qr.size} height={qr.size} fill="#fff" />
              <path d={qr.path} fill="#000" />
            </svg>
            <details>
              <summary>Show the pairing code as text</summary>
              <code className="sc-code" data-testid="pairing-code">{state.pairing.code}</code>
            </details>
            <p className="sc-muted">Anyone who can see this code can pair as this device until it is activated. Close this page after pairing.</p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
