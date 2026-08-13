// The video probe, against REAL container fixtures.
//
// The fixtures are committed deliberately. A probe tested only against bytes the
// test itself synthesised proves nothing about the shapes browsers actually
// emit, and the two that matter most — streaming WebM and fragmented MP4 — are
// exactly the ones whose header duration is missing or zero.
//
// Ground truth from ffprobe (recorded when the fixtures were generated):
//   vp8-seekable.webm    vp8  320x240  6.000s
//   vp9-seekable.webm    vp9  320x240  6.000s
//   vp8-streaming.webm   vp8  320x240  duration N/A  ← ffprobe cannot read it either
//   h264.mp4             h264 320x240  6.000s
//   h264-fragmented.mp4  h264 320x240  6.000s (mvhd says 0)
//   with-audio.webm      vp8 + opus    6.008s
//
// Sized 320x240 deliberately: it clears PROPERTY_VIDEO_MIN_EDGE_PX, so the
// fixtures exercise the real dimension policy instead of tripping its floor.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ALLOWED_VIDEO_CODECS,
  probeVideo,
  sniffContainer,
} from "@/lib/property/video-probe";

const DIR = join(__dirname, "..", "fixtures", "video");
const load = (name: string) => new Uint8Array(readFileSync(join(DIR, name)));

describe("container sniffing — magic bytes, not file names", () => {
  it("recognises WebM by its EBML signature", () => {
    expect(sniffContainer(load("vp8-seekable.webm"))).toBe("webm");
    expect(sniffContainer(load("vp8-streaming.webm"))).toBe("webm");
  });

  it("recognises MP4 by its ftyp brand", () => {
    expect(sniffContainer(load("h264.mp4"))).toBe("mp4");
    expect(sniffContainer(load("h264-fragmented.mp4"))).toBe("mp4");
  });

  it("refuses things that are not video, whatever they were called", () => {
    expect(sniffContainer(load("not-video.html"))).toBeNull();
    expect(sniffContainer(load("random-bytes.bin"))).toBeNull();
    expect(sniffContainer(new Uint8Array(0))).toBeNull();
  });
});

describe("probeVideo — seekable containers", () => {
  it("reads VP8 WebM from the header", () => {
    const r = probeVideo(load("vp8-seekable.webm"));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.probe.container).toBe("webm");
    expect(r.probe.videoCodec).toBe("vp8");
    expect(r.probe.width).toBe(320);
    expect(r.probe.height).toBe(240);
    expect(r.probe.durationSource).toBe("header");
    expect(r.probe.durationMs).toBeGreaterThan(5500);
    expect(r.probe.durationMs).toBeLessThan(6500);
  });

  it("reads VP9 WebM", () => {
    const r = probeVideo(load("vp9-seekable.webm"));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.probe.videoCodec).toBe("vp9");
    expect(r.probe.width).toBe(320);
  });

  it("reads H.264 MP4 from mvhd", () => {
    const r = probeVideo(load("h264.mp4"));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.probe.container).toBe("mp4");
    expect(r.probe.videoCodec).toBe("avc1");
    expect(r.probe.width).toBe(320);
    expect(r.probe.height).toBe(240);
    expect(r.probe.durationSource).toBe("header");
    expect(r.probe.durationMs).toBeGreaterThan(5500);
  });
});

describe("probeVideo — THE SHAPES BROWSERS ACTUALLY EMIT", () => {
  // These two are the reason the probe has fallback paths at all.
  it("recovers duration from a STREAMING WebM whose header has none", () => {
    const r = probeVideo(load("vp8-streaming.webm"));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.probe.durationSource).toBe("scan");
    // A cluster scan yields the START of the final cluster, so it is a LOWER
    // BOUND — close to, but never above, the true duration.
    expect(r.probe.durationMs).toBeGreaterThan(4000);
    expect(r.probe.durationMs).toBeLessThanOrEqual(6100);
    expect(r.probe.videoCodec).toBe("vp8");
    expect(r.probe.width).toBe(320);
  });

  it("recovers duration from a FRAGMENTED MP4 whose mvhd says zero", () => {
    const r = probeVideo(load("h264-fragmented.mp4"));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.probe.videoCodec).toBe("avc1");
    expect(r.probe.width).toBe(320);
    expect(r.probe.height).toBe(240);
    expect(r.probe.durationMs).toBeGreaterThan(4000);
  });
});

describe("probeVideo — audio detection", () => {
  it("NOTICES an audio track, so an unexpected microphone capture is visible", () => {
    // Walkthrough video is recorded with audio:false. If a track shows up here,
    // the bytes did not come from our capture path and the flow must not treat
    // them as ordinary evidence.
    const r = probeVideo(load("with-audio.webm"));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.probe.hasAudioTrack).toBe(true);
  });

  it("reports no audio track for the walkthrough shape", () => {
    const r = probeVideo(load("vp8-seekable.webm"));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.probe.hasAudioTrack).toBe(false);
  });
});

describe("probeVideo — refusals", () => {
  it("refuses empty input", () => {
    expect(probeVideo(new Uint8Array(0))).toEqual({ ok: false, code: "EMPTY" });
  });

  it("refuses HTML that claims to be a video", () => {
    // The polyglot / MIME-spoof case: a signed upload URL takes whatever bytes
    // it is given, so the header is worthless and only the content decides.
    const r = probeVideo(load("not-video.html"));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.code).toBe("UNKNOWN_CONTAINER");
  });

  it("refuses random bytes", () => {
    const r = probeVideo(load("random-bytes.bin"));
    expect(r.ok).toBe(false);
  });

  it("refuses a truncated container rather than guessing", () => {
    const full = load("vp8-seekable.webm");
    const truncated = full.slice(0, 200);
    const r = probeVideo(truncated);
    expect(r.ok).toBe(false);
  });

  it("refuses a valid signature followed by garbage", () => {
    const bad = new Uint8Array(512);
    bad.set([0x1a, 0x45, 0xdf, 0xa3], 0);
    for (let i = 4; i < bad.length; i++) bad[i] = 0xff;
    const r = probeVideo(bad);
    expect(r.ok).toBe(false);
  });

  it("never throws, whatever it is handed", () => {
    const inputs = [
      new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]),
      new Uint8Array([0, 0, 0, 1, 0x66, 0x74, 0x79, 0x70]),
      new Uint8Array(Array.from({ length: 300 }, (_, i) => i % 256)),
    ];
    for (const input of inputs) {
      expect(() => probeVideo(input)).not.toThrow();
    }
  });
});

describe("codec allowlist", () => {
  it("covers what browser recorders produce and nothing exotic", () => {
    expect([...ALLOWED_VIDEO_CODECS]).toContain("vp8");
    expect([...ALLOWED_VIDEO_CODECS]).toContain("vp9");
    expect([...ALLOWED_VIDEO_CODECS]).toContain("avc1");
    expect([...ALLOWED_VIDEO_CODECS]).not.toContain("mjpeg");
    expect([...ALLOWED_VIDEO_CODECS]).not.toContain("rv40");
  });
});
