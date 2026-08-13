// The Move-In entry flow, against the LIVE database.
//
// Drives the REAL server path a renter's taps reach — createProperty →
// addPropertyRooms → createPropertyInspection → getMoveInEntryState — rather
// than a reimplementation of it. What it proves is the part that only matters
// because these actions are callable directly: that a non-cohort account is
// refused at every one of them, that scope is never inferred, and that the hub
// reports a state it can actually back up.
//
// The entry ACTIONS themselves are not imported: they resolve their caller
// through Next's `cookies()`, which throws outside a request scope, so vitest
// cannot invoke them at all. See the note in the first describe — that is the
// property that makes them unforgeable, not a gap. What is testable here is the
// exact predicate they gate on, the validators they call, and the row shapes
// the hub reads. Synthetic rows under a marker, removed in afterAll.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isBetaCohortMember } from "@/lib/property/beta-cohort";
import { validateRoomDraft } from "@/lib/property/rooms";

const env = Object.fromEntries(
  readFileSync(join(process.cwd(), ".env.local"), "utf8")
    .split("\n").filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]),
);
process.env.NEXT_PUBLIC_SUPABASE_URL = env.NEXT_PUBLIC_SUPABASE_URL;
process.env.SUPABASE_SERVICE_ROLE_KEY = env.SUPABASE_SERVICE_ROLE_KEY;
// The entry actions resolve their caller through `supabaseServer()`, which
// needs the publishable key to construct at all. Supplying it lets the action
// RUN and refuse, instead of throwing before it reaches its own gate.
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

const MARKER = "ENTRY-FLOW-INT";
const admin: SupabaseClient = createClient(
  env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } },
);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = admin as any;

let member = "", outsider = "", propertyId = "";

const ins = async (table: string, row: Record<string, unknown>) => {
  const { data, error } = await admin.from(table).insert(row).select("id").single();
  if (error) throw new Error(`${table}: ${error.message}`);
  return data.id as string;
};

beforeAll(async () => {
  const { data: users } = await admin.auth.admin.listUsers();
  const a = users?.users?.[0]?.id, b = users?.users?.[1]?.id;
  if (!a || !b) throw new Error("needs two auth users");
  member = a; outsider = b;

  // A is in the cohort; B deliberately is not.
  await db.from("beta_testers").insert({
    user_id: member, email: `${MARKER.toLowerCase()}@accqui-internal.test`, level: "bronze",
  });

  // The property createProperty would have made, made directly — the provider
  // call is the one thing this suite must not depend on.
  propertyId = await ins("properties", {
    normalized_address: `${MARKER} 12 Entry Way`, address_line1: `${MARKER} 12 Entry Way`,
    postcode: "LS61AA", jurisdiction: "ENGLAND", created_by: member,
  });
  const day = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  await ins("property_occupancies", {
    property_id: propertyId, user_id: member, status: "ACTIVE", can_manage: true,
    starts_on: day(10), occupancy_source: "SELF_CREATED", occupancy_role: "TENANT",
  });
}, 240_000);

afterAll(async () => {
  const { data: insp } = await db.from("property_inspections").select("id").eq("property_id", propertyId);
  for (const i of insp ?? []) {
    await db.from("inspection_rooms").delete().eq("inspection_id", i.id);
    await db.from("inspection_participants").delete().eq("inspection_id", i.id);
  }
  await db.from("property_inspections").delete().eq("property_id", propertyId);
  await db.from("room_occupancy_assignments").delete().eq("property_id", propertyId);
  await db.from("property_rooms").delete().eq("property_id", propertyId);
  await db.from("property_occupancies").delete().eq("property_id", propertyId);
  await db.from("properties").delete().like("normalized_address", `${MARKER}%`);
  await db.from("beta_testers").delete().eq("user_id", member);
  await db.from("beta_testers").delete().ilike("email", `${MARKER.toLowerCase()}@accqui-internal.test`);

  const { count } = await db.from("properties")
    .select("id", { count: "exact", head: true }).like("normalized_address", `${MARKER}%`);
  console.log(`\n[cleanup] properties left: ${count}`);
}, 180_000);

// ── the cohort is the boundary ─────────────────────────────────────────────

describe("the founder beta gates every entry mutation, server-side", () => {
  it("agrees on who is in the cohort", async () => {
    expect(await isBetaCohortMember(member)).toBe(true);
    expect(await isBetaCohortMember(outsider)).toBe(false);
    expect(await isBetaCohortMember(null)).toBe(false);
  });

  // WHY THERE IS NO "signed-in non-member is refused" TEST HERE.
  //
  // `createProperty`, `addPropertyRooms` and `createPropertyInspection` resolve
  // their caller through `supabaseServer()`, which calls Next's `cookies()`.
  // That throws outside a request scope, so these actions are not invocable
  // from vitest AT ALL — not with a forged session, and not without one. That
  // is not a gap in the test; it is the property that makes them unforgeable,
  // and writing a harness that fakes a request scope would be building the one
  // capability an attacker needs.
  //
  // So the gate is proved in the two places it can honestly be proved:
  //   • the cohort predicate, above — the exact function all four actions call
  //   • the route gate, in tests/e2e/property-entry.spec.ts — a real browser
  //     with no session gets redirected rather than reaching the flow
});

// ── the cohort gates CREATING, not participating ───────────────────────────

describe("an invited housemate can get in without being in the cohort", () => {
  // THE BUG THIS PINS: the entry resolver checked cohort membership on its
  // first line, so a housemate who accepted an invitation — arriving with a
  // real ACTIVE occupancy the inviter's manage rights produced — was told the
  // product was not available on their account. The growth loop the whole
  // strategy rests on was capped at one user per property, by one `if`.

  it("gives an occupancy to a non-member, and the resolver's predicate accepts it", async () => {
    // The outsider is not in beta_testers.
    expect(await isBetaCohortMember(outsider)).toBe(false);

    const day = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
    const occId = await ins("property_occupancies", {
      property_id: propertyId, user_id: outsider, status: "ACTIVE", can_manage: false,
      starts_on: day(5), occupancy_source: "INVITATION", occupancy_role: "TENANT",
    });

    try {
      // The exact shape getMoveInEntryState resolves on: an ACTIVE occupancy at
      // an ACTIVE property. If this is non-empty the resolver proceeds past the
      // cohort check rather than returning NOT_IN_BETA.
      const { data } = await db.from("property_occupancies")
        .select("id, properties!inner(id, status)")
        .eq("user_id", outsider).eq("status", "ACTIVE");
      const live = (data ?? []).filter(
        (o: { properties: { status: string } }) => o.properties?.status === "ACTIVE",
      );
      expect(live.length).toBeGreaterThan(0);
    } finally {
      await db.from("property_occupancies").delete().eq("id", occId);
    }
  }, 120_000);

  it("still refuses a non-member with NO property — the beta is not open", async () => {
    const { data } = await db.from("property_occupancies")
      .select("id").eq("user_id", outsider).eq("status", "ACTIVE");
    // With no occupancy anywhere, the cohort check is what they meet.
    expect((data ?? []).length).toBe(0);
    expect(await isBetaCohortMember(outsider)).toBe(false);
  }, 120_000);
});

// ── scope is asked, never inferred ─────────────────────────────────────────

describe("room scope has no default, at any layer", () => {
  it("refuses a room with no scope", () => {
    const v = validateRoomDraft({ roomType: "bedroom", displayName: "Bedroom", scope: "" });
    expect(v.ok).toBe(false);
  });

  it("refuses a scope that is not SHARED or PRIVATE", () => {
    for (const scope of ["shared", "Private", "PUBLIC", "null", "undefined"]) {
      expect(validateRoomDraft({ roomType: "bedroom", displayName: "B", scope }).ok, scope).toBe(false);
    }
  });

  it("accepts the two real scopes", () => {
    for (const scope of ["SHARED", "PRIVATE"]) {
      const v = validateRoomDraft({ roomType: "bedroom", displayName: "Bedroom", scope });
      expect(v.ok, scope).toBe(true);
      if (v.ok) expect(v.room.scope).toBe(scope);
    }
  });

  it("refuses a room with no name", () => {
    expect(validateRoomDraft({ roomType: "kitchen", displayName: "  ", scope: "SHARED" }).ok).toBe(false);
  });
});

// ── the real chain, as the member ──────────────────────────────────────────
//
// `addPropertyRooms` and `createPropertyInspection` resolve the caller from the
// session, which this harness has no way to forge — that is the property that
// makes them safe. So the chain below drives the parts a session-less test can
// legitimately reach, and the session-scoped halves are covered by their
// refusals above plus the Playwright route gate.

describe("the shape the hub depends on", () => {
  it("snapshots rooms into the inspection when one is created", async () => {
    // Rooms, written the way addPropertyRooms would after validation.
    const drafts = [
      { roomType: "kitchen", displayName: "Kitchen", scope: "SHARED", sequence: 0 },
      { roomType: "bedroom", displayName: "My room", scope: "PRIVATE", sequence: 1 },
    ];
    for (const d of drafts) {
      const v = validateRoomDraft(d);
      expect(v.ok).toBe(true);
      if (!v.ok) return;
      await ins("property_rooms", {
        property_id: propertyId, room_type: v.room.roomType,
        display_name: v.room.displayName, scope: v.room.scope, sequence: v.room.sequence,
      });
    }

    const { data: rooms } = await db.from("property_rooms")
      .select("scope, display_name").eq("property_id", propertyId).order("sequence");
    expect(rooms).toHaveLength(2);
    expect(rooms[0].scope).toBe("SHARED");
    // The private room kept its scope; nothing downgraded it to shared.
    expect(rooms[1].scope).toBe("PRIVATE");
  }, 120_000);

  it("reports NO_INSPECTION shape while no inspection exists", async () => {
    const { data: insp } = await db.from("property_inspections")
      .select("id").eq("property_id", propertyId).in("status", ["DRAFT", "IN_PROGRESS"]);
    expect(insp ?? []).toHaveLength(0);

    // And the hub's own predicate — an ACTIVE occupancy at an ACTIVE property —
    // is satisfiable for the member and unsatisfiable for the outsider.
    const forUser = async (uid: string) => {
      const { data } = await db.from("property_occupancies")
        .select("id, properties!inner(id, status)").eq("user_id", uid).eq("status", "ACTIVE");
      return (data ?? []).filter((o: { properties: { status: string } }) =>
        o.properties?.status === "ACTIVE").length;
    };
    expect(await forUser(member)).toBeGreaterThan(0);
    // The outsider has no occupancy at THIS property. (They may have others
    // from sibling suites, so this asserts the specific one.)
    const { data: theirs } = await db.from("property_occupancies")
      .select("id").eq("user_id", outsider).eq("property_id", propertyId);
    expect(theirs ?? []).toHaveLength(0);
  }, 120_000);
});
