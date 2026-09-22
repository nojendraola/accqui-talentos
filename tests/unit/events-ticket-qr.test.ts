// The ticket QR is a STANDARD QR code: an independent decoder (jsQR) reads the
// rendered matrix back to the exact credential text.
//
// This proves the encoding, not a phone camera. Physical scanning on real
// devices is part of the scanner milestone and is not claimed here.

import { describe, expect, it } from "vitest";
import jsQR from "jsqr";
import { ticketQrMatrix } from "@/components/events/ticket-qr-matrix";

function decode(credential: string): string | undefined {
  const { size, modules } = ticketQrMatrix(credential);
  const scale = 6;
  const width = size * scale;
  const pixels = new Uint8ClampedArray(width * width * 4);
  for (let y = 0; y < width; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dark = modules[Math.floor(y / scale)][Math.floor(x / scale)];
      const offset = (y * width + x) * 4;
      const value = dark ? 0 : 255;
      pixels[offset] = value;
      pixels[offset + 1] = value;
      pixels[offset + 2] = value;
      pixels[offset + 3] = 255;
    }
  }
  return jsQR(pixels, width, width)?.data;
}

const CREDENTIAL =
  "ACQT1.DEV.dev-0123456789abcdef.6f1c2b9e-3d4a-4b5c-8d6e-7f8091a2b3c4."
  + "8a5cd5c0-d580-4f8c-8ab1-5fdda8d73f3a."
  + "Q2hlY2tfdGhhdF90aGlzX2lzX2V4YWN0bHlfODZfY2hhcmFjdGVyc19vZl9iYXNlNjR1cmxfZGF0YV8xMjM0NTY3";

describe("ticket QR matrix", () => {
  it("decodes back to the exact credential with an independent reader", () => {
    expect(decode(CREDENTIAL)).toBe(CREDENTIAL);
  });

  it("keeps a four-module quiet zone", () => {
    const { size, modules } = ticketQrMatrix(CREDENTIAL);
    for (let i = 0; i < size; i += 1) {
      for (const [x, y] of [[i, 0], [i, 3], [0, i], [3, i], [i, size - 1], [size - 4, i]]) {
        expect(modules[y][x]).toBe(false);
      }
    }
  });

  it("changes when a single character of the credential changes", () => {
    const tampered = `${CREDENTIAL.slice(0, -1)}8`;
    expect(ticketQrMatrix(tampered).path).not.toBe(ticketQrMatrix(CREDENTIAL).path);
    expect(decode(tampered)).toBe(tampered);
  });
});
