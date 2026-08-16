// Room idempotency, against the LIVE database.
//
// ── PRECONDITIONS (this suite ERRORS, not skips, without them) ──────────────
//   1. Migration 0039 (supabase/migrations/0039_property_rooms_idempotency.sql)
//      is APPLIED — the table `api_idempotency_records` and the function
//      `add_property_rooms_idempotent()` must exist.
//   2. A live Supabase project, with its URL + service-role key in `.env.local`.
//   3. At least two auth users (the second proves cross-user key isolation).
//
// It is NOT part of `npm run test:unit`: vitest.config.ts scopes `include` to
// tests/unit/**, and this file reads `.env.local` at module top level, so in CI
// it hard-errors rather than skips. Run it deliberately, after applying 0039:
//   npx vitest run -c vitest.integration.config.ts tests/integration/rooms-idempotency.test.ts
//
// It drives the REAL domain function `addPropertyRoomsForUser` (identity is a
// PARAMETER there, so vitest can invoke it — unlike the cookie-bound web
// actions) so the exact path a /v1 request reaches is what is exercised: the
// authority checks, the canonical hash, and the same-transaction RPC.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addPropertyRoomsForUser } from "@/lib/property/setup";
import type { RoomDraft } from "@/lib/property/rooms";

const env = Object.fromEntries(
  readFileSync(join(process.cwd(), ".env.local"), "utf8")
    .split("\n").filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]),
);
process.env.NEXT_PUBLIC_SUPABASE_URL = env.NEXT_PUBLIC_SUPABASE_URL;
process.env.SUPABASE_SERVICE_ROLE_KEY = env.SUPABASE_SERVICE_ROLE_KEY;

const MARKER = "ROOMS-IDEMPOTENCY-INT";
const admin: SupabaseClient = createClient(
  env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } },
);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = admin as any;

let member = "", coManager = "", propertyId = "";

const day = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);

const ins = async (table: string, row: Record<string, unknown>) => {
  const { data, error } = await admin.from(table).insert(row).select("id").single();
  if (error) throw new Error(`${table}: ${error.message}`);
  return data.id as string;
};

/** Count committed rooms at the test property. */
const roomCount = async () => {
  const { count } = await db.from("property_rooms")
    .select("id", { count: "exact", head: true }).eq("property_id", propertyId);
  return count ?? 0;
};

/** Count ledger rows for this property (the idempotency records). */
const ledgerCount = async () => {
  const { count } = await db.from("api_idempotency_records")
    .select("id", { count: "exact", head: true }).eq("property_id", propertyId);
  return count ?? 0;
};

const draft = (over: Partial<RoomDraft> = {}): RoomDraft => ({
  roomType: "bedroom", displayName: "My room", scope: "PRIVATE", ...over,
});

beforeAll(async () => {
  const { data: users } = await admin.auth.admin.listUsers();
  const a = users?.users?.[0]?.id, b = users?.users?.[1]?.id;
  if (!a || !b) throw new Error("needs two auth users");
  member = a; coManager = b;

  // Both are cohort members and both manage the SAME property — scenario 6 needs
  // a second authorised manager to prove keys never cross the user boundary.
  for (const [uid, email] of [[member, "a"], [coManager, "b"]] as const) {
    await db.from("beta_testers").insert({
      user_id: uid, email: `${MARKER.toLowerCase()}-${email}@accqui-internal.test`, level: "bronze",
    });
  }

  propertyId = await ins("properties", {
    normalized_address: `${MARKER} 1 Idempotent Way`, address_line1: `${MARKER} 1 Idempotent Way`,
    postcode: "LS61AA", jurisdiction: "ENGLAND", created_by: member,
  });
  await ins("property_occupancies", {
    property_id: propertyId, user_id: member, status: "ACTIVE", can_manage: true,
    starts_on: day(10), occupancy_source: "SELF_CREATED", occupancy_role: "TENANT",
  });
  await ins("property_occupancies", {
    property_id: propertyId, user_id: coManager, status: "ACTIVE", can_manage: true,
    starts_on: day(10), occupancy_source: "SELF_CREATED", occupancy_role: "TENANT",
  });
}, 240_000);

afterAll(async () => {
  await db.from("api_idempotency_records").delete().eq("property_id", propertyId);
  await db.from("room_occupancy_assignments").delete().eq("property_id", propertyId);
  await db.from("property_rooms").delete().eq("property_id", propertyId);
  await db.from("property_occupancies").delete().eq("property_id", propertyId);
  await db.from("properties").delete().like("normalized_address", `${MARKER}%`);
  await db.from("beta_testers").delete().ilike("email", `${MARKER.toLowerCase()}-%@accqui-internal.test`);
}, 180_000);

describe("POST rooms idempotency (0039), end to end", () => {
  // 1 ── FIRST SUCCESS.
  it("first call with a fresh key creates the rooms and reports them", async () => {
    const before = await roomCount();
    const key = randomUUID();
    const out = await addPropertyRoomsForUser(member, propertyId, [draft({ displayName: "Bedroom 1" })], {
      assignPrivateToSelf: true, idempotencyKey: key,
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.data.rooms).toHaveLength(1);
    expect(out.data.rooms[0].displayName).toBe("Bedroom 1");
    expect(out.data.assigned).toBe(1); // PRIVATE room claimed for the member
    expect(await roomCount()).toBe(before + 1);
  });

  // 2 ── LOST RESPONSE, THEN RETRY: same key + same body replays, no new rows.
  it("a retry with the same key and identical body replays and inserts nothing", async () => {
    const key = randomUUID();
    const body = [draft({ displayName: "Kitchen", roomType: "kitchen", scope: "SHARED" })];
    const first = await addPropertyRoomsForUser(member, propertyId, body, { assignPrivateToSelf: false, idempotencyKey: key });
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const afterFirst = await roomCount();
    const second = await addPropertyRoomsForUser(member, propertyId, body, { assignPrivateToSelf: false, idempotencyKey: key });
    expect(second.ok).toBe(true);
    if (!second.ok) return;

    // BYTE-IDENTICAL replay, and no second batch.
    expect(second.data).toEqual(first.data);
    expect(second.data.rooms.map((r) => r.id)).toEqual(first.data.rooms.map((r) => r.id));
    expect(await roomCount()).toBe(afterFirst);
  });

  // 3 ── TWO CONCURRENT SAME-KEY REQUESTS: exactly one committed batch.
  it("two concurrent identical requests commit exactly one batch and return the same data", async () => {
    const key = randomUUID();
    const body = [draft({ displayName: "Hall", roomType: "hallway", scope: "SHARED" })];
    const before = await roomCount();

    const [a, b] = await Promise.all([
      addPropertyRoomsForUser(member, propertyId, body, { assignPrivateToSelf: false, idempotencyKey: key }),
      addPropertyRoomsForUser(member, propertyId, body, { assignPrivateToSelf: false, idempotencyKey: key }),
    ]);
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;

    // Exactly one row was created (one CREATED, one REPLAYED), both see the same ids.
    expect(a.data.rooms.map((r) => r.id)).toEqual(b.data.rooms.map((r) => r.id));
    expect(await roomCount()).toBe(before + 1);
  });

  // 4 ── SAME KEY + DIFFERENT PAYLOAD -> conflict.
  it("the same key with a different body is refused as IDEMPOTENCY_CONFLICT", async () => {
    const key = randomUUID();
    const first = await addPropertyRoomsForUser(member, propertyId, [draft({ displayName: "Study", roomType: "study", scope: "SHARED" })], {
      assignPrivateToSelf: false, idempotencyKey: key,
    });
    expect(first.ok).toBe(true);
    const before = await roomCount();

    const clash = await addPropertyRoomsForUser(member, propertyId, [draft({ displayName: "Garage", roomType: "garage", scope: "SHARED" })], {
      assignPrivateToSelf: false, idempotencyKey: key,
    });
    expect(clash.ok).toBe(false);
    if (clash.ok) return;
    expect(clash.reason).toBe("IDEMPOTENCY_CONFLICT");
    // Nothing new committed on the conflict path.
    expect(await roomCount()).toBe(before);
  });

  // 5 ── DIFFERENT KEYS, LEGITIMATE DUPLICATE NAMES: both created.
  it("different keys with the same room details create both batches (duplicates are real)", async () => {
    const body = [draft({ displayName: "Bathroom", roomType: "bathroom", scope: "SHARED" })];
    const before = await roomCount();
    const one = await addPropertyRoomsForUser(member, propertyId, body, { assignPrivateToSelf: false, idempotencyKey: randomUUID() });
    const two = await addPropertyRoomsForUser(member, propertyId, body, { assignPrivateToSelf: false, idempotencyKey: randomUUID() });
    expect(one.ok && two.ok).toBe(true);
    if (!one.ok || !two.ok) return;
    // Two DISTINCT rooms, same name — the domain deliberately never dedups on name.
    expect(one.data.rooms[0].id).not.toBe(two.data.rooms[0].id);
    expect(await roomCount()).toBe(before + 2);
  });

  // 6 ── UNAUTHORISED REPLAY ATTEMPT: another user's key never replays your result.
  it("a co-manager reusing another user's exact key gets their OWN batch, never the other's rooms", async () => {
    const key = randomUUID();
    const body = [draft({ displayName: "Landing", roomType: "landing", scope: "SHARED" })];

    const mine = await addPropertyRoomsForUser(member, propertyId, body, { assignPrivateToSelf: false, idempotencyKey: key });
    expect(mine.ok).toBe(true);
    if (!mine.ok) return;

    // Same property, same key, same body — but a DIFFERENT verified user. The
    // ledger is scoped by user_id, so this is a scoped MISS: the co-manager
    // creates their own fresh batch and NEVER reads the member's response_json.
    const theirs = await addPropertyRoomsForUser(coManager, propertyId, body, { assignPrivateToSelf: false, idempotencyKey: key });
    expect(theirs.ok).toBe(true);
    if (!theirs.ok) return;
    expect(theirs.data.rooms[0].id).not.toBe(mine.data.rooms[0].id);
  });

  // 7 ── OFFLINE RETRY PRESERVING THE ORIGINAL KEY.
  it("an offline retry that reuses the original key replays the original result", async () => {
    const key = randomUUID();
    const body = [draft({ displayName: "Utility", roomType: "utility", scope: "SHARED" })];

    const online = await addPropertyRoomsForUser(member, propertyId, body, { assignPrivateToSelf: false, idempotencyKey: key });
    expect(online.ok).toBe(true);
    if (!online.ok) return;
    const ledgerBefore = await ledgerCount();
    const roomsBefore = await roomCount();

    // Client came back online and retried the SAME stored key + body.
    const retried = await addPropertyRoomsForUser(member, propertyId, body, { assignPrivateToSelf: false, idempotencyKey: key });
    expect(retried.ok).toBe(true);
    if (!retried.ok) return;
    expect(retried.data.rooms.map((r) => r.id)).toEqual(online.data.rooms.map((r) => r.id));
    // No new ledger row, no new rooms.
    expect(await ledgerCount()).toBe(ledgerBefore);
    expect(await roomCount()).toBe(roomsBefore);
  });
});
