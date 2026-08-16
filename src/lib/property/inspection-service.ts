import "server-only";

// Creating a Move-In inspection, for a caller the module never resolves itself.
//
// ── WHY THIS IS NOT IN inspection-actions.ts ───────────────────────────────
// The action resolved its caller from the cookie session on its first line, so
// the authority checks that follow — cohort, `canManage`, jurisdiction, rooms —
// were only reachable by something that had a cookie. The native API has no
// cookie and must never look at one (`src/lib/auth/actor.ts` explains at length
// why: native clients share an origin with the web app, so a cookie would
// authenticate exactly the requests we have to refuse). Two callers needing the
// same checks with two different identity sources is the situation where a
// second copy of the checks appears, and the copy is always the weaker one.
//
// So identity is a PARAMETER here and nothing in this file can discover it. The
// web action resolves the cookie user and calls in; the /v1 route resolves the
// bearer actor and calls in. The boundary is written once.
//
// ── WHAT THE CALLER STILL CANNOT CHOOSE ────────────────────────────────────
// One argument beyond identity: which property. The window, the type, the
// status, the occupancy, the LEAD participant and the room snapshot are all
// server-determined, and there is deliberately no parameter through which any
// of them could arrive. That is stronger than validating them away — a caller
// supplying a 5-year window has nowhere to put it.

import { logAudit } from "@/lib/audit";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isBetaCohortMember } from "@/lib/property/beta-cohort";
import { getPropertyAuthority } from "@/lib/property/access";
import {
  defaultInspectionWindow,
  validateInspectionWindow,
} from "@/lib/property/inspection";

export interface CreateInspectionData {
  inspectionId: string;
  /**
   * How many rooms were snapshotted. Useful to a client that wants to say "12
   * rooms to walk"; it is a COUNT and never the rooms themselves.
   */
  roomCount: number;
}

/**
 * Every way creating an inspection can be refused, as a closed set.
 *
 * Closed because the /v1 route switches on it to choose an HTTP status, and a
 * free-form string there means a new refusal silently lands in whatever the
 * `default` branch is — which would be a 500 for something that is not a
 * defect. Adding a member here breaks the route's exhaustive map, which is the
 * point.
 *
 * These are CAUSES, not statuses. "The property is archived" and "you may not
 * manage this property" are the same 403 to a careless mapper and two entirely
 * different sentences to the person holding the phone.
 */
export type CreateInspectionRefusal =
  | "NOT_IN_BETA"
  | "NO_AUTHORITY"
  | "PROPERTY_NOT_FOUND"
  | "PROPERTY_ARCHIVED"
  | "UNSUPPORTED_JURISDICTION"
  | "NO_ROOMS"
  | "WINDOW_INVALID"
  | "ALREADY_LIVE"
  | "CREATE_FAILED";

export type CreateInspectionOutcome =
  | { ok: true; data: CreateInspectionData }
  | {
      ok: false;
      reason: CreateInspectionRefusal;
      /**
       * Renter-facing, and safe to display: no table names, no driver text, no
       * environment variable names. Both callers show THIS string, so the web
       * and the native app cannot drift into telling the same person two
       * different stories about the same refusal.
       */
      message: string;
      /**
       * The machine code the SERVER ACTION has always published for this
       * refusal, carried through verbatim so the web contract is unchanged by
       * the extraction — including the refusals that deliberately publish none.
       * `reason` above is the /v1 contract; this is the web one. They are
       * separate on purpose: collapsing them would make either surface's next
       * change an edit to the other's published vocabulary.
       */
      code?: string;
    };

function refuse(
  reason: CreateInspectionRefusal,
  message: string,
  code?: string,
): CreateInspectionOutcome {
  return { ok: false, reason, message, code };
}

/**
 * Create the property's Move-In inspection on behalf of an ALREADY-VERIFIED user.
 *
 * `userId` is an assertion by the caller that it verified this identity —
 * a cookie session for the web action, a bearer token for /v1. Nothing here
 * re-checks it, and nothing here can: this function is the AUTHORISATION half
 * and identity is somebody else's job.
 *
 * Every read and write below runs on the service role, which bypasses RLS, so
 * each of the checks in here IS the boundary rather than a friendly
 * pre-flight — AGENTS.md is explicit that a missing check is a missing
 * boundary. Ordering is deliberate: cohort before authority before lifecycle,
 * so a stranger probing a property id learns nothing about it that a member
 * would not already know.
 *
 * Atomic: the three inserts happen inside one RPC, because a half-created
 * inspection would trip the one-live-per-property index and block every retry.
 */
export async function createInspectionForUser(
  propertyId: string,
  userId: string,
): Promise<CreateInspectionOutcome> {
  // Founder beta. Starting a Move-In is the act that opens the capture surface,
  // and capture is a GLOBAL flag with no cohort of its own — so this is where
  // "controlled beta" has to be enforced. Same message as an ordinary
  // permission failure: a prober learns they cannot, not that a beta exists.
  if (!(await isBetaCohortMember(userId))) {
    return refuse(
      "NOT_IN_BETA",
      "Accqui Move-In isn't available on your account yet.",
      "NOT_IN_BETA",
    );
  }

  const authority = await getPropertyAuthority(String(propertyId ?? ""), userId);
  if (!authority.occupancy || !authority.canManage) {
    return refuse("NO_AUTHORITY", "You don't have permission to start a move-in here.");
  }

  const db = supabaseAdmin();
  const { data: property } = await db
    .from("properties")
    .select("id, status, jurisdiction")
    .eq("id", propertyId)
    .maybeSingle();
  if (!property) {
    return refuse("PROPERTY_NOT_FOUND", "We couldn't find that property.");
  }

  // Lifecycle, not authorization: an ARCHIVED property keeps its history
  // readable but takes no new work.
  if (property.status !== "ACTIVE") {
    return refuse("PROPERTY_ARCHIVED", "That property is archived.", "PROPERTY_ARCHIVED");
  }
  // Jurisdiction is READ from the property, never re-inferred from the address.
  if (property.jurisdiction !== "ENGLAND") {
    return refuse(
      "UNSUPPORTED_JURISDICTION",
      "Accqui Move-In is currently available for properties in England.",
      "UNSUPPORTED_JURISDICTION",
    );
  }

  // ── THE PRECONDITION THAT KEEPS AN INSPECTION FROM BEING EMPTY ───────────
  // The RPC snapshots rooms with `insert … select from property_rooms where
  // status = 'ACTIVE'`, and a select over nothing inserts nothing — so with no
  // rooms the RPC succeeds and produces an inspection with zero rooms, which
  // then occupies the one-live-per-property slot and can never be completed.
  // Counted with the same ACTIVE predicate the RPC uses, so the two cannot
  // disagree about what "a room" is.
  const { count: roomCount } = await db
    .from("property_rooms")
    .select("id", { count: "exact", head: true })
    .eq("property_id", propertyId)
    .eq("status", "ACTIVE");
  if ((roomCount ?? 0) === 0) {
    return refuse("NO_ROOMS", "Add some rooms before starting the move-in.", "NO_ROOMS");
  }

  // Window is computed server-side and re-validated against the same bounds the
  // database enforces.
  const now = new Date();
  const win = defaultInspectionWindow(now);
  const check = validateInspectionWindow(win.startsAt, win.endsAt);
  if (!check.ok) return refuse("WINDOW_INVALID", check.reason, check.code);

  const { data: inspectionId, error } = await db.rpc(
    "create_property_inspection",
    {
      p_property_id: propertyId,
      p_occupancy_id: authority.occupancy.id,
      p_window_starts_at: win.startsAt.toISOString(),
      p_window_ends_at: win.endsAt.toISOString(),
    },
  );

  if (error || !inspectionId) {
    // 23505 here means a live move-in already exists for this property.
    console.error("[inspection] create failed:", error?.message);
    if (error?.code === "23505") {
      return refuse(
        "ALREADY_LIVE",
        "This property already has a move-in under way.",
        "ALREADY_LIVE",
      );
    }
    // The driver's message stays in the log. It names tables and constraints,
    // and this is the one place it would otherwise reach a caller.
    return refuse("CREATE_FAILED", "We couldn't start that move-in. Please try again.");
  }

  await logAudit({
    action: "property_inspection.created",
    actorId: userId,
    entityType: "property_inspection",
    entityId: String(inspectionId),
    // A count and an id. No address, no coordinate, no room names — an audit
    // payload is read by more people than the record itself.
    metadata: { property_id: propertyId, room_count: roomCount ?? 0 },
  });

  return {
    ok: true,
    data: { inspectionId: String(inspectionId), roomCount: roomCount ?? 0 },
  };
}
