// How a door phone uploads its admission journal.
//
// The booking service reads at most 32 KiB per request body (MAX_BODY_BYTES in
// services/events-ticketing/src/api.js). One admission record is ~300 bytes, so
// a phone that admitted ~112 people offline and sent them in one request got
// 413 on every retry, for ever: nothing reached the server, handover and a new
// pack were both blocked, and the phone said "Could not reach the server".
//
// Batches of 50 are ~15 KiB, half the limit, leaving room for larger sequence
// numbers without anyone re-measuring. Batches are sent in journal (sequence)
// order and each is marked synced before the next is sent, so a failure part
// way through loses no progress and the server's contiguous sequence advances.

export const SYNC_BATCH_SIZE = 50;

export function syncBatches<T>(records: readonly T[], size: number = SYNC_BATCH_SIZE): T[][] {
  if (!Number.isInteger(size) || size < 1) throw new Error("batch size must be a positive whole number");
  const out: T[][] = [];
  for (let i = 0; i < records.length; i += size) out.push(records.slice(i, i + size));
  return out;
}
