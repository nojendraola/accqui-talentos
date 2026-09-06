"use client";

// AddressLookup — the property-step address picker for the renting-review
// flow. A postcode field + "Find address" button that queries the server
// route (/api/address, which proxies Ideal Postcodes so the key stays on the
// server), then renders the returned addresses as selectable rows.
//
// It is embedded INSIDE the review flow's <form>, so:
//   - every <button> is type="button" (a bare button defaults to submit and
//     would submit the parent form);
//   - this component renders NO <form> of its own (nested forms are invalid);
//   - Enter in the postcode input triggers the lookup instead of submitting
//     the parent form.
//
// Contract: <AddressLookup onSelect={(a) => void} /> where the selected
// address is { full, postcode, area } and area = town || postcode.
//
// Play design system: play-field / play-input for the field, play-btn
// play-btn-primary for the action. The parent page provides the .dsgn-play
// scope (same as JoinForm), so the class names resolve without a wrapper.

import { useId, useRef, useState } from "react";

type Address = { full: string; postcode: string; line1: string; town: string };

type LookupResponse = {
  addresses?: Address[];
  error?: string;
  note?: string;
};

type Status = "idle" | "loading" | "results" | "empty" | "error";

export function AddressLookup({
  onSelect,
}: {
  onSelect: (a: { full: string; postcode: string; area: string }) => void;
}) {
  const [postcode, setPostcode] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [results, setResults] = useState<Address[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  // Picking an address collapses the results so a block of flats doesn't
  // leave a hundred rows to scroll past; "Change address" reopens the same
  // results without a new lookup.
  const [listOpen, setListOpen] = useState(true);
  const [manual, setManual] = useState(false);
  const [manualAddr, setManualAddr] = useState("");

  const fieldId = useId();
  // Guards against a slow response landing after a newer search started.
  const requestSeq = useRef(0);

  async function runLookup() {
    const clean = postcode.trim();
    if (!clean || status === "loading") return;

    const seq = ++requestSeq.current;
    setStatus("loading");
    setMessage(null);
    setChosen(null);
    setListOpen(true);

    try {
      const res = await fetch(
        `/api/address?postcode=${encodeURIComponent(clean)}`,
        { headers: { Accept: "application/json" } },
      );

      // Read the JSON body on both ok and non-ok responses — the route puts
      // a human-readable `error` in the body on 400 / 502.
      let body: LookupResponse = {};
      try {
        body = (await res.json()) as LookupResponse;
      } catch {
        body = {};
      }

      // A newer search superseded this one; drop the stale result.
      if (seq !== requestSeq.current) return;

      if (!res.ok) {
        setResults([]);
        setStatus("error");
        setMessage(
          body.error ?? "Address lookup is temporarily unavailable.",
        );
        return;
      }

      const addresses = Array.isArray(body.addresses) ? body.addresses : [];

      if (addresses.length === 0) {
        setResults([]);
        setStatus("empty");
        // `note` is set when lookup is not configured yet — distinct copy so
        // it doesn't read as "wrong postcode".
        setMessage(
          body.note ??
            "We could not find any addresses for that postcode. Check it and try again.",
        );
        return;
      }

      setResults(addresses);
      setStatus("results");
    } catch {
      if (seq !== requestSeq.current) return;
      setResults([]);
      setStatus("error");
      setMessage(
        "Something went wrong looking that up. Please try again in a moment.",
      );
    }
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      // Stop the keypress from submitting the parent review form.
      event.preventDefault();
      void runLookup();
    }
  }

  function handlePick(a: Address) {
    const area = a.town || a.postcode;
    setChosen(a.full);
    setListOpen(false);
    onSelect({ full: a.full, postcode: a.postcode, area });
  }

  // Manual fallback: never let the property step dead-end because the lookup
  // found nothing (bad postcode, API down, or key not configured yet).
  function handleManualUse() {
    const full = manualAddr.trim();
    if (!full) return;
    const pc = postcode.trim().toUpperCase();
    // Area is the outward postcode only, never the free-text street address —
    // the address must never reach the (public, shareable) area field. When no
    // postcode was given, leave area empty; downstream falls back to a generic
    // label rather than the address.
    const area = pc.split(/\s+/)[0] || pc;
    setChosen(full);
    onSelect({ full, postcode: pc, area });
  }

  const errorId = `${fieldId}-msg`;

  return (
    <div className="adlk">
      <style>{ADLK_CSS}</style>

      <div className="play-field">
        <label htmlFor={fieldId} className="play-field__label">
          Postcode
        </label>
        <div className="adlk__row">
          <input
            id={fieldId}
            type="text"
            inputMode="text"
            autoComplete="postal-code"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="e.g. SW1A 2AA"
            value={postcode}
            onChange={(e) => setPostcode(e.target.value)}
            onKeyDown={handleKeyDown}
            aria-invalid={status === "error"}
            aria-describedby={message ? errorId : undefined}
            className={`play-input${status === "error" ? " play-input--error" : ""}`}
          />
          <button
            type="button"
            onClick={() => void runLookup()}
            disabled={status === "loading" || postcode.trim() === ""}
            className="play-btn play-btn-primary adlk__find"
          >
            {status === "loading" ? "Searching…" : "Find address"}
          </button>
        </div>
      </div>

      {/* Manual fallback so the flow never dead-ends. Hidden once an address
          has been picked from the results - "Change address" covers that. */}
      {chosen && !listOpen ? null : !manual ? (
        <button
          type="button"
          onClick={() => setManual(true)}
          className="adlk__manual-toggle"
        >
          Can&apos;t find it? Enter your address manually
        </button>
      ) : (
        <div className="adlk__manual">
          <label htmlFor={`${fieldId}-manual`} className="play-field__label">
            Your address
          </label>
          <input
            id={`${fieldId}-manual`}
            type="text"
            value={manualAddr}
            onChange={(e) => setManualAddr(e.target.value)}
            placeholder="Flat, building, street, town"
            className="play-input"
          />
          <button
            type="button"
            onClick={handleManualUse}
            disabled={manualAddr.trim() === ""}
            className="play-btn play-btn-primary adlk__manual-use"
          >
            Use this address
          </button>
        </div>
      )}

      {/* Status / empty / error messaging. */}
      {(status === "empty" || status === "error") && message && (
        <p
          id={errorId}
          role={status === "error" ? "alert" : "status"}
          aria-live="polite"
          className={
            status === "error" ? "play-field__error" : "play-field__helper"
          }
          style={{ marginTop: "var(--space-3)" }}
        >
          {message}
        </p>
      )}

      {/* Collapsed after a pick: the parent shows the chosen address; this
          just offers a way back to the same list. */}
      {status === "results" && results.length > 0 && !listOpen && (
        <button
          type="button"
          onClick={() => setListOpen(true)}
          className="adlk__manual-toggle"
        >
          Change address
        </button>
      )}

      {/* Results. */}
      {status === "results" && results.length > 0 && listOpen && (
        <div className="adlk__results" role="listbox" aria-label="Matching addresses">
          {results.map((a, i) => {
            const isChosen = chosen === a.full;
            return (
              <button
                key={`${a.full}-${i}`}
                type="button"
                role="option"
                aria-selected={isChosen}
                onClick={() => handlePick(a)}
                className={`adlk__option${isChosen ? " adlk__option--chosen" : ""}`}
              >
                <span className="adlk__option-full">{a.full}</span>
                <span className="adlk__option-meta">
                  {[a.town, a.postcode].filter(Boolean).join(" · ")}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// Scoped styles for the parts with no shared class (the input+button row and
// the results list). Uses Play tokens so it tracks the design system. Kept
// inline to keep this component self-contained per the file-ownership rule.
const ADLK_CSS = `
.dsgn-play .adlk__row {
  display: flex;
  gap: var(--space-2);
  align-items: stretch;
  flex-wrap: wrap;
}
.dsgn-play .adlk__row .play-input {
  flex: 1 1 200px;
  min-width: 0;
}
.dsgn-play .adlk__find {
  flex: 0 0 auto;
  align-self: stretch;
  min-height: 44px;
  white-space: nowrap;
}
.dsgn-play .adlk__results {
  margin-top: var(--space-3);
  display: flex;
  flex-direction: column;
  border: 1px solid var(--line-2);
  border-radius: var(--r-card);
  background: var(--card);
  overflow: hidden;
}
.dsgn-play .adlk__option {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  text-align: left;
  padding: 12px 16px;
  background: transparent;
  border: 0;
  border-top: 1px solid var(--line);
  cursor: pointer;
  font-family: var(--font-sans);
  color: var(--ink);
  transition: background var(--dur-fast) var(--ease-out);
}
.dsgn-play .adlk__option:first-child {
  border-top: 0;
}
.dsgn-play .adlk__option:hover {
  background: var(--paper-2);
}
.dsgn-play .adlk__option:focus-visible {
  outline: 2px solid var(--blue);
  outline-offset: -2px;
  background: var(--blue-tint);
}
.dsgn-play .adlk__option--chosen,
.dsgn-play .adlk__option--chosen:hover {
  background: var(--blue-tint-2);
}
.dsgn-play .adlk__option-full {
  font-size: var(--fs-body);
  line-height: 1.4;
}
.dsgn-play .adlk__option-meta {
  font-family: var(--font-mono);
  font-size: var(--fs-mono-xs);
  letter-spacing: var(--track-mono);
  text-transform: uppercase;
  color: var(--muted);
}
.dsgn-play .adlk__manual-toggle {
  margin-top: var(--space-2);
  background: none;
  border: 0;
  padding: 0;
  cursor: pointer;
  font-family: var(--font-sans);
  font-size: var(--fs-body-sm);
  color: var(--blue-ink);
  text-decoration: underline;
  text-underline-offset: 3px;
}
.dsgn-play .adlk__manual {
  margin-top: var(--space-3);
  display: grid;
  gap: var(--space-2);
}
.dsgn-play .adlk__manual-use {
  justify-self: start;
}
`;
