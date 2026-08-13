// Camera seam.
//
// One place that touches navigator.mediaDevices, so components take a provider
// and tests inject a fake.
//
// ── LIVE CAMERA ONLY ──────────────────────────────────────────────────────
// There is no file input and no gallery path anywhere in the property capture
// surface, and there must never be one. A gallery image could have been taken
// anywhere, at any time, by anyone — accepting one would quietly void the whole
// point of the proximity gate. The rule is enforced by this module being the
// only way to obtain an image.

export type CameraFailureKind =
  | "PERMISSION_DENIED"
  | "NO_CAMERA"
  | "UNSUPPORTED"
  | "IN_USE"
  | "UNKNOWN";

export type CameraResult =
  | { ok: true; stream: MediaStream }
  | { ok: false; kind: CameraFailureKind };

export interface CameraProvider {
  isSupported(): boolean;
  open(): Promise<CameraResult>;
  stop(stream: MediaStream): void;
}

/**
 * `ideal` rather than `exact` for the rear camera: on a laptop or a phone with
 * an unusual camera set, `exact` throws OverconstrainedError and the user gets
 * nothing. `ideal` prefers the rear camera and falls back to whatever exists,
 * which is the right trade for documenting a room.
 */
export const CAMERA_CONSTRAINTS: MediaStreamConstraints = {
  video: {
    facingMode: { ideal: "environment" },
    width: { ideal: 1920 },
    height: { ideal: 1080 },
  },
  audio: false,
};

function mapError(err: unknown): CameraFailureKind {
  const name = (err as { name?: string } | null)?.name ?? "";
  if (name === "NotAllowedError" || name === "SecurityError") return "PERMISSION_DENIED";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "NO_CAMERA";
  if (name === "NotReadableError" || name === "AbortError") return "IN_USE";
  return "UNKNOWN";
}

export const browserCameraProvider: CameraProvider = {
  isSupported(): boolean {
    return (
      typeof navigator !== "undefined" &&
      typeof navigator.mediaDevices?.getUserMedia === "function"
    );
  },

  async open(): Promise<CameraResult> {
    if (!this.isSupported()) return { ok: false, kind: "UNSUPPORTED" };
    try {
      const stream = await navigator.mediaDevices.getUserMedia(CAMERA_CONSTRAINTS);
      return { ok: true, stream };
    } catch (err) {
      return { ok: false, kind: mapError(err) };
    }
  },

  /**
   * Stop every track. Called on close, unmount, navigation, session expiry and
   * page hide — a camera left running is both a privacy problem and a visible
   * recording indicator the user did not ask for.
   */
  stop(stream: MediaStream): void {
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        // A track already ended throws on some engines; nothing to do.
      }
    }
  },
};

/**
 * Grab a still frame from a live video element.
 *
 * ── WHY THIS CANNOT CARRY EXIF ────────────────────────────────────────────
 * The frame is drawn into a canvas and re-encoded by `canvas.toBlob`. The
 * output is a brand-new image built from raw pixels: the canvas holds no
 * container metadata, so there is no EXIF block to inherit — no GPS tags, no
 * device serial, no original timestamp. This is a property of the pipeline, not
 * something we strip afterwards, which is exactly why capture is live-only.
 *
 * (A gallery `<input type="file">` would hand over the ORIGINAL camera file with
 * its EXIF intact, GPS included. That is a second, independent reason the
 * gallery path does not exist here.)
 *
 * Location provenance lives in the database, not in the pixels, and nothing here
 * writes coordinates into the image.
 */
export async function captureStillFrame(
  video: HTMLVideoElement,
  quality = 0.92,
): Promise<Blob | null> {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) return null;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, width, height);

  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), "image/jpeg", quality);
  });
}
