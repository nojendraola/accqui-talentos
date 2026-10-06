import { afterAll, vi } from "vitest";

// Runtime requests have no place in this synthetic suite. No environment file
// is loaded by the dedicated runner; downstream authority ports are doubles.
const fetch = vi.fn(() => { throw new Error("Synthetic acceptance forbids network requests"); });
vi.stubGlobal("fetch", fetch);
afterAll(() => {
  if (fetch.mock.calls.length) throw new Error("Unexpected synthetic network attempt");
  vi.unstubAllGlobals();
});
