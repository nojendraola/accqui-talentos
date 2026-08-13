// Property authority helpers.
//
// NAMING IS ARCHITECTURE HERE. Property is the collaboration boundary; tenancy
// is lineage. There is deliberately no getTenancyHousehold() in this codebase —
// a room-by-room HMO has three tenancies and ONE household, so any API shaped
// around tenancy identity would encode the exact bug this design exists to
// avoid.
//
// Server-only. These read through the service-role client and are the in-code
// authority check that must precede every write, because the service role
// bypasses RLS.

import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/types";
import { canActOnProperty, canReadProperty, type OccupancyStatus } from "./occupancy";

/**
 * Row aliases over the GENERATED schema — projections, not hand-written copies.
 * They exist so call sites read as domain nouns instead of a four-level index,
 * and they break loudly if a column is renamed in a future migration.
 */
export type PropertyOccupancyRow =
  Database["public"]["Tables"]["property_occupancies"]["Row"];
export type PropertyRoomRow =
  Database["public"]["Tables"]["property_rooms"]["Row"];
/**
 * Insert shape, which is NOT `Partial<Row>`: the generated type knows
 * display_name, property_id, room_type and scope are required. The temporary
 * shim modelled inserts as Partial<Row> and hid that — notably that `scope` has
 * no default and must always be stated.
 */
export type PropertyRoomInsert =
  Database["public"]["Tables"]["property_rooms"]["Insert"];

export interface PropertyAuthority {
  occupancy: PropertyOccupancyRow | null;
  canRead: boolean;
  canManage: boolean;
}

const NO_AUTHORITY: PropertyAuthority = {
  occupancy: null,
  canRead: false,
  canManage: false,
};

/**
 * Resolve what this user may do at this property.
 *
 * Picks the user's most relevant occupancy: a live one if present, otherwise
 * the most recent. A returning occupant has two rows, and only the current one
 * confers management authority.
 *
 * Fails CLOSED on any query error.
 */
export async function getPropertyAuthority(
  propertyId: string,
  userId: string,
): Promise<PropertyAuthority> {
  if (!propertyId || !userId) return NO_AUTHORITY;

  const db = supabaseAdmin();
  const { data, error } = await db
    .from("property_occupancies")
    .select("*")
    .eq("property_id", propertyId)
    .eq("user_id", userId)
    .order("starts_on", { ascending: false });

  if (error) {
    console.error("[property-access] authority lookup failed:", error.message);
    return NO_AUTHORITY;
  }

  const rows = (data ?? []) as PropertyOccupancyRow[];
  if (rows.length === 0) return NO_AUTHORITY;

  // Prefer an active occupancy; otherwise the most recent by start date.
  const occupancy = rows.find((r) => r.status === "ACTIVE") ?? rows[0];
  const status = occupancy.status as OccupancyStatus;

  return {
    occupancy,
    canRead: canReadProperty(status),
    canManage: canActOnProperty(status) && occupancy.can_manage === true,
  };
}

/** May this user see the property at all? Includes former occupants. */
export async function canReadPropertyAs(
  propertyId: string,
  userId: string,
): Promise<boolean> {
  return (await getPropertyAuthority(propertyId, userId)).canRead;
}

/** May this user configure rooms / tenancies / invitations at this property? */
export async function canManagePropertyAs(
  propertyId: string,
  userId: string,
): Promise<boolean> {
  return (await getPropertyAuthority(propertyId, userId)).canManage;
}

/**
 * Everyone who occupies this property, past and present — the household.
 * Property-scoped by construction; tenancy is not consulted.
 */
export async function getPropertyOccupancies(
  propertyId: string,
): Promise<PropertyOccupancyRow[]> {
  const db = supabaseAdmin();
  const { data, error } = await db
    .from("property_occupancies")
    .select("*")
    .eq("property_id", propertyId)
    .order("starts_on", { ascending: true });

  if (error) {
    console.error("[property-access] occupancy list failed:", error.message);
    return [];
  }
  return (data ?? []) as PropertyOccupancyRow[];
}
