"use client";

// One room in the Move-In Record: notes (debounced save), the photo
// uploader, and the photo grid. Each photo shows two times, honestly
// labelled: the moment it reached us (the one we vouch for) and, when the
// device included it, the device-reported capture time.

import { useCallback, useState } from "react";
import type { Database } from "@/lib/supabase/types";
import { PhotoUploader } from "@/components/record/PhotoUploader";
import {
  deleteRoom,
  updatePhotoNote,
  updateRoomNotes,
} from "@/app/record/actions";
import {
  SaveDot,
  SaveErrorBanner,
  formatDeviceMoment,
  formatMoment,
  useDebouncedSave,
} from "./shared";

type RoomRow = Database["public"]["Tables"]["move_in_rooms"]["Row"];
type PhotoRow = Database["public"]["Tables"]["move_in_photos"]["Row"];

const ROOM_NOTES_MAX = 4000;
const PHOTO_NOTE_MAX = 500;

interface RoomSectionProps {
  room: RoomRow;
  userId: string;
  photos: PhotoRow[];
  /** Signed preview URLs keyed by photo id (may lag behind `photos`). */
  urls: Record<string, string>;
  onPhotoAdded: (photo: PhotoRow) => void;
  onRoomDeleted: (roomId: string) => void;
}

export function RoomSection({
  room,
  userId,
  photos,
  urls,
  onPhotoAdded,
  onRoomDeleted,
}: RoomSectionProps) {
  // ── Notes (debounced, loudly retryable on failure) ───────────────────────
  const [notes, setNotes] = useState(room.notes ?? "");
  const saveNotes = useCallback(
    (value: string) => updateRoomNotes(room.id, value),
    [room.id],
  );
  const notesSave = useDebouncedSave(saveNotes);

  // ── Remove room (two-step confirm) ───────────────────────────────────────
  const [removeStep, setRemoveStep] = useState<"idle" | "confirm" | "removing">(
    "idle",
  );
  const [removeError, setRemoveError] = useState<string | null>(null);

  const onRemove = useCallback(async () => {
    if (removeStep === "removing") return;
    setRemoveStep("removing");
    setRemoveError(null);
    try {
      const res = await deleteRoom(room.id);
      if (res.ok) {
        onRoomDeleted(room.id);
      } else {
        setRemoveError(res.message);
        setRemoveStep("confirm");
      }
    } catch (err) {
      console.error("[record] deleteRoom threw:", err);
      setRemoveError(
        "We couldn't remove this room — it's untouched. Try again in a moment.",
      );
      setRemoveStep("confirm");
    }
  }, [removeStep, room.id, onRoomDeleted]);

  const notesId = `room-notes-${room.id}`;

  return (
    <section
      className="play-flow__card"
      style={{ marginTop: 16 }}
      aria-label={room.name}
    >
      <div
        style={{
          display: "flex",
          alignItems: "baseline",
          justifyContent: "space-between",
          gap: 12,
          marginBottom: 14,
        }}
      >
        <h3
          style={{
            margin: 0,
            fontFamily: "var(--flow-display)",
            fontSize: 18,
            fontWeight: 700,
            color: "var(--ink)",
          }}
        >
          {room.name}
        </h3>
        <SaveDot state={notesSave.state} />
      </div>

      <label className="play-field" htmlFor={notesId}>
        <span className="play-field__label">Notes for this room</span>
        <textarea
          id={notesId}
          className="play-textarea"
          value={notes}
          maxLength={ROOM_NOTES_MAX}
          placeholder="Scuffs, marks, anything already broken…"
          onChange={(e) => {
            setNotes(e.target.value);
            notesSave.schedule(e.target.value);
          }}
        />
      </label>
      {notesSave.state === "error" && notesSave.message && (
        <SaveErrorBanner message={notesSave.message} onRetry={notesSave.retry} />
      )}

      <div style={{ marginTop: 16 }}>
        <PhotoUploader
          recordId={room.record_id}
          roomId={room.id}
          userId={userId}
          onUploaded={onPhotoAdded}
        />
      </div>

      {photos.length === 0 ? (
        <p
          style={{
            margin: "14px 0 0",
            fontFamily: "var(--flow-display)",
            fontSize: 14,
            lineHeight: 1.55,
            color: "var(--muted)",
          }}
        >
          No photos here yet. Doorways, corners, floors and anything already
          damaged are all worth a shot.
        </p>
      ) : (
        <div
          style={{
            marginTop: 16,
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))",
            gap: 14,
          }}
        >
          {photos.map((photo) => (
            <PhotoCard
              key={photo.id}
              photo={photo}
              roomName={room.name}
              url={urls[photo.id]}
            />
          ))}
        </div>
      )}

      <div style={{ marginTop: 18 }}>
        {removeStep === "idle" ? (
          <button
            type="button"
            onClick={() => setRemoveStep("confirm")}
            style={quietDangerButton}
          >
            Remove room
          </button>
        ) : (
          <div
            style={{
              padding: "12px 14px",
              borderRadius: 12,
              border: "1px solid rgba(196, 21, 62, 0.25)",
              background: "rgba(196, 21, 62, 0.04)",
            }}
          >
            <p
              style={{
                margin: 0,
                fontFamily: "var(--flow-display)",
                fontSize: 14,
                lineHeight: 1.5,
                color: "var(--ink)",
              }}
            >
              {photos.length > 0
                ? `This removes ${room.name} and the ${photos.length} photo${photos.length === 1 ? "" : "s"} in it. There is no undo.`
                : `This removes ${room.name}. There is no undo.`}
            </p>
            <div style={{ display: "flex", gap: 10, marginTop: 10, flexWrap: "wrap" }}>
              <button
                type="button"
                onClick={() => void onRemove()}
                disabled={removeStep === "removing"}
                style={{
                  ...quietDangerButton,
                  border: "1px solid rgba(196, 21, 62, 0.4)",
                  borderRadius: 999,
                  padding: "8px 16px",
                  opacity: removeStep === "removing" ? 0.6 : 1,
                }}
              >
                {removeStep === "removing"
                  ? "Removing…"
                  : photos.length > 0
                    ? "Remove room and photos"
                    : "Remove room"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setRemoveStep("idle");
                  setRemoveError(null);
                }}
                disabled={removeStep === "removing"}
                className="play-flow__skip"
              >
                Keep it
              </button>
            </div>
            {removeError && (
              <p
                className="play-flow__error"
                role="alert"
                style={{ maxWidth: "none", margin: "10px 0 0", textAlign: "left" }}
              >
                {removeError}
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

const quietDangerButton: React.CSSProperties = {
  background: "none",
  border: "none",
  padding: "6px 0",
  fontFamily: "var(--flow-display)",
  fontSize: 13,
  fontWeight: 500,
  color: "var(--error)",
  cursor: "pointer",
};

// ── One photo: preview, the two honest timestamps, and a note ───────────────

function PhotoCard({
  photo,
  roomName,
  url,
}: {
  photo: PhotoRow;
  roomName: string;
  url?: string;
}) {
  const [note, setNote] = useState(photo.note ?? "");
  const saveNote = useCallback(
    (value: string) => updatePhotoNote(photo.id, value),
    [photo.id],
  );
  const noteSave = useDebouncedSave(saveNote);
  const noteId = `photo-note-${photo.id}`;
  const addedAt = formatMoment(photo.created_at);

  return (
    <figure
      style={{
        margin: 0,
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      {url ? (
        // Signed (short-lived) URL from the private bucket — next/image can't
        // optimise these and would leak the URL into its cache keys, so a
        // plain <img> is deliberate here.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={url}
          alt={`Photo in ${roomName}, added ${addedAt}`}
          style={{
            width: "100%",
            aspectRatio: "4 / 3",
            objectFit: "cover",
            borderRadius: 12,
            border: "1px solid rgba(17, 17, 17, 0.08)",
            background: "rgba(17, 17, 17, 0.04)",
          }}
        />
      ) : (
        <div
          role="img"
          aria-label={`Photo in ${roomName}, added ${addedAt} — preview unavailable`}
          style={{
            width: "100%",
            aspectRatio: "4 / 3",
            borderRadius: 12,
            border: "1px dashed rgba(17, 17, 17, 0.18)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontFamily: "var(--flow-display)",
            fontSize: 13,
            color: "var(--muted)",
            textAlign: "center",
            padding: 8,
          }}
        >
          Preview unavailable — the photo itself is saved.
        </div>
      )}
      <figcaption
        style={{
          fontFamily: "var(--flow-display)",
          fontSize: 12.5,
          lineHeight: 1.5,
          color: "var(--muted)",
        }}
      >
        <span style={{ display: "block", color: "var(--ink)" }}>
          Added {addedAt}
        </span>
        {photo.exif_taken_at && (
          <span style={{ display: "block" }}>
            Device reports taken {formatDeviceMoment(photo.exif_taken_at)}
          </span>
        )}
      </figcaption>
      <div>
        <label
          htmlFor={noteId}
          style={{
            display: "flex",
            alignItems: "baseline",
            justifyContent: "space-between",
            gap: 8,
            marginBottom: 4,
            fontFamily: "var(--flow-display)",
            fontSize: 12,
            fontWeight: 600,
            color: "var(--ink)",
          }}
        >
          Photo note (optional)
          <SaveDot state={noteSave.state} />
        </label>
        <input
          id={noteId}
          type="text"
          className="play-input"
          value={note}
          maxLength={PHOTO_NOTE_MAX}
          placeholder="e.g. crack was already there"
          onChange={(e) => {
            setNote(e.target.value);
            noteSave.schedule(e.target.value);
          }}
        />
        {noteSave.state === "error" && noteSave.message && (
          <SaveErrorBanner message={noteSave.message} onRetry={noteSave.retry} />
        )}
      </div>
    </figure>
  );
}
