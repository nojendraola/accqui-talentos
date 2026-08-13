// Deterministic FFmpeg work. No authorization decisions live here.
//
// The worker's whole job: read one original it was handed a signed link to,
// establish what it actually is, and produce two derivatives with fixed
// settings. It never decides who may see anything, and it never writes to the
// original's key.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { ERROR_CODES, sanitize } from "./validate.js";

/** Poster: one deterministic frame, not a "best frame" search. */
export const POSTER_SEEK_SECONDS = 1;
export const POSTER_MAX_EDGE = 1280;
/** Analysis copy: bounded, normalised, silent. Sized for later vision work. */
export const ANALYSIS_MAX_EDGE = 1280;
export const ANALYSIS_CRF = 26;

function run(bin, args, { timeoutMs = 240_000 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.stdout.on("data", (d) => {
      if (stdout.length < 1_000_000) stdout += d.toString();
    });
    child.stderr.on("data", (d) => {
      if (stderr.length < 200_000) stderr += d.toString();
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: String(err), timedOut });
    });
  });
}

export async function toolVersions() {
  const [f, p] = await Promise.all([run("ffmpeg", ["-version"]), run("ffprobe", ["-version"])]);
  return {
    ffmpeg: (f.stdout.split("\n")[0] ?? "").trim().slice(0, 120),
    ffprobe: (p.stdout.split("\n")[0] ?? "").trim().slice(0, 120),
  };
}

function err(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

/**
 * ffprobe the file and reduce it to the facts we act on.
 *
 * This is the decode-capable authority the Netlify container probe cannot be —
 * it is why Cloud Run exists in this architecture at all.
 */
export async function probe(path) {
  const res = await run("ffprobe", [
    "-v", "error",
    "-show_entries", "format=duration,format_name,size",
    "-show_entries", "stream=index,codec_type,codec_name,width,height,duration",
    "-of", "json",
    path,
  ]);
  if (res.code !== 0) throw err(ERROR_CODES.FFPROBE_FAILED, sanitize(res.stderr));

  let parsed;
  try {
    parsed = JSON.parse(res.stdout);
  } catch {
    throw err(ERROR_CODES.FFPROBE_FAILED, "ffprobe returned unparseable json");
  }

  const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
  const video = streams.find((s) => s.codec_type === "video");
  const audio = streams.find((s) => s.codec_type === "audio");
  if (!video) throw err(ERROR_CODES.INPUT_INVALID, "no video stream");

  const formatName = String(parsed.format?.format_name ?? "");
  const container = /matroska|webm/.test(formatName) ? "webm" : /mp4|mov|m4a/.test(formatName) ? "mp4" : formatName;

  // Streaming containers frequently omit format duration; the video stream's own
  // duration is the fallback, exactly as with the original commitment probe.
  const durationSec = Number(parsed.format?.duration ?? video.duration ?? 0);

  return {
    container,
    videoCodec: String(video.codec_name ?? ""),
    width: Number(video.width ?? 0),
    height: Number(video.height ?? 0),
    durationMs: Number.isFinite(durationSec) ? Math.round(durationSec * 1000) : 0,
    hasAudio: Boolean(audio),
    sizeBytes: Number(parsed.format?.size ?? 0),
  };
}

/**
 * Reject an original that is not substantively what Accqui committed.
 *
 * Not a strict equality check: the pure-JS probe recovers a LOWER BOUND for
 * streaming shapes, so its duration legitimately reads short. What must not pass
 * is a different file — a changed container or codec means the bytes behind this
 * media are not the bytes we hashed.
 */
export function contradictsExpected(actual, expected) {
  if (expected.container && actual.container !== expected.container) {
    return `container ${actual.container} != expected ${expected.container}`;
  }
  if (expected.videoCodec && actual.videoCodec !== expected.videoCodec) {
    return `codec ${actual.videoCodec} != expected ${expected.videoCodec}`;
  }
  if (expected.sizeBytes && actual.sizeBytes && Math.abs(actual.sizeBytes - expected.sizeBytes) > 1024) {
    return "size differs from committed original";
  }
  return null;
}

/**
 * One poster frame at a fixed offset.
 *
 * `-noautorotate` is deliberately NOT used: rotation metadata is applied so the
 * poster is upright, which is a presentation concern. The original is untouched.
 */
export async function makePoster(inputPath, outPath, durationMs) {
  // A clip shorter than the seek point deterministically falls back to its start.
  const seek = durationMs > 0 && durationMs < (POSTER_SEEK_SECONDS + 0.2) * 1000 ? 0 : POSTER_SEEK_SECONDS;
  const res = await run("ffmpeg", [
    "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
    "-ss", String(seek),
    "-i", inputPath,
    "-frames:v", "1",
    "-vf", `scale='min(${POSTER_MAX_EDGE},iw)':-2:force_original_aspect_ratio=decrease`,
    "-an",
    "-c:v", "libwebp", "-quality", "80",
    outPath,
  ]);
  if (res.code !== 0) throw err(ERROR_CODES.POSTER_FAILED, sanitize(res.stderr));
}

/**
 * Normalised analysis copy: MP4/H.264, bounded, silent.
 *
 * `-an` is not cosmetic. Walkthroughs are recorded without audio, and the
 * derivative that a model will later read must not be the place a microphone
 * track quietly appears.
 */
export async function makeAnalysisVideo(inputPath, outPath) {
  const res = await run("ffmpeg", [
    "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
    "-i", inputPath,
    "-vf", `scale='min(${ANALYSIS_MAX_EDGE},iw)':-2:force_original_aspect_ratio=decrease`,
    "-c:v", "libx264", "-preset", "veryfast", "-crf", String(ANALYSIS_CRF),
    "-pix_fmt", "yuv420p",
    "-movflags", "+faststart",
    "-an",
    outPath,
  ]);
  if (res.code !== 0) throw err(ERROR_CODES.TRANSCODE_FAILED, sanitize(res.stderr));
}

export async function sha256File(path) {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(path);
    stream.on("data", (c) => hash.update(c));
    stream.on("end", () => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
}

export async function fileSize(path) {
  const s = await stat(path);
  return s.size;
}

export async function readFileBuffer(path) {
  return readFile(path);
}
