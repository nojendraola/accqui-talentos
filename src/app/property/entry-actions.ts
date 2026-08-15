"use server";

// The Move-In entry state — what the hub page should offer this person.
//
// ── ONE RESOLVER, SO THE HUB CANNOT GUESS ──────────────────────────────────
// The hub has exactly four states and they are decided here, from the database,
// not assembled in the page from three separate reads that could disagree:
//
//   NOT_IN_BETA   — the property-first product is in founder beta
//   NO_PROPERTY   — nothing set up yet; offer "Add your home"
//   NO_INSPECTION — a home exists; offer "Start your Move-In Record"
//   IN_PROGRESS   — a live Move-In exists; offer "Continue"
//
// ── WHAT IT DELIBERATELY DOES NOT DO ───────────────────────────────────────
// It never reports a property the caller has no ACTIVE occupancy at. The read
// is keyed on the occupancy, not the property, so there is no shape of this
// query that can describe somebody else's home — which is the same rule the
// duplicate resolver in `createProperty` follows.
//
// NOTE: everything exported from a "use server" file is a callable action, so
// the types live in a plain module beside it and are imported, never re-exported
// from here — a re-exported type compiles to an undefined runtime identifier.

import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isBetaCohortMember } from "@/lib/property/beta-cohort";
import { LIVE_MOVE_IN_STATUSES } from "@/lib/property/inspection";
import type { MoveInEntryState } from "@/lib/property/entry-state";

async function currentUserId(): Promise<string | null> {
  const supabase = await supabaseServer();
  const { data } = await supabase.auth.getUser();
  return data.user?.id ?? null;
}

export async function getMoveInEntryState(): Promise<MoveInEntryState> {
  const userId = await currentUserId();
  if (!userId) return { kind: "SIGNED_OUT" };

  const db = supabaseAdmin();

  // Occupancy-first: this is what makes the query incapable of describing a
  // home the caller does not occupy.
  const { data: occupancies } = await db
    .from("property_occupancies")
    .select("id, property_id, starts_on, properties!inner(id, address_line1, post_town, postcode, status)")
    .eq("user_id", userId)
    .eq("status", "ACTIVE")
    .order("starts_on", { ascending: false });

  const live = (occupancies ?? []).find((o) => {
    const p = o.properties as unknown as { status: string } | null;
    return p?.status === "ACTIVE";
  });

  // ── THE COHORT GATES CREATING, NOT PARTICIPATING ──────────────────────────
  // Checked HERE rather than at the top, and only for someone with no home.
  //
  // The gate used to be the first line of this function, which quietly killed
  // the growth loop: a housemate invited to a property would arrive with a
  // valid ACTIVE occupancy and be told the product wasn't available on their
  // account. One acquisition can become five users only if the other four can
  // actually get in.
  //
  // Being invited to a property IS the authorisation — the inviter had to hold
  // manage rights, the invitation was minted server-side against a bounded
  // start date, and accepting it created a real occupancy. Requiring a cohort
  // row on top of that would mean the founder could invite people who then
  // could not use what they were invited to.
  //
  // The beta stays controlled because the cohort still gates every path that
  // CREATES a property, its rooms, or an inspection. A stranger cannot start
  // one; a housemate can join one.
  if (!live) {
    if (!(await isBetaCohortMember(userId))) return { kind: "NOT_IN_BETA" };
    return { kind: "NO_PROPERTY" };
  }

  const property = live.properties as unknown as {
    id: string; address_line1: string; post_town: string | null; postcode: string;
  };
  const label = [property.address_line1, property.post_town, property.postcode]
    .filter(Boolean).join(", ");

  // Every inspection that is NOT terminal — which is exactly the set 0029's
  // partial unique index treats as occupying the one-live-Move-In slot.
  //
  // These must be the same set. When they were written separately this query
  // omitted READY and REVIEW, so a record in either was invisible here while
  // still blocking a new one: the hub offered "Start your Move-In Record" and
  // the insert failed on 23505 every time, permanently. Surfacing it is what
  // makes it reachable — and therefore reopenable or cancellable.
  const { data: inspection } = await db
    .from("property_inspections")
    .select("id, status, window_starts_at, window_ends_at")
    .eq("property_id", property.id)
    .in("status", [...LIVE_MOVE_IN_STATUSES])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!inspection) {
    const { count } = await db
      .from("property_rooms")
      .select("id", { count: "exact", head: true })
      .eq("property_id", property.id);
    return {
      kind: "NO_INSPECTION",
      propertyId: property.id,
      propertyLabel: label,
      roomCount: count ?? 0,
    };
  }

  return {
    kind: "IN_PROGRESS",
    propertyId: property.id,
    propertyLabel: label,
    inspectionId: inspection.id,
    windowEndsAt: inspection.window_ends_at,
  };
}
