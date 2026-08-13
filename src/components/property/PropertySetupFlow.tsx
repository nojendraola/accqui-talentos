"use client";

// The Move-In setup flow: address → move-in date → rooms → start.
//
// ── WHAT THIS COMPONENT IS ALLOWED TO DECIDE ───────────────────────────────
// Almost nothing. It collects a postcode, an opaque provider address id, a
// date and a room list, and hands each to a server action that re-checks
// authority, re-resolves the address from the provider, and decides
// jurisdiction. It never sends a coordinate — it never HAS one, because
// /api/address deliberately does not return latitude, longitude, UPRN or
// country. That is the trusted-coordinate rule, kept structurally.
//
// ── SCOPE IS ASKED, NEVER INFERRED ─────────────────────────────────────────
// Every room needs SHARED or PRIVATE and there is no default, here or in the
// database. A room whose scope was guessed is a privacy bug wearing the costume
// of a convenience, so an unclassified room simply cannot be submitted.
//
// ── MOBILE FIRST ───────────────────────────────────────────────────────────
// Designed at 390px and one-handed: one question per screen, a single sticky
// primary action, tap targets over 44px, no side-by-side fields.

import { useCallback, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { PlayButton } from "@/components/ui/play/PlayButton";
import { createProperty, addPropertyRooms } from "@/app/property/property-actions";
import {
  beginInspectionWork,
  createPropertyInspection,
} from "@/app/property/inspection-actions";
import { ROOM_TYPES, type RoomScope } from "@/lib/property/rooms";

interface AddressChoice {
  id: string;
  full: string;
  postcode: string;
  line1: string;
  town: string;
}

interface RoomRow {
  key: string;
  roomType: string;
  displayName: string;
  /** null until the person chooses. There is no default anywhere. */
  scope: RoomScope | null;
}

/** The rooms most homes have, offered as a starting point rather than assumed. */
const SUGGESTED: Array<{ roomType: string; displayName: string; scope: RoomScope | null }> = [
  { roomType: "kitchen", displayName: "Kitchen", scope: "SHARED" },
  { roomType: "living_room", displayName: "Living room", scope: "SHARED" },
  { roomType: "bathroom", displayName: "Bathroom", scope: "SHARED" },
  { roomType: "bedroom", displayName: "Bedroom", scope: null },
  { roomType: "hallway", displayName: "Hallway", scope: "SHARED" },
];

type Step = "address" | "date" | "rooms" | "start";

interface Props {
  existingPropertyId: string | null;
  existingPropertyLabel: string | null;
  existingRoomCount: number;
}

let rowSeq = 0;
const nextKey = () => `r${(rowSeq += 1)}`;

/**
 * The window the server will accept for a self-declared move-in, mirrored here
 * so the picker enforces it instead of the renter discovering it by refusal.
 * Kept in step with SELF_START_BACKDATE_MAX_DAYS in property-actions.ts — the
 * server is still the authority; this only stops the trap.
 */
const BACKDATE_MAX_DAYS = 365;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const TODAY = iso(new Date());
const EARLIEST_MOVE_IN = iso(new Date(Date.now() - BACKDATE_MAX_DAYS * 864e5));

export function PropertySetupFlow({
  existingPropertyId,
  existingPropertyLabel,
  existingRoomCount,
}: Props) {
  const router = useRouter();
  const errorRef = useRef<HTMLDivElement | null>(null);
  const uid = useId();

  // Someone who already has a home skips straight to rooms — re-asking for an
  // address they have already given would be the product forgetting them.
  const [step, setStep] = useState<Step>(existingPropertyId ? "rooms" : "address");
  const [propertyId, setPropertyId] = useState<string | null>(existingPropertyId);
  const [propertyLabel, setPropertyLabel] = useState<string | null>(existingPropertyLabel);

  const [postcode, setPostcode] = useState("");
  const [choices, setChoices] = useState<AddressChoice[]>([]);
  const [searched, setSearched] = useState(false);
  const [addressId, setAddressId] = useState("");
  const [startsOn, setStartsOn] = useState("");
  const [rooms, setRooms] = useState<RoomRow[]>(
    existingRoomCount > 0 ? [] : SUGGESTED.map((s) => ({ key: nextKey(), ...s })),
  );

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const showError = useCallback((message: string) => {
    setError(message);
    // Move focus to the summary so a screen reader and a sighted keyboard user
    // both learn about the failure, rather than it appearing silently above.
    requestAnimationFrame(() => errorRef.current?.focus());
  }, []);

  // ── address ──
  const search = async () => {
    setBusy(true); setError(null); setSearched(false);
    try {
      const res = await fetch(`/api/address?postcode=${encodeURIComponent(postcode)}`);
      const body = (await res.json()) as { addresses?: AddressChoice[]; error?: string };
      if (body.error) { showError(body.error); setChoices([]); return; }
      setChoices(body.addresses ?? []);
      setSearched(true);
      if ((body.addresses ?? []).length === 0) {
        showError("We couldn't find any addresses for that postcode.");
      }
    } catch {
      showError("We couldn't check that postcode just now. Please try again.");
    } finally { setBusy(false); }
  };

  // ── property ──
  const submitProperty = async () => {
    setBusy(true); setError(null);
    try {
      const res = await createProperty({ postcode, addressId, startsOn });
      if (!res.ok) { showError(res.message); return; }
      setPropertyId(res.data.propertyId);
      setPropertyLabel(choices.find((c) => c.id === addressId)?.full ?? null);
      if (res.data.resolvedExisting) {
        setNotice("You'd already added this home, so we've opened the one you have.");
      }
      setStep("rooms");
    } finally { setBusy(false); }
  };

  // ── rooms ──
  const addRoom = () =>
    setRooms((r) => [...r, { key: nextKey(), roomType: "other", displayName: "", scope: null }]);
  const removeRoom = (key: string) => setRooms((r) => r.filter((x) => x.key !== key));
  const patchRoom = (key: string, patch: Partial<RoomRow>) =>
    setRooms((r) => r.map((x) => (x.key === key ? { ...x, ...patch } : x)));

  const submitRooms = async () => {
    if (!propertyId) return;
    if (rooms.length === 0) {
      // Nothing to add is fine when rooms already exist — go straight on.
      if (existingRoomCount > 0) { setStep("start"); return; }
      showError("Add at least one room.");
      return;
    }
    const unnamed = rooms.find((r) => r.displayName.trim() === "");
    if (unnamed) { showError("Every room needs a name."); return; }
    const unscoped = rooms.find((r) => r.scope === null);
    if (unscoped) {
      showError(
        `Choose who uses ${unscoped.displayName.trim() || "each room"} — shared, or just yours.`,
      );
      return;
    }

    setBusy(true); setError(null);
    try {
      const res = await addPropertyRooms(
        propertyId,
        rooms.map((r, i) => ({
          roomType: r.roomType,
          displayName: r.displayName.trim(),
          scope: r.scope as string,
          sequence: i,
        })),
        // "Just mine" means mine. Without this the room is created PRIVATE and
        // belongs to nobody, and the dashboard shows the person who set it up
        // their own bedroom labelled as a housemate's.
        { assignPrivateToSelf: true },
      );
      if (!res.ok) { showError(res.message); return; }

      // Say so if a private room was created but not claimed, rather than
      // moving on and letting them discover it as "Housemate's room".
      const wantedPrivate = rooms.filter((r) => r.scope === "PRIVATE").length;
      if (wantedPrivate > 0 && res.data.assigned < wantedPrivate) {
        setNotice(
          "Your rooms are saved, but we couldn't mark all the private ones as yours. Tell us and we'll sort it.",
        );
      }
      setStep("start");
    } finally { setBusy(false); }
  };

  // ── inspection ──
  const startMoveIn = async () => {
    if (!propertyId) return;
    setBusy(true); setError(null);
    try {
      const res = await createPropertyInspection(propertyId);
      if (!res.ok) { showError(res.message); return; }

      // "Start" has to mean started. createPropertyInspection writes a DRAFT,
      // and every capture control on the dashboard is gated on IN_PROGRESS —
      // so without this the button opened a record that could do nothing and
      // did not say why. The walk is one server call because DRAFT -> READY ->
      // IN_PROGRESS is two hops, and a browser making both is how a record ends
      // up stranded in READY.
      const opened = await beginInspectionWork(res.data.inspectionId);
      if (!opened.ok) {
        // The record exists and is resumable, so go there rather than stranding
        // them on this screen — but say what happened instead of letting them
        // find an inert dashboard.
        setNotice("Your record is created, but we couldn't open it for photos. Open it and press Start documenting.");
      }
      router.push(`/property/${propertyId}/move-in/${res.data.inspectionId}`);
    } finally { setBusy(false); }
  };

  const STEP_ORDER: Step[] = ["address", "date", "rooms", "start"];
  const stepIndex = STEP_ORDER.indexOf(step);

  return (
    <div className="mi-setup">
      <p className="mi-setup__progress" aria-live="polite">
        Step {stepIndex + 1} of {STEP_ORDER.length}
      </p>

      {error && (
        <div
          ref={errorRef}
          tabIndex={-1}
          role="alert"
          className="mi-setup__error"
        >
          {error}
        </div>
      )}
      {notice && <p className="mi-setup__notice" role="status">{notice}</p>}

      {/* ── 1. address ── */}
      {step === "address" && (
        <section className="mi-setup__step" aria-labelledby={`${uid}-addr`}>
          <h1 id={`${uid}-addr`} className="mi-setup__h1">Where do you live?</h1>
          <p className="mi-setup__hint">
            We use your address to check you&apos;re at the property when you take
            photos. It&apos;s never shown publicly.
          </p>

          <label className="mi-field">
            <span className="mi-field__label">Postcode</span>
            <input
              className="mi-field__input"
              value={postcode}
              onChange={(e) => setPostcode(e.target.value)}
              autoComplete="postal-code"
              inputMode="text"
              spellCheck={false}
              aria-invalid={error !== null && choices.length === 0}
            />
          </label>
          <PlayButton onClick={search} disabled={busy || postcode.trim() === ""}>
            {busy ? "Looking…" : "Find my address"}
          </PlayButton>

          {searched && choices.length > 0 && (
            <fieldset className="mi-fieldset">
              <legend className="mi-fieldset__legend">Choose your address</legend>
              <div className="mi-choices">
                {choices.map((c) => (
                  <label key={c.id} className="mi-choice">
                    <input
                      type="radio"
                      name="address"
                      value={c.id}
                      checked={addressId === c.id}
                      onChange={() => setAddressId(c.id)}
                    />
                    <span>{c.full}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          {addressId !== "" && (
            <PlayButton className="mi-setup__next" onClick={() => { setError(null); setStep("date"); }}>
              Continue
            </PlayButton>
          )}
        </section>
      )}

      {/* ── 2. move-in date ── */}
      {step === "date" && (
        <section className="mi-setup__step" aria-labelledby={`${uid}-date`}>
          <h1 id={`${uid}-date`} className="mi-setup__h1">When did you move in?</h1>
          <p className="mi-setup__hint">
            Roughly is fine. It sets the period this record covers.
          </p>
          {/* NOT wrapped in a <label>. On iOS Safari a label that WRAPS a date
              input forwards its own tap to the input, which re-triggers the
              native picker and dismisses it — the field reads as refusing every
              date you choose. `htmlFor` avoids that, and is better practice
              anyway. The postcode field can stay wrapped: a text input has no
              picker to dismiss. */}
          <div className="mi-field">
            <label className="mi-field__label" htmlFor={`${uid}-date-input`}>
              Move-in date
            </label>
            <input
              id={`${uid}-date-input`}
              type="date"
              className="mi-field__input"
              value={startsOn}
              onChange={(e) => setStartsOn(e.target.value)}
              // The picker cannot offer a date the server would refuse. A bound
              // you can only discover by being rejected is not a bound, it is a
              // trap — and this one refused "I moved in last September".
              min={EARLIEST_MOVE_IN}
              max={TODAY}
              aria-describedby={`${uid}-date-hint`}
            />
          </div>
          <p id={`${uid}-date-hint`} className="mi-field__hint">
            Leave it blank if that&apos;s today. We can go back as far as{" "}
            {new Date(EARLIEST_MOVE_IN).toLocaleDateString("en-GB", {
              day: "numeric", month: "long", year: "numeric",
            })}
            .
          </p>
          <div className="mi-setup__actions">
            <PlayButton variant="ghost" onClick={() => setStep("address")}>Back</PlayButton>
            <PlayButton onClick={submitProperty} disabled={busy}>
              {busy ? "Setting up…" : "Continue"}
            </PlayButton>
          </div>
        </section>
      )}

      {/* ── 3. rooms ── */}
      {step === "rooms" && (
        <section className="mi-setup__step" aria-labelledby={`${uid}-rooms`}>
          <h1 id={`${uid}-rooms`} className="mi-setup__h1">Which rooms?</h1>
          {propertyLabel && <p className="mi-setup__address">{propertyLabel}</p>}
          <p className="mi-setup__hint">
            Add the rooms you want to document. You can change these later.
          </p>

          <ul className="mi-rooms">
            {rooms.map((r) => (
              <li key={r.key} className="mi-room">
                <label className="mi-field">
                  <span className="mi-field__label">Room name</span>
                  <input
                    className="mi-field__input"
                    value={r.displayName}
                    onChange={(e) => patchRoom(r.key, { displayName: e.target.value })}
                    aria-invalid={r.displayName.trim() === "" && error !== null}
                  />
                </label>

                <label className="mi-field">
                  <span className="mi-field__label">Type</span>
                  <select
                    className="mi-field__input"
                    value={r.roomType}
                    onChange={(e) => patchRoom(r.key, { roomType: e.target.value })}
                  >
                    {ROOM_TYPES.map((t) => (
                      <option key={t} value={t}>{t.replace(/_/g, " ")}</option>
                    ))}
                  </select>
                </label>

                <fieldset className="mi-scope">
                  <legend className="mi-scope__legend">Who uses this room?</legend>
                  <label className="mi-scope__opt">
                    <input
                      type="radio"
                      name={`scope-${r.key}`}
                      checked={r.scope === "SHARED"}
                      onChange={() => patchRoom(r.key, { scope: "SHARED" })}
                    />
                    <span>Shared — everyone in the home</span>
                  </label>
                  <label className="mi-scope__opt">
                    <input
                      type="radio"
                      name={`scope-${r.key}`}
                      checked={r.scope === "PRIVATE"}
                      onChange={() => patchRoom(r.key, { scope: "PRIVATE" })}
                    />
                    <span>Just mine — my own room</span>
                  </label>
                </fieldset>

                <button
                  type="button"
                  className="mi-room__remove"
                  onClick={() => removeRoom(r.key)}
                >
                  Remove {r.displayName.trim() || "this room"}
                </button>
              </li>
            ))}
          </ul>

          {/* Says what the implemented model actually does, and no more. */}
          <p className="mi-setup__privacy">
            Photos in a room you mark <strong>just mine</strong> stay with you —
            housemates on this property don&apos;t see them. Shared rooms follow
            Accqui&apos;s shared-evidence rules.
          </p>

          <PlayButton variant="ghost" onClick={addRoom}>Add another room</PlayButton>

          <div className="mi-setup__actions">
            <PlayButton onClick={submitRooms} disabled={busy}>
              {busy ? "Saving…" : "Continue"}
            </PlayButton>
          </div>
        </section>
      )}

      {/* ── 4. start ── */}
      {step === "start" && (
        <section className="mi-setup__step" aria-labelledby={`${uid}-start`}>
          <h1 id={`${uid}-start`} className="mi-setup__h1">Ready to start</h1>
          {propertyLabel && <p className="mi-setup__address">{propertyLabel}</p>}
          <p className="mi-setup__hint">
            We&apos;ll open your record and take you through it room by room.
          </p>
          <PlayButton onClick={startMoveIn} disabled={busy}>
            {busy ? "Opening…" : "Start your Move-In Record"}
          </PlayButton>
        </section>
      )}
    </div>
  );
}
