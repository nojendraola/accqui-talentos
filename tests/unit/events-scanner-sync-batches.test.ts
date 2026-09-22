// A door phone's offline backlog must reach the server however large it is.
// The server reads at most 32 KiB per request; one oversized upload was
// refused (413) on every retry, so nothing ever synchronised.

import { describe, expect, it } from "vitest";
import { SYNC_BATCH_SIZE, syncBatches } from "@/lib/events/scanner/sync-batches";

/** The booking service's request-body limit (services/events-ticketing/src/api.js). */
const SERVER_MAX_BODY_BYTES = 32 * 1024;

/** A record exactly as ScannerApp uploads it, with every field at its widest. */
function widestRecord(sequence: number) {
  return {
    recordId: "ffffffff-ffff-4fff-bfff-ffffffffffff", scannerId: "ffffffff-ffff-4fff-bfff-ffffffffffff",
    authorityEpoch: 2147483647, eventId: "ffffffff-ffff-4fff-bfff-ffffffffffff",
    ticketId: "ffffffff-ffff-4fff-bfff-ffffffffffff", packVersion: 2147483647, sequence,
    admittedAt: "2027-12-31T23:59:59.999Z",
  };
}

describe("scanner sync batches", () => {
  it("keeps every upload under the server's body limit, even with the widest fields", () => {
    const batch = Array.from({ length: SYNC_BATCH_SIZE }, (_, i) => widestRecord(2147483000 + i));
    const bytes = new TextEncoder().encode(JSON.stringify({ records: batch })).length;
    expect(bytes).toBeLessThan(SERVER_MAX_BODY_BYTES);
  });

  it("splits a large offline backlog into ordered batches that lose and repeat nothing", () => {
    const backlog = Array.from({ length: 1234 }, (_, i) => i + 1);
    const batches = syncBatches(backlog);
    expect(batches.every((b) => b.length <= SYNC_BATCH_SIZE && b.length > 0)).toBe(true);
    expect(batches.flat()).toEqual(backlog);
  });

  it("sends nothing for an empty journal, and refuses a nonsensical size", () => {
    expect(syncBatches([])).toEqual([]);
    expect(() => syncBatches([1], 0)).toThrow();
  });
});
