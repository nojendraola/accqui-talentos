// The camera's QR decoder, and proof that it works on THIS phone, NOW.
//
// ── WHAT THIS FIXES ─────────────────────────────────────────────────────────
// jsQR used to be loaded on demand (`await import("jsqr")`) the first time the
// camera opened. The offline copy saves the scanner page and the files that
// page references, and an on-demand chunk is not one of them. So on a real
// iPhone (21 September 2026) the badge said "Offline ready", the phone went
// offline, the camera opened for the first time, and it failed with "Failed to
// load chunk". Safari on iPhone has no BarcodeDetector, so jsQR is the only
// decoder it has.
//
// jsQR is now a STATIC import. It is one of the page's own files, so the
// existing rule that a copy is saved only when every referenced file is cached
// covers it by construction, with no second list of decoder files to drift.
//
// And the scanner does not take that on trust. "Offline ready" also requires
// `provenDecoder()` to decode a real QR, drawn here from the app's own encoder,
// and return the exact text, through the SAME `decode` the camera uses.
//
// Scanning semantics are unchanged: this turns pixels into the credential text,
// and signature verification, admission and authority are decided later, exactly
// as before.

import jsQR from "jsqr";
import { ticketQrMatrix } from "@/components/events/ticket-qr-matrix";

export const DECODER_SELF_TEST_TEXT = "ACCQUI-SCANNER-DECODER-SELF-TEST";

export interface QrDecoder {
  readonly kind: "native" | "jsqr";
  /** Decode whatever is currently drawn on `canvas`. Never throws. */
  decode(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D): Promise<string | null>;
}

type NativeDetector = { detect(source: CanvasImageSource): Promise<{ rawValue: string }[]> };

function nativeDecoder(): QrDecoder | null {
  const Native = (globalThis as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => NativeDetector }).BarcodeDetector;
  if (!Native) return null;
  let detector: NativeDetector;
  try { detector = new Native({ formats: ["qr_code"] }); } catch { return null; }
  return {
    kind: "native",
    async decode(canvas) {
      const found = await detector.detect(canvas).catch(() => []);
      return found[0]?.rawValue ?? null;
    },
  };
}

const jsqrDecoder: QrDecoder = {
  kind: "jsqr",
  async decode(canvas, context) {
    try {
      const image = context.getImageData(0, 0, canvas.width, canvas.height);
      return jsQR(image.data, image.width, image.height, { inversionAttempts: "dontInvert" })?.data ?? null;
    } catch {
      return null;
    }
  },
};

/** Draw the self-test QR, black on white with its quiet zone, as a camera frame would show it. */
function drawSelfTest(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D) {
  const { size, modules } = ticketQrMatrix(DECODER_SELF_TEST_TEXT);
  const scale = 6;
  canvas.width = size * scale;
  canvas.height = size * scale;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#000";
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) if (modules[y][x]) context.fillRect(x * scale, y * scale, scale, scale);
  }
}

let proven: Promise<QrDecoder | null> | null = null;

/**
 * The decoder the camera will use, proven by decoding a real QR here. `null`
 * means no decoder works on this device, and the scanner is then NOT offline
 * ready. The result is kept for the page's lifetime; `retry` forces a new proof.
 */
export function provenDecoder({ retry = false }: { retry?: boolean } = {}): Promise<QrDecoder | null> {
  if (proven && !retry) return proven;
  proven = (async () => {
    if (typeof document === "undefined") return null;
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    drawSelfTest(canvas, context);
    for (const candidate of [nativeDecoder(), jsqrDecoder]) {
      if (candidate && (await candidate.decode(canvas, context)) === DECODER_SELF_TEST_TEXT) return candidate;
    }
    return null;
  })();
  return proven;
}
