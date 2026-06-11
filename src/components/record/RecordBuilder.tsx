"use client";

// The Move-In Record builder. One record per user (v1):
//
//   no record  → create form (address, city, postcode, move-in date)
//   record     → details card · rooms (notes + photos) · review & export ·
//                quiet delete at the bottom
//
// State lives here after the server page hands over the initial load; every
// mutation goes through the server actions in src/app/record/actions.ts,
// which re-check the session and ownership on each call.
//
// The PDF export is an OUTPUT only — nothing in the record's state depends
// on whether it succeeds.

import { useCallback, useEffect, useRef, useState } from "react";
import { Logo } from "@/components/ui/Logo";
import { supabaseBrowser } from "@/lib/supabase/client";
import { UPLOAD_LIMITS } from "@/lib/constants/uploads";
import type { Database } from "@/lib/supabase/types";
import {
  addRoom,
  createRecord,
  deleteRecord,
  updateRecord,
} from "@/app/record/actions";
import { RoomSection } from "./RoomSection";
import {
  SaveDot,
  SaveErrorBanner,
  formatMoment,
  useDebouncedSave,
} from "./shared";

type RecordRow = Database["public"]["Tables"]["move_in_records"]["Row"];
type RoomRow = Database["public"]["Tables"]["move_in_rooms"]["Row"];
type PhotoRow = Database["public"]["Tables"]["move_in_photos"]["Row"];

const SUGGESTED_ROOMS = [
  "Kitchen",
  "Bathroom",
  "Bedroom",
  "Living room",
  "Hallway",
] as const;

const PDF_FAIL_MSG =
  "The PDF didn't generate — your record and photos are safe and unchanged. Try again in a moment.";

interface RecordBuilderProps {
  userId: string;
  initialRecord: RecordRow | null;
  initialRooms: RoomRow[];
  initialPhotos: PhotoRow[];
}

export function RecordBuilder({
  userId,
  initialRecord,
  initialRooms,
  initialPhotos,
}: RecordBuilderProps) {
  const [record, setRecord] = useState<RecordRow | null>(initialRecord);
  const [rooms, setRooms] = useState<RoomRow[]>(initialRooms);
  const [photos, setPhotos] = useState<PhotoRow[]>(initialPhotos);

  // ── Signed preview URLs (private bucket → short-lived links) ─────────────
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [previewsFailed, setPreviewsFailed] = useState(false);
  const supabaseRef = useRef<ReturnType<typeof supabaseBrowser> | null>(null);

  useEffect(() => {
    const missing = photos.filter((p) => !urls[p.id]);
    if (missing.length === 0) return;
    let cancelled = false;
    (async () => {
      try {
        if (!supabaseRef.current) supabaseRef.current = supabaseBrowser();
        const { data, error } = await supabaseRef.current.storage
          .from(UPLOAD_LIMITS.movein.bucket)
          .createSignedUrls(
            missing.map((p) => p.storage_path),
            60 * 60,
          );
        if (cancelled) return;
        if (error || !data) {
          setPreviewsFailed(true);
          return;
        }
        setUrls((prev) => {
          const next = { ...prev };
          data.forEach((entry, i) => {
            if (entry.signedUrl) next[missing[i].id] = entry.signedUrl;
          });
          return next;
        });
        if (data.some((entry) => !entry.signedUrl)) setPreviewsFailed(true);
      } catch (err) {
        console.error("[record] signing preview URLs failed:", err);
        if (!cancelled) setPreviewsFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [photos, urls]);

  // ── Create form ───────────────────────────────────────────────────────────
  const [addressLine, setAddressLine] = useState("");
  const [city, setCity] = useState("Leeds");
  const [postcode, setPostcode] = useState("");
  const [moveInDate, setMoveInDate] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [deletedNote, setDeletedNote] = useState<string | null>(null);

  const onCreate = useCallback(async () => {
    if (creating) return;
    if (!addressLine.trim()) {
      setCreateError("We need the first line of your address.");
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const res = await createRecord({
        address_line: addressLine.trim(),
        city: city.trim() || null,
        postcode: postcode.trim() || null,
        move_in_date: moveInDate || null,
      });
      if (res.ok) {
        setRecord(res.record);
        setDeletedNote(null);
      } else {
        setCreateError(res.message);
      }
    } catch (err) {
      console.error("[record] createRecord threw:", err);
      setCreateError(
        "We couldn't create your record — nothing was saved. Give it a moment and try again.",
      );
    } finally {
      setCreating(false);
    }
  }, [creating, addressLine, city, postcode, moveInDate]);

  // ── Add room ──────────────────────────────────────────────────────────────
  const [customRoom, setCustomRoom] = useState("");
  const [addingRoom, setAddingRoom] = useState(false);
  const [addRoomError, setAddRoomError] = useState<string | null>(null);

  const onAddRoom = useCallback(
    async (name: string) => {
      if (!record || addingRoom) return;
      const trimmed = name.trim();
      if (!trimmed) {
        setAddRoomError('Give the room a name — even just "Hall" works.');
        return;
      }
      setAddingRoom(true);
      setAddRoomError(null);
      try {
        const res = await addRoom(record.id, trimmed);
        if (res.ok) {
          setRooms((prev) => [...prev, res.room]);
          setCustomRoom("");
        } else {
          setAddRoomError(res.message);
        }
      } catch (err) {
        console.error("[record] addRoom threw:", err);
        setAddRoomError(
          "We couldn't add that room — nothing was saved. Try again in a moment.",
        );
      } finally {
        setAddingRoom(false);
      }
    },
    [record, addingRoom],
  );

  const onPhotoAdded = useCallback((photo: PhotoRow) => {
    setPhotos((prev) => [...prev, photo]);
  }, []);

  const onRoomDeleted = useCallback((roomId: string) => {
    setRooms((prev) => prev.filter((r) => r.id !== roomId));
    setPhotos((prev) => prev.filter((p) => p.room_id !== roomId));
  }, []);

  // ── Export (output only — never a dependency of record state) ────────────
  const [exportState, setExportState] = useState<
    "idle" | "working" | "done" | "error"
  >("idle");

  const onExport = useCallback(async () => {
    if (exportState === "working") return;
    setExportState("working");
    try {
      const res = await fetch("/api/record/pdf");
      if (!res.ok) throw new Error(`pdf export returned ${res.status}`);
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objectUrl;
      a.download = "move-in-record.pdf";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objectUrl);
      setExportState("done");
    } catch (err) {
      console.error("[record] PDF export failed:", err);
      setExportState("error");
    }
  }, [exportState]);

  // ── Delete record (two-step confirm) ─────────────────────────────────────
  const [deleteStep, setDeleteStep] = useState<"idle" | "confirm" | "deleting">(
    "idle",
  );
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const onDelete = useCallback(async () => {
    if (!record || deleteStep === "deleting") return;
    setDeleteStep("deleting");
    setDeleteError(null);
    try {
      const res = await deleteRecord(record.id);
      if (res.ok) {
        setRecord(null);
        setRooms([]);
        setPhotos([]);
        setUrls({});
        setPreviewsFailed(false);
        setDeleteStep("idle");
        setExportState("idle");
        setAddressLine("");
        setCity("Leeds");
        setPostcode("");
        setMoveInDate("");
        setDeletedNote(
          res.mismatch
            ? `The record is deleted. We removed ${res.filesRemoved} photo files where we expected ${res.photoRows} — the difference is logged on our side.`
            : res.photoRows > 0
              ? `Deleted. The record and its ${res.photoRows} photo${res.photoRows === 1 ? "" : "s"} are gone.`
              : "Deleted. The record is gone.",
        );
      } else {
        setDeleteError(res.message);
        setDeleteStep("confirm");
      }
    } catch (err) {
      console.error("[record] deleteRecord threw:", err);
      setDeleteError(
        "Deleting didn't finish — refresh the page to see where things stand.",
      );
      setDeleteStep("confirm");
    }
  }, [record, deleteStep]);

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="dsgn-play">
      <a href="#record-main" className="play-skip">
        Skip to content
      </a>
      <div className="play-flow">
        <div className="play-flow__top">
          <div className="play-flow__top-row">
            <span
              style={{
                fontFamily: "var(--flow-display)",
                fontSize: 14,
                fontWeight: 600,
                color: "var(--muted)",
              }}
            >
              Your record
            </span>
            <Logo variant="lockup" size="sm" href="/" ariaLabel="Accqui — home" />
            <div aria-hidden="true" />
          </div>
        </div>

        <main id="record-main" className="play-flow__main">
          <div
            className="play-flow__col"
            style={{ maxWidth: 720, textAlign: "left" }}
          >
            {/* Called as functions, NOT as <JSX/> elements: as elements they
                would be a brand-new component type on every render, and React
                would remount the subtree (dropping input focus + child state)
                on each keystroke. As plain calls they're just markup helpers. */}
            {record ? renderBuilder() : renderCreateScreen()}
          </div>
        </main>
      </div>
    </div>
  );

  // Inner render helpers — defined inside the component so they close over
  // state without prop-drilling. They use no hooks of their own.
  function renderCreateScreen() {
    return (
      <div className="play-flow__screen">
        {deletedNote && (
          <p
            role="status"
            style={{
              margin: "0 0 18px",
              padding: "12px 16px",
              borderRadius: 12,
              background: "rgba(45, 91, 255, 0.06)",
              fontFamily: "var(--flow-display)",
              fontSize: 14,
              color: "var(--ink)",
            }}
          >
            {deletedNote}
          </p>
        )}
        <h1
          className="play-flow__heading"
          style={{ textAlign: "center" }}
        >
          Start your move-in record.
        </h1>
        <div className="play-flow__card">
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <label className="play-field" htmlFor="rec-address">
              <span className="play-field__label">Address line</span>
              <input
                id="rec-address"
                type="text"
                className="play-input"
                value={addressLine}
                maxLength={200}
                autoComplete="address-line1"
                placeholder="14 Example Terrace"
                onChange={(e) => {
                  setAddressLine(e.target.value);
                  setCreateError(null);
                }}
              />
            </label>
            <label className="play-field" htmlFor="rec-city">
              <span className="play-field__label">Town or city</span>
              <input
                id="rec-city"
                type="text"
                className="play-input"
                value={city}
                maxLength={120}
                autoComplete="address-level2"
                onChange={(e) => setCity(e.target.value)}
              />
            </label>
            <label className="play-field" htmlFor="rec-postcode">
              <span className="play-field__label">Postcode (optional)</span>
              <input
                id="rec-postcode"
                type="text"
                className="play-input"
                value={postcode}
                maxLength={12}
                autoComplete="postal-code"
                onChange={(e) => setPostcode(e.target.value)}
              />
            </label>
            <label className="play-field" htmlFor="rec-date">
              <span className="play-field__label">Move-in date</span>
              <input
                id="rec-date"
                type="date"
                className="play-input"
                value={moveInDate}
                onChange={(e) => setMoveInDate(e.target.value)}
              />
            </label>
          </div>
        </div>
        <div className="play-flow__helper">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="8" cy="8" r="7" stroke="currentColor" strokeWidth="1.5" />
            <path d="M8 7v4M8 5v.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <span>
            Photograph your home as you found it, room by room. Every photo is
            timestamped the moment it reaches us — that&apos;s the time we can
            vouch for.
          </span>
        </div>
        {createError && (
          <p className="play-flow__error" role="alert" style={{ textAlign: "left" }}>
            {createError}
          </p>
        )}
        <div className="play-flow__cta-row">
          <button
            type="button"
            className="play-flow__cta"
            onClick={() => void onCreate()}
            disabled={creating}
          >
            {creating ? "Creating…" : "Create my record"}
            <span className="play-flow__cta__arrow" aria-hidden="true">
              →
            </span>
          </button>
        </div>
      </div>
    );
  }

  function renderBuilder() {
    if (!record) return null;
    return (
      <div className="play-flow__screen">
        <h1 className="play-flow__heading" style={{ marginBottom: 6 }}>
          Your move-in record.
        </h1>
        <p
          style={{
            margin: "0 0 20px",
            fontFamily: "var(--flow-display)",
            fontSize: 14.5,
            color: "var(--muted)",
          }}
        >
          {record.address_line}
          {record.city ? `, ${record.city}` : ""}
        </p>

        {/* Keyed by record id: after delete-then-recreate the card must
            re-initialise from the new record, not keep the old field state. */}
        <DetailsCard key={record.id} record={record} />

        <h2 style={sectionHeading}>Rooms</h2>
        {rooms.length === 0 && (
          <p
            style={{
              margin: "0 0 12px",
              fontFamily: "var(--flow-display)",
              fontSize: 14.5,
              lineHeight: 1.55,
              color: "var(--muted)",
            }}
          >
            No rooms yet. Kitchen is a good place to start — add a room and
            start photographing.
          </p>
        )}
        <div className="play-flow__card" style={{ marginBottom: 4 }}>
          <p
            style={{
              margin: "0 0 10px",
              fontFamily: "var(--flow-display)",
              fontSize: 13,
              fontWeight: 600,
              color: "var(--ink)",
            }}
          >
            Add a room
          </p>
          <div className="play-chip-group" style={{ marginBottom: 12 }}>
            {SUGGESTED_ROOMS.map((name) => (
              <button
                key={name}
                type="button"
                className="play-chip"
                disabled={addingRoom}
                onClick={() => void onAddRoom(name)}
              >
                {name}
              </button>
            ))}
          </div>
          <label className="play-field" htmlFor="rec-custom-room">
            <span className="play-field__label">Add your own room</span>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <input
                id="rec-custom-room"
                type="text"
                className="play-input"
                style={{ flex: "1 1 200px", width: "auto" }}
                value={customRoom}
                maxLength={80}
                placeholder="e.g. Box room"
                onChange={(e) => {
                  setCustomRoom(e.target.value);
                  setAddRoomError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void onAddRoom(customRoom);
                  }
                }}
              />
              <button
                type="button"
                className="play-btn play-btn-ghost play-btn--sm"
                disabled={addingRoom}
                onClick={() => void onAddRoom(customRoom)}
              >
                {addingRoom ? "Adding…" : "Add room"}
              </button>
            </div>
          </label>
          {addRoomError && (
            <p
              className="play-flow__error"
              role="alert"
              style={{ maxWidth: "none", margin: "10px 0 0", textAlign: "left" }}
            >
              {addRoomError}
            </p>
          )}
        </div>

        {previewsFailed && (
          <p
            className="play-flow__error"
            role="alert"
            style={{ maxWidth: "none", margin: "12px 0 0", textAlign: "left" }}
          >
            Photo previews didn&apos;t load — refresh the page to try again.
            The photos themselves are safe and unchanged.
          </p>
        )}

        {rooms.map((room) => (
          <RoomSection
            key={room.id}
            room={room}
            userId={userId}
            photos={photos.filter((p) => p.room_id === room.id)}
            urls={urls}
            onPhotoAdded={onPhotoAdded}
            onRoomDeleted={onRoomDeleted}
          />
        ))}

        <h2 style={sectionHeading}>Review &amp; export</h2>
        <div className="play-flow__card">
          <p
            style={{
              margin: 0,
              fontFamily: "var(--flow-display)",
              fontSize: 14.5,
              lineHeight: 1.55,
              color: "var(--ink)",
            }}
          >
            Your record so far: {rooms.length} room
            {rooms.length === 1 ? "" : "s"}, {photos.length} photo
            {photos.length === 1 ? "" : "s"}. Each photo carries the time it
            reached us.
          </p>
          {record.last_exported_at && (
            <p
              style={{
                margin: "8px 0 0",
                fontFamily: "var(--flow-display)",
                fontSize: 13,
                color: "var(--muted)",
              }}
            >
              Last exported {formatMoment(record.last_exported_at)}
            </p>
          )}
          <div style={{ marginTop: 14 }}>
            <button
              type="button"
              className="play-btn play-btn-primary"
              onClick={() => void onExport()}
              disabled={exportState === "working"}
            >
              {exportState === "working" ? "Preparing your PDF…" : "Export as PDF"}
            </button>
          </div>
          {exportState === "done" && (
            <p
              role="status"
              style={{
                margin: "10px 0 0",
                fontFamily: "var(--flow-display)",
                fontSize: 13.5,
                color: "var(--muted)",
              }}
            >
              PDF downloaded.
            </p>
          )}
          {exportState === "error" && (
            <p
              className="play-flow__error"
              role="alert"
              style={{ maxWidth: "none", margin: "10px 0 0", textAlign: "left" }}
            >
              {PDF_FAIL_MSG}
            </p>
          )}
        </div>

        <div style={{ marginTop: 40, paddingTop: 16, borderTop: "1px solid rgba(17, 17, 17, 0.08)" }}>
          {deleteStep === "idle" ? (
            <button
              type="button"
              onClick={() => setDeleteStep("confirm")}
              style={{
                background: "none",
                border: "none",
                padding: "6px 0",
                fontFamily: "var(--flow-display)",
                fontSize: 13,
                fontWeight: 500,
                color: "var(--muted)",
                textDecoration: "underline",
                cursor: "pointer",
              }}
            >
              Delete this record
            </button>
          ) : (
            <div
              style={{
                padding: "14px 16px",
                borderRadius: 12,
                border: "1px solid rgba(196, 21, 62, 0.25)",
                background: "rgba(196, 21, 62, 0.04)",
              }}
            >
              <p
                style={{
                  margin: 0,
                  fontFamily: "var(--flow-display)",
                  fontSize: 14.5,
                  lineHeight: 1.5,
                  fontWeight: 600,
                  color: "var(--ink)",
                }}
              >
                This deletes the record and every photo in it. There is no
                undo.
              </p>
              <div style={{ display: "flex", gap: 10, marginTop: 12, flexWrap: "wrap" }}>
                <button
                  type="button"
                  onClick={() => void onDelete()}
                  disabled={deleteStep === "deleting"}
                  style={{
                    background: "none",
                    border: "1px solid rgba(196, 21, 62, 0.4)",
                    borderRadius: 999,
                    padding: "8px 16px",
                    fontFamily: "var(--flow-display)",
                    fontSize: 13.5,
                    fontWeight: 600,
                    color: "var(--error)",
                    cursor: "pointer",
                    opacity: deleteStep === "deleting" ? 0.6 : 1,
                  }}
                >
                  {deleteStep === "deleting"
                    ? "Deleting…"
                    : "Delete record and photos"}
                </button>
                <button
                  type="button"
                  className="play-flow__skip"
                  disabled={deleteStep === "deleting"}
                  onClick={() => {
                    setDeleteStep("idle");
                    setDeleteError(null);
                  }}
                >
                  Keep my record
                </button>
              </div>
              {deleteError && (
                <p
                  className="play-flow__error"
                  role="alert"
                  style={{ maxWidth: "none", margin: "10px 0 0", textAlign: "left" }}
                >
                  {deleteError}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }
}

const sectionHeading: React.CSSProperties = {
  margin: "28px 0 12px",
  fontFamily: "var(--flow-display)",
  fontSize: 17,
  fontWeight: 700,
  letterSpacing: "-0.01em",
  color: "var(--ink)",
};

// ── Details card: address / dates / whole-home notes, debounced save ────────

function DetailsCard({ record }: { record: RecordRow }) {
  const [fields, setFields] = useState({
    address_line: record.address_line,
    city: record.city ?? "",
    postcode: record.postcode ?? "",
    move_in_date: record.move_in_date ?? "",
    notes: record.notes ?? "",
  });

  const save = useCallback(
    async (value: typeof fields) => {
      if (!value.address_line.trim()) {
        return {
          ok: false as const,
          message:
            "The address can't be empty — the last saved address still stands.",
        };
      }
      return updateRecord({
        recordId: record.id,
        address_line: value.address_line,
        city: value.city,
        postcode: value.postcode,
        move_in_date: value.move_in_date || null,
        notes: value.notes,
      });
    },
    [record.id],
  );
  const detailsSave = useDebouncedSave(save);

  const update = (patch: Partial<typeof fields>) => {
    const next = { ...fields, ...patch };
    setFields(next);
    detailsSave.schedule(next);
  };

  return (
    <section className="play-flow__card" aria-label="Address and dates">
      <div
        style={{
          display: "flex",
          alignItems: "baseline",
          justifyContent: "space-between",
          gap: 12,
          marginBottom: 14,
        }}
      >
        <h2
          style={{
            margin: 0,
            fontFamily: "var(--flow-display)",
            fontSize: 16,
            fontWeight: 700,
            color: "var(--ink)",
          }}
        >
          The basics
        </h2>
        <SaveDot state={detailsSave.state} />
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <label className="play-field" htmlFor="det-address">
          <span className="play-field__label">Address line</span>
          <input
            id="det-address"
            type="text"
            className="play-input"
            value={fields.address_line}
            maxLength={200}
            autoComplete="address-line1"
            onChange={(e) => update({ address_line: e.target.value })}
          />
        </label>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          <label className="play-field" htmlFor="det-city" style={{ flex: "1 1 180px" }}>
            <span className="play-field__label">Town or city</span>
            <input
              id="det-city"
              type="text"
              className="play-input"
              value={fields.city}
              maxLength={120}
              autoComplete="address-level2"
              onChange={(e) => update({ city: e.target.value })}
            />
          </label>
          <label className="play-field" htmlFor="det-postcode" style={{ flex: "1 1 140px" }}>
            <span className="play-field__label">Postcode (optional)</span>
            <input
              id="det-postcode"
              type="text"
              className="play-input"
              value={fields.postcode}
              maxLength={12}
              autoComplete="postal-code"
              onChange={(e) => update({ postcode: e.target.value })}
            />
          </label>
          <label className="play-field" htmlFor="det-date" style={{ flex: "1 1 160px" }}>
            <span className="play-field__label">Move-in date</span>
            <input
              id="det-date"
              type="date"
              className="play-input"
              value={fields.move_in_date}
              onChange={(e) => update({ move_in_date: e.target.value })}
            />
          </label>
        </div>
        <label className="play-field" htmlFor="det-notes">
          <span className="play-field__label">Notes about the home (optional)</span>
          <textarea
            id="det-notes"
            className="play-textarea"
            value={fields.notes}
            maxLength={8000}
            placeholder="Anything that isn't tied to one room — meter readings, keys, how you found the place…"
            onChange={(e) => update({ notes: e.target.value })}
          />
        </label>
      </div>
      {detailsSave.state === "error" && detailsSave.message && (
        <SaveErrorBanner
          message={detailsSave.message}
          onRetry={detailsSave.retry}
        />
      )}
    </section>
  );
}
