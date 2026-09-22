// QR matrix for a ticket credential. Pure, so it is unit-tested by decoding
// the matrix with an independent reader (tests/unit/events-ticket-qr.test.ts).
//
// Standard QR: byte mode, error correction M, a four-module quiet zone.

import { encode } from "uqr";

export interface QrMatrix {
  readonly size: number;
  /** One SVG path covering every dark module, in module units. */
  readonly path: string;
  readonly modules: readonly (readonly boolean[])[];
}

export function ticketQrMatrix(credential: string): QrMatrix {
  const { size, data } = encode(credential, { ecc: "M", border: 4 });
  let path = "";
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (data[y][x]) path += `M${x} ${y}h1v1h-1z`;
    }
  }
  return { size, path, modules: data };
}
