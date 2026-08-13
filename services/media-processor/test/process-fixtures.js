// Local container processing test.
//
// Runs the REAL FFmpeg pipeline inside the image against the committed video
// fixtures. Deliberately exercises `media.js` directly rather than going through
// the HTTP layer: the SSRF guard correctly rejects `localhost` and plain HTTP,
// and relaxing it so a test can pass would be trading a security property for
// convenience. URL validation is covered by its own unit tests instead.
//
// Run inside the container:
//   docker run --rm -v <fixtures>:/fixtures accqui-media-processor:local \
//     node test/process-fixtures.js

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  contradictsExpected,
  fileSize,
  makeAnalysisVideo,
  makePoster,
  probe,
  sha256File,
  toolVersions,
} from "../src/media.js";

const FIXTURES = process.env.FIXTURE_DIR ?? "/fixtures";
const results = [];
const ok = (name, pass, note = "") => {
  results.push({ name, pass, note });
  console.log(`  ${pass ? "PASS" : "FAIL"}  ${name}${note ? `  (${note})` : ""}`);
};

async function runCase(fixture, { expectContainer, expectCodec, expectAudio = false, committedDurationMs = 0 }) {
  const dir = await mkdtemp(join(tmpdir(), "t-"));
  const input = join(FIXTURES, fixture);
  const poster = join(dir, "poster.webp");
  const analysis = join(dir, "analysis.mp4");
  const timings = {};
  try {
    const inputBytes = await fileSize(input);

    let t = Date.now();
    const original = await probe(input);
    timings.ffprobe = Date.now() - t;

    ok(`${fixture} · container ${original.container}`, original.container === expectContainer, original.container);
    ok(`${fixture} · codec ${original.videoCodec}`, original.videoCodec === expectCodec, original.videoCodec);
    ok(`${fixture} · audio detected = ${original.hasAudio}`, original.hasAudio === expectAudio);

    // The committed-original agreement check.
    ok(
      `${fixture} · agrees with committed metadata`,
      contradictsExpected(original, { container: expectContainer, videoCodec: expectCodec, sizeBytes: inputBytes }) === null,
    );

    t = Date.now();
    await makePoster(input, poster, original.durationMs);
    timings.poster = Date.now() - t;
    const posterMeta = await probe(poster);
    const posterSize = await fileSize(poster);
    ok(`${fixture} · poster generated`, posterSize > 0, `${posterSize}B ${posterMeta.width}x${posterMeta.height}`);
    ok(`${fixture} · poster within 1280 long edge`, Math.max(posterMeta.width, posterMeta.height) <= 1280);

    t = Date.now();
    await makeAnalysisVideo(input, analysis);
    timings.transcode = Date.now() - t;
    const analysisMeta = await probe(analysis);
    const analysisSize = await fileSize(analysis);
    ok(`${fixture} · analysis is mp4/h264`, analysisMeta.container === "mp4" && analysisMeta.videoCodec === "h264",
       `${analysisMeta.container}/${analysisMeta.videoCodec}`);
    // The invariant that matters most: no microphone track survives into the
    // copy a model will later read.
    ok(`${fixture} · analysis has NO audio`, analysisMeta.hasAudio === false);
    ok(`${fixture} · analysis within 1280 long edge`, Math.max(analysisMeta.width, analysisMeta.height) <= 1280,
       `${analysisMeta.width}x${analysisMeta.height}`);
    // Streaming WebM has no container duration; the committed value stands in,
    // exactly as the worker does.
    const effective = original.durationMs > 0 ? original.durationMs : committedDurationMs;
    ok(`${fixture} · analysis duration ≈ committed`,
       effective > 0 && Math.abs(analysisMeta.durationMs - effective) < 3000,
       `${analysisMeta.durationMs}ms vs effective ${effective}ms (probe said ${original.durationMs}ms)`);

    const [pSha, aSha] = await Promise.all([sha256File(poster), sha256File(analysis)]);
    ok(`${fixture} · derivative hashes are canonical`, /^[0-9a-f]{64}$/.test(pSha) && /^[0-9a-f]{64}$/.test(aSha));
    ok(`${fixture} · poster and analysis hash differently`, pSha !== aSha);

    console.log(`    ⏱  input=${(inputBytes / 1024).toFixed(0)}KB duration=${original.durationMs}ms ` +
      `ffprobe=${timings.ffprobe}ms poster=${timings.poster}ms transcode=${timings.transcode}ms ` +
      `out=${((posterSize + analysisSize) / 1024).toFixed(0)}KB`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function runInvalid(fixture, label) {
  try {
    await probe(join(FIXTURES, fixture));
    ok(`${label} · rejected`, false, "probe unexpectedly succeeded");
  } catch (e) {
    ok(`${label} · rejected`, true, e.code);
  }
}

console.log("═══ TOOL VERSIONS (container) ═══");
console.log(" ", (await toolVersions()).ffmpeg);
console.log("\n═══ VALID FIXTURES ═══");
await runCase("vp8-streaming.webm", { expectContainer: "webm", expectCodec: "vp8", committedDurationMs: 5500 });
await runCase("h264-fragmented.mp4", { expectContainer: "mp4", expectCodec: "h264", committedDurationMs: 6000 });

console.log("\n═══ AUDIO-BEARING INPUT (audio must not reach the derivative) ═══");
await runCase("with-audio.webm", { expectContainer: "webm", expectCodec: "vp8", expectAudio: true, committedDurationMs: 6008 });

console.log("\n═══ INVALID INPUT ═══");
await runInvalid("not-video.html", "html claiming to be video");
await runInvalid("random-bytes.bin", "random bytes");

const failed = results.filter((r) => !r.pass);
console.log(`\n═══ ${results.length - failed.length}/${results.length} PASS ═══`);
if (failed.length) {
  failed.forEach((f) => console.log(`  FAILED: ${f.name} ${f.note}`));
  process.exit(1);
}
