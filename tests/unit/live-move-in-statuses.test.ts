// The one-live-Move-In slot, asserted against the migration that enforces it.
//
// ── WHY THIS TEST READS SQL ────────────────────────────────────────────────
// The bug it exists to prevent was not a wrong value; it was TWO values. The
// hub resolver listed DRAFT and IN_PROGRESS, migration 0029's partial unique
// index listed DRAFT, READY, IN_PROGRESS and REVIEW. Both were internally
// consistent and the pair was fatal: a record in READY occupied the slot while
// being invisible to the only screen that could act on it, so the hub offered
// to start a record that could never be created. The property was bricked with
// no route forward, and it happened on the founder's own record.
//
// Asserting the constant against a hand-written copy of the list would just
// re-create the divergence in a third place. So this reads the migration and
// compares against what the database actually enforces.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  INSPECTION_STATUSES,
  LIVE_MOVE_IN_STATUSES,
  isLiveMoveInStatus,
  isTerminalStatus,
} from "@/lib/property/inspection";

/** Pull the status list out of 0029's partial unique index predicate. */
function statusesInOneLiveIndex(): string[] {
  const sql = readFileSync(
    join(process.cwd(), "supabase/migrations/0029_property_inspection_foundation.sql"),
    "utf8",
  );
  const idx = sql.indexOf("property_inspections_one_live_move_in");
  expect(idx, "0029 must still define the one-live index").toBeGreaterThan(-1);

  // The `status in (...)` clause belonging to that index.
  const after = sql.slice(idx);
  const m = after.match(/status\s+in\s*\(([^)]*)\)/i);
  expect(m, "the one-live index must still constrain on status").not.toBeNull();

  return m![1]
    .split(",")
    .map((s) => s.trim().replace(/^'|'$/g, ""))
    .filter(Boolean);
}

describe("the one-live-Move-In slot", () => {
  it("matches the status set the database actually enforces", () => {
    expect([...LIVE_MOVE_IN_STATUSES].sort()).toEqual(
      statusesInOneLiveIndex().sort(),
    );
  });

  it("is exactly the non-terminal statuses, so it cannot be listed twice", () => {
    expect([...LIVE_MOVE_IN_STATUSES].sort()).toEqual(
      INSPECTION_STATUSES.filter((s) => !isTerminalStatus(s)).sort(),
    );
  });

  it("treats READY and REVIEW as live — the two the hub used to lose", () => {
    // These are the whole point. A record in either occupies the slot, so a
    // resolver that cannot see them offers an action that can never succeed.
    expect(isLiveMoveInStatus("READY")).toBe(true);
    expect(isLiveMoveInStatus("REVIEW")).toBe(true);
    expect(LIVE_MOVE_IN_STATUSES).toContain("READY");
    expect(LIVE_MOVE_IN_STATUSES).toContain("REVIEW");
  });

  it("never counts a terminal record as occupying the slot", () => {
    // COMPLETED and CANCELLED must free the property for a new Move-In,
    // otherwise cancelling is not a route forward and the brick is permanent.
    expect(isLiveMoveInStatus("COMPLETED")).toBe(false);
    expect(isLiveMoveInStatus("CANCELLED")).toBe(false);
    expect(LIVE_MOVE_IN_STATUSES).not.toContain("COMPLETED");
    expect(LIVE_MOVE_IN_STATUSES).not.toContain("CANCELLED");
  });

  it("covers every declared status exactly once, live or terminal", () => {
    const live = LIVE_MOVE_IN_STATUSES.length;
    const terminal = INSPECTION_STATUSES.filter(isTerminalStatus).length;
    expect(live + terminal).toBe(INSPECTION_STATUSES.length);
  });
});
