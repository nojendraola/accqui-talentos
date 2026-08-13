// Room walkthrough video: format selection, limits, the session headroom rule
// and the media vocabulary.

import { describe, expect, it } from "vitest";
import {
  APPROVED_RECORDING_MIME_TYPES,
  CAPTURE_METHODS,
  MEDIA_TYPES,
  PROPERTY_VIDEO_MAX_BYTES,
  PROPERTY_VIDEO_MAX_DURATION_SECONDS,
  PROPERTY_VIDEO_MAX_EDGE_PX,
  PROPERTY_VIDEO_MIN_DURATION_SECONDS,
  PROPERTY_VIDEO_SESSION_HEADROOM_SECONDS,
  canStartWalkthrough,
  captureMethodFor,
  checkNoAudioTrack,
  checkVideoBytes,
  checkVideoDimensions,
  checkVideoDuration,
  containerForRecordingMime,
  currentStorageProvider,
  isVideoEnabled,
  resolveRecorderSupport,
} from "@/lib/property/video";
import { MOVE_IN_CAPTURE_SESSION_TTL_MINUTES } from "@/lib/property/proximity";

const T0 = new Date("2027-02-05T10:00:00Z");
const sessionExpiring = (secondsFromT0: number) => ({
  status: "ACTIVE",
  expiresAt: new Date(T0.getTime() + secondsFromT0 * 1000).toISOString(),
});

describe("recorder format selection — Safari is not an afterthought", () => {
  it("prefers VP9, then VP8, then plain WebM", () => {
    const chrome = resolveRecorderSupport((m) => m.startsWith("video/webm"));
    expect(chrome.supported).toBe(true);
    if (!chrome.supported) return;
    expect(chrome.mimeType).toBe("video/webm;codecs=vp9");
    expect(chrome.container).toBe("webm");
  });

  it("falls back to VP8 when VP9 is unavailable", () => {
    const r = resolveRecorderSupport((m) => m === "video/webm;codecs=vp8" || m === "video/webm");
    expect(r.supported).toBe(true);
    if (!r.supported) return;
    expect(r.mimeType).toBe("video/webm;codecs=vp8");
  });

  it("SELECTS MP4 for a browser that records only MP4 — the iPhone case", () => {
    // Safari cannot record WebM at all. Hard-coding Chrome's output would ship a
    // walkthrough that silently does not exist for most England renters.
    const safari = resolveRecorderSupport((m) => m.startsWith("video/mp4"));
    expect(safari.supported).toBe(true);
    if (!safari.supported) return;
    expect(safari.mimeType).toBe("video/mp4;codecs=avc1");
    expect(safari.container).toBe("mp4");
  });

  it("reports unsupported when MediaRecorder is absent — never a gallery fallback", () => {
    expect(resolveRecorderSupport(null)).toEqual({
      supported: false,
      reason: "NO_MEDIA_RECORDER",
    });
  });

  it("reports unsupported when nothing approved is offered", () => {
    expect(resolveRecorderSupport(() => false)).toEqual({
      supported: false,
      reason: "NO_APPROVED_FORMAT",
    });
  });

  it("never accepts a format the browser proposes that we did not approve", () => {
    // isTypeSupported says yes to everything; we still only pick from our list.
    const r = resolveRecorderSupport(() => true);
    expect(r.supported).toBe(true);
    if (!r.supported) return;
    expect([...APPROVED_RECORDING_MIME_TYPES]).toContain(r.mimeType);
  });

  it("survives a browser whose isTypeSupported throws", () => {
    const r = resolveRecorderSupport(() => {
      throw new Error("nope");
    });
    expect(r.supported).toBe(false);
  });

  it("maps every approved MIME to a container", () => {
    for (const m of APPROVED_RECORDING_MIME_TYPES) {
      expect(containerForRecordingMime(m)).not.toBeNull();
    }
    expect(containerForRecordingMime("video/quicktime")).toBeNull();
    expect(containerForRecordingMime("image/jpeg")).toBeNull();
  });
});

describe("duration bounds", () => {
  it("uses the documented values", () => {
    expect(PROPERTY_VIDEO_MIN_DURATION_SECONDS).toBe(5);
    expect(PROPERTY_VIDEO_MAX_DURATION_SECONDS).toBe(60);
  });

  it("accepts an ordinary room walkthrough", () => {
    expect(checkVideoDuration(20_000)).toEqual({ ok: true });
    expect(checkVideoDuration(60_000)).toEqual({ ok: true });
  });

  it("rejects a fumbled tap", () => {
    expect(checkVideoDuration(2_000)).toEqual({ ok: false, code: "TOO_SHORT" });
    expect(checkVideoDuration(0).ok).toBe(false);
  });

  it("rejects a property documentary", () => {
    expect(checkVideoDuration(15 * 60 * 1000)).toEqual({ ok: false, code: "TOO_LONG" });
  });

  it("tolerates container rounding at the ceiling but not far past it", () => {
    // The streaming shapes yield a LOWER BOUND, and container timing rarely
    // matches the wall clock exactly. Refusing a 61s clip would reject honest
    // recordings over rounding.
    expect(checkVideoDuration(61_000)).toEqual({ ok: true });
    expect(checkVideoDuration(70_000)).toEqual({ ok: false, code: "TOO_LONG" });
  });
});

describe("size and dimension bounds", () => {
  it("uses a 100 MB ceiling", () => {
    expect(PROPERTY_VIDEO_MAX_BYTES).toBe(100 * 1024 * 1024);
  });

  it("accepts a realistic clip and rejects an unreasonable one", () => {
    expect(checkVideoBytes(18 * 1024 * 1024)).toEqual({ ok: true });
    expect(checkVideoBytes(PROPERTY_VIDEO_MAX_BYTES)).toEqual({ ok: true });
    expect(checkVideoBytes(PROPERTY_VIDEO_MAX_BYTES + 1)).toEqual({ ok: false, code: "TOO_LARGE" });
    expect(checkVideoBytes(0)).toEqual({ ok: false, code: "EMPTY" });
  });

  it("bounds dimensions", () => {
    expect(checkVideoDimensions(1280, 720)).toEqual({ ok: true });
    expect(checkVideoDimensions(PROPERTY_VIDEO_MAX_EDGE_PX + 1, 720)).toEqual({
      ok: false,
      code: "EDGE_TOO_LARGE",
    });
    expect(checkVideoDimensions(16, 16)).toEqual({ ok: false, code: "EDGE_TOO_SMALL" });
    expect(checkVideoDimensions(NaN, 720).ok).toBe(false);
  });
});

describe("audio is a privacy invariant, not a preference", () => {
  it("refuses stored bytes that carry an audio track", () => {
    // Walkthroughs record with audio:false. A track present means the bytes did
    // not come from our capture path — and a microphone inside somebody's home
    // records conversations and third parties who never agreed to it.
    expect(checkNoAudioTrack(true)).toEqual({ ok: false, code: "AUDIO_PRESENT" });
    expect(checkNoAudioTrack(false)).toEqual({ ok: true });
  });
});

describe("session headroom — never record something that cannot be saved", () => {
  it("requires the max recording plus an upload allowance", () => {
    expect(PROPERTY_VIDEO_SESSION_HEADROOM_SECONDS).toBe(
      PROPERTY_VIDEO_MAX_DURATION_SECONDS + 120,
    );
  });

  it("allows a start when the session comfortably outlives the clip", () => {
    expect(canStartWalkthrough(sessionExpiring(600), T0)).toEqual({ ok: true });
  });

  it("REFUSES a start that would outlive its session", () => {
    // The failure this prevents: a good 45s walkthrough whose session died at
    // second 25, discovered only at the end, in a room the user has left.
    const d = canStartWalkthrough(sessionExpiring(90), T0);
    expect(d.ok).toBe(false);
    if (d.ok) return;
    expect(d.code).toBe("SESSION_TOO_SHORT");
    expect(d.secondsRemaining).toBe(90);
  });

  it("refuses at exactly one second under the requirement", () => {
    expect(canStartWalkthrough(sessionExpiring(PROPERTY_VIDEO_SESSION_HEADROOM_SECONDS - 1), T0).ok).toBe(false);
    expect(canStartWalkthrough(sessionExpiring(PROPERTY_VIDEO_SESSION_HEADROOM_SECONDS), T0).ok).toBe(true);
  });

  it("refuses when there is no live session at all", () => {
    expect(canStartWalkthrough(null, T0)).toMatchObject({ ok: false, code: "SESSION_NOT_LIVE" });
    expect(canStartWalkthrough({ status: "CLOSED", expiresAt: sessionExpiring(600).expiresAt }, T0))
      .toMatchObject({ ok: false, code: "SESSION_NOT_LIVE" });
    expect(canStartWalkthrough({ status: "ACTIVE", expiresAt: "not-a-date" }, T0))
      .toMatchObject({ ok: false, code: "SESSION_NOT_LIVE" });
  });

  it("headroom fits inside a fresh session, or no walkthrough could ever start", () => {
    expect(PROPERTY_VIDEO_SESSION_HEADROOM_SECONDS).toBeLessThan(
      MOVE_IN_CAPTURE_SESSION_TTL_MINUTES * 60,
    );
  });
});

describe("media vocabulary", () => {
  it("carries exactly PHOTO and VIDEO — no speculative types", () => {
    expect([...MEDIA_TYPES]).toEqual(["PHOTO", "VIDEO"]);
  });

  it("keeps the historical photo capture method rather than renaming it", () => {
    // Every committed photo row holds ACCQUI_LIVE_CAMERA. Rewriting them for
    // naming symmetry would mutate provenance an immutable table exists to
    // protect.
    expect(captureMethodFor("PHOTO")).toBe("ACCQUI_LIVE_CAMERA");
    expect(captureMethodFor("VIDEO")).toBe("ACCQUI_LIVE_VIDEO");
    expect([...CAPTURE_METHODS]).toEqual(["ACCQUI_LIVE_CAMERA", "ACCQUI_LIVE_VIDEO"]);
  });
});

describe("feature flag — video is dark until a real device proves it", () => {
  it("is OFF unless exactly 'true'", () => {
    expect(isVideoEnabled({})).toBe(false);
    expect(isVideoEnabled({ PROPERTY_MOVE_IN_VIDEO_ENABLED: "" })).toBe(false);
    expect(isVideoEnabled({ PROPERTY_MOVE_IN_VIDEO_ENABLED: "TRUE" })).toBe(false);
    expect(isVideoEnabled({ PROPERTY_MOVE_IN_VIDEO_ENABLED: "1" })).toBe(false);
    expect(isVideoEnabled({ PROPERTY_MOVE_IN_VIDEO_ENABLED: "true" })).toBe(true);
  });
});

describe("storage provider", () => {
  it("is system configuration, currently Supabase", () => {
    expect(currentStorageProvider()).toBe("SUPABASE");
  });
});
