// Server-side video container probe. Pure module: no I/O, no binaries.
//
// ── WHY THIS EXISTS ────────────────────────────────────────────────────────
// A `Content-Type: video/webm` header is a claim by whoever uploaded the bytes,
// and the upload path is a signed URL a determined caller can drive by hand. So
// finalisation cannot accept a video because it was *announced* as one. It has
// to look.
//
// ── WHAT THIS CAN AND CANNOT ESTABLISH ─────────────────────────────────────
// CAN: that the bytes begin with a real EBML or ISO-BMFF signature; that the
// container's element/box tree walks coherently to the end; that a video track
// exists with an allowlisted codec; the pixel dimensions; and the duration.
//
// CANNOT: that the compressed frame payloads decode to actual pictures. That
// needs a decoder, and Node has none — no WebCodecs, sharp is image-only, and a
// static FFmpeg is ~78 MB against a 50 MB function bundle. Deep validation and
// any frame extraction belong in a decode-capable worker.
//
// This module is therefore deliberately named a PROBE, not a validator, and the
// milestone's claims are scoped to what it actually proves.
//
// ── THE DURATION PROBLEM, MEASURED ─────────────────────────────────────────
// MediaRecorder emits a LIVE container. Measured against real fixtures:
//   seekable WebM   → Segment/Info/Duration present
//   streaming WebM  → Duration ABSENT (ffprobe also reports N/A)
//   plain MP4       → mvhd duration present
//   fragmented MP4  → mvhd duration is 0 (Safari's shape)
// So the header is not enough for the two shapes browsers actually produce, and
// a fallback scan is required rather than optional.

/** Containers we accept as property evidence. */
export const VIDEO_CONTAINERS = ["webm", "mp4"] as const;
export type VideoContainer = (typeof VIDEO_CONTAINERS)[number];

/**
 * Video codecs we accept.
 *
 * Restricted to what browser MediaRecorder actually produces for this flow, so
 * an exotic codec is a signal the bytes did not come from our capture path.
 */
export const ALLOWED_VIDEO_CODECS = ["vp8", "vp9", "av01", "avc1", "h264", "hvc1", "hev1"] as const;

export type VideoProbeFailure =
  | "EMPTY"
  | "UNKNOWN_CONTAINER"
  | "MALFORMED"
  | "NO_VIDEO_TRACK"
  | "CODEC_NOT_ALLOWED"
  | "DIMENSIONS_UNREADABLE"
  | "DURATION_UNREADABLE";

export interface VideoProbeResult {
  container: VideoContainer;
  videoCodec: string;
  width: number;
  height: number;
  durationMs: number;
  /**
   * How duration was obtained. A scan yields the START of the final
   * cluster/fragment, so it is a LOWER BOUND — never present it as exact, and
   * always compare it against the minimum rather than the maximum.
   */
  durationSource: "header" | "scan";
  hasAudioTrack: boolean;
}

export type VideoProbe =
  | { ok: true; probe: VideoProbeResult }
  | { ok: false; code: VideoProbeFailure; detail?: string };

// ── Byte helpers ───────────────────────────────────────────────────────────

function beUint(buf: Uint8Array, start: number, end: number): number {
  let v = 0;
  for (let i = start; i < end; i++) v = v * 256 + buf[i];
  return v;
}

/**
 * EBML variable-size integer. Returns null on anything malformed.
 *
 * `stripMarker` defaults to TRUE because sizes are the common case: a size's
 * leading length-marker bits are not part of its value. Element IDs are the
 * exception — they are identified by their full bytes INCLUDING the marker, so
 * ID reads must pass `false` explicitly.
 */
function readVint(
  buf: Uint8Array,
  off: number,
  stripMarker = true,
): { value: number; length: number } | null {
  const first = buf[off];
  if (first === undefined) return null;
  let length = 1;
  for (let mask = 0x80; mask && !(first & mask); mask >>= 1) length++;
  if (length > 8 || off + length > buf.length) return null;
  let value = stripMarker ? first & (0xff >> length) : first;
  for (let i = 1; i < length; i++) value = value * 256 + buf[off + i];
  return { value, length };
}

export function sniffContainer(buf: Uint8Array): VideoContainer | null {
  if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return "webm";
  }
  if (buf.length >= 12) {
    const brand = String.fromCharCode(buf[4], buf[5], buf[6], buf[7]);
    if (brand === "ftyp") return "mp4";
  }
  return null;
}

function normaliseCodec(raw: string): string {
  const c = raw.toLowerCase();
  if (c.startsWith("v_vp8") || c === "vp8") return "vp8";
  if (c.startsWith("v_vp9") || c === "vp9") return "vp9";
  if (c.startsWith("v_av1") || c === "av01") return "av01";
  if (c === "avc1" || c === "h264" || c.startsWith("v_mpeg4/iso/avc")) return "avc1";
  if (c === "hvc1" || c === "hev1") return "hvc1";
  return c;
}

// ── WebM / Matroska ────────────────────────────────────────────────────────

function probeWebm(buf: Uint8Array): VideoProbe {
  let timecodeScale = 1_000_000;
  let headerDurationMs: number | null = null;
  let width: number | null = null;
  let height: number | null = null;
  let videoCodec: string | null = null;
  let hasAudio = false;
  let lastClusterMs: number | null = null;
  let sawSegment = false;

  // Containers whose children we descend into. Everything else is skipped by
  // size, which is what keeps this cheap on a 100 MB object.
  const DESCEND = new Set([0x18538067, 0x1654ae6b, 0xae, 0xe0, 0xe1, 0x1549a966]);

  const walk = (start: number, end: number, depth: number): boolean => {
    let off = start;
    while (off < end) {
      if (depth > 8) return true;
      const id = readVint(buf, off, false);
      if (!id) return false;
      const size = readVint(buf, off + id.length);
      if (!size) return false;
      const dataStart = off + id.length + size.length;
      if (dataStart > end) return false;
      // An unknown/streaming size runs to the end of its parent.
      const dataEnd = size.value > end - dataStart ? end : dataStart + size.value;

      switch (id.value) {
        case 0x18538067:
          sawSegment = true;
          break;
        case 0x2ad7b1:
          timecodeScale = beUint(buf, dataStart, dataEnd) || 1_000_000;
          break;
        case 0x4489: {
          const len = dataEnd - dataStart;
          const view = new DataView(buf.buffer, buf.byteOffset + dataStart, len);
          const d = len === 4 ? view.getFloat32(0) : len === 8 ? view.getFloat64(0) : NaN;
          if (Number.isFinite(d)) headerDurationMs = (d * timecodeScale) / 1e6;
          break;
        }
        case 0xb0:
          width = beUint(buf, dataStart, dataEnd);
          break;
        case 0xba:
          height = beUint(buf, dataStart, dataEnd);
          break;
        case 0x86: {
          let s = "";
          for (let i = dataStart; i < dataEnd; i++) if (buf[i]) s += String.fromCharCode(buf[i]);
          const c = normaliseCodec(s);
          if (c.startsWith("a_") || /opus|vorbis|aac/i.test(s)) hasAudio = true;
          else if (!videoCodec) videoCodec = c;
          break;
        }
        case 0x1f43b675: {
          // Cluster. Its Timecode child is the cluster's start time.
          const tid = readVint(buf, dataStart, false);
          if (tid && tid.value === 0xe7) {
            const tsz = readVint(buf, dataStart + tid.length);
            if (tsz) {
              const vs = dataStart + tid.length + tsz.length;
              lastClusterMs = (beUint(buf, vs, vs + tsz.value) * timecodeScale) / 1e6;
            }
          }
          break;
        }
      }

      if (DESCEND.has(id.value)) {
        if (!walk(dataStart, dataEnd, depth + 1)) return false;
      }
      if (dataEnd <= off) return false;
      off = dataEnd;
    }
    return true;
  };

  if (!walk(0, buf.length, 0)) return { ok: false, code: "MALFORMED", detail: "EBML tree" };
  if (!sawSegment) return { ok: false, code: "MALFORMED", detail: "no Segment" };
  if (!videoCodec) return { ok: false, code: "NO_VIDEO_TRACK" };
  if (!width || !height) return { ok: false, code: "DIMENSIONS_UNREADABLE" };

  const durationMs = headerDurationMs ?? lastClusterMs;
  if (durationMs === null || !Number.isFinite(durationMs)) {
    return { ok: false, code: "DURATION_UNREADABLE" };
  }

  return {
    ok: true,
    probe: {
      container: "webm",
      videoCodec,
      width,
      height,
      durationMs,
      durationSource: headerDurationMs !== null ? "header" : "scan",
      hasAudioTrack: hasAudio,
    },
  };
}

// ── ISO BMFF / MP4 ─────────────────────────────────────────────────────────

function probeMp4(buf: Uint8Array): VideoProbe {
  let headerDurationMs: number | null = null;
  let width: number | null = null;
  let height: number | null = null;
  let videoCodec: string | null = null;
  let hasAudio = false;
  let fragmented = false;
  let fragmentDurationTicks = 0;
  let defaultSampleDuration = 0;
  let movieTimescale = 0;
  let mediaTimescale = 0;
  let sawFtyp = false;

  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const fourcc = (o: number) => String.fromCharCode(buf[o], buf[o + 1], buf[o + 2], buf[o + 3]);

  const walk = (start: number, end: number, depth: number): boolean => {
    let off = start;
    while (off + 8 <= end) {
      if (depth > 8) return true;
      let size = view.getUint32(off);
      const type = fourcc(off + 4);
      let header = 8;
      if (size === 1) {
        if (off + 16 > end) return false;
        size = Number(view.getBigUint64(off + 8));
        header = 16;
      }
      if (size === 0) size = end - off;
      if (size < header || off + size > end) return false;
      const dataStart = off + header;
      const dataEnd = off + size;

      switch (type) {
        case "ftyp":
          sawFtyp = true;
          break;
        case "mvhd": {
          const v = buf[dataStart];
          movieTimescale = v === 1 ? view.getUint32(dataStart + 20) : view.getUint32(dataStart + 12);
          const dur = v === 1 ? Number(view.getBigUint64(dataStart + 24)) : view.getUint32(dataStart + 16);
          if (movieTimescale > 0 && dur > 0) headerDurationMs = (dur / movieTimescale) * 1000;
          break;
        }
        case "mdhd": {
          const v = buf[dataStart];
          mediaTimescale = v === 1 ? view.getUint32(dataStart + 20) : view.getUint32(dataStart + 12);
          break;
        }
        case "tkhd": {
          const v = buf[dataStart];
          const base = v === 1 ? dataStart + 88 : dataStart + 76;
          if (base + 8 <= dataEnd) {
            const w = view.getUint32(base) / 65536;
            const h = view.getUint32(base + 4) / 65536;
            if (w > 0 && h > 0) {
              width = Math.round(w);
              height = Math.round(h);
            }
          }
          break;
        }
        case "stsd": {
          const fmt = fourcc(dataStart + 12);
          if (/^(avc1|hvc1|hev1|av01|vp09)$/i.test(fmt)) videoCodec = normaliseCodec(fmt);
          else if (/^(mp4a|opus|alac)$/i.test(fmt)) hasAudio = true;
          break;
        }
        case "mvex":
        case "moof":
          fragmented = true;
          break;
        case "tfhd": {
          // A fragment usually declares ONE default sample duration rather than
          // repeating it per sample — measured on real fragmented output, which
          // carries default_sample_duration and a trun with no per-sample
          // durations at all. Reading only trun would yield zero.
          const flags = view.getUint32(dataStart) & 0x00ffffff;
          let p = dataStart + 8; // version/flags + track_ID
          if (flags & 0x000001) p += 8; // base-data-offset
          if (flags & 0x000002) p += 4; // sample-description-index
          defaultSampleDuration = flags & 0x000008 ? view.getUint32(p) : 0;
          break;
        }
        case "trun": {
          const flags = view.getUint32(dataStart) & 0x00ffffff;
          const sampleCount = view.getUint32(dataStart + 4);
          let p = dataStart + 8;
          if (flags & 0x000001) p += 4; // data-offset
          if (flags & 0x000004) p += 4; // first-sample-flags
          if (flags & 0x000100) {
            // Per-sample durations present: sum them.
            for (let i = 0; i < sampleCount && p + 4 <= dataEnd; i++) {
              fragmentDurationTicks += view.getUint32(p);
              p += 4;
              if (flags & 0x000200) p += 4;
              if (flags & 0x000400) p += 4;
              if (flags & 0x000800) p += 4;
            }
          } else if (defaultSampleDuration > 0) {
            fragmentDurationTicks += sampleCount * defaultSampleDuration;
          }
          break;
        }
      }

      if (["moov", "trak", "mdia", "minf", "stbl", "mvex", "moof", "traf", "edts"].includes(type)) {
        if (!walk(dataStart, dataEnd, depth + 1)) return false;
      }
      if (dataEnd <= off) return false;
      off = dataEnd;
    }
    return true;
  };

  if (!walk(0, buf.length, 0)) return { ok: false, code: "MALFORMED", detail: "box tree" };
  if (!sawFtyp) return { ok: false, code: "MALFORMED", detail: "no ftyp" };
  if (!videoCodec) return { ok: false, code: "NO_VIDEO_TRACK" };
  if (!width || !height) return { ok: false, code: "DIMENSIONS_UNREADABLE" };

  let durationMs: number | null = headerDurationMs;
  let source: "header" | "scan" = "header";
  // Safari's fragmented output carries mvhd duration 0, so fall back to summing
  // the fragment sample durations.
  if ((durationMs === null || durationMs === 0) && fragmented && fragmentDurationTicks > 0) {
    const ts = mediaTimescale || movieTimescale;
    if (ts > 0) {
      durationMs = (fragmentDurationTicks / ts) * 1000;
      source = "scan";
    }
  }
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs <= 0) {
    return { ok: false, code: "DURATION_UNREADABLE" };
  }

  return {
    ok: true,
    probe: {
      container: "mp4",
      videoCodec,
      width,
      height,
      durationMs,
      durationSource: source,
      hasAudioTrack: hasAudio,
    },
  };
}

/**
 * Probe stored bytes. Never throws — a malformed file is a result, not an
 * exception, because this runs against whatever somebody actually uploaded.
 */
export function probeVideo(bytes: Uint8Array): VideoProbe {
  if (!bytes || bytes.length === 0) return { ok: false, code: "EMPTY" };
  const container = sniffContainer(bytes);
  if (!container) return { ok: false, code: "UNKNOWN_CONTAINER" };

  let result: VideoProbe;
  try {
    result = container === "webm" ? probeWebm(bytes) : probeMp4(bytes);
  } catch {
    return { ok: false, code: "MALFORMED", detail: "probe threw" };
  }
  if (!result.ok) return result;

  if (!(ALLOWED_VIDEO_CODECS as readonly string[]).includes(result.probe.videoCodec)) {
    return { ok: false, code: "CODEC_NOT_ALLOWED", detail: result.probe.videoCodec };
  }
  return result;
}
