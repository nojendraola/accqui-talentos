import "server-only";

import { OffersDeskApiError, offersDeskApi } from "./api-client";

// Who may use the offers desk. Accqui admins and super admins may; so may
// anyone a super admin granted desk access to (offers_desk_staff), and a desk
// grant opens this desk ONLY: it is not a profiles.role, so /admin and every
// other admin feature still refuse them.
//
// Every server action calls this itself. A layout check alone would not stop a
// server action being called directly.

export type DeskRole = "super_admin" | "admin" | "desk";
export type DeskContext = { readonly userId: string; readonly role: DeskRole };
export type DeskAuth = { ok: true; ctx: DeskContext } | { ok: false; status: 401 | 403 | 503 };

export async function authorizeOffersDesk(): Promise<DeskAuth> {
  try {
    const ctx = await offersDeskApi().access();
    return { ok: true, ctx };
  } catch (error) {
    if (error instanceof OffersDeskApiError && (error.status === 401 || error.status === 403)) {
      return { ok: false, status: error.status };
    }
    return { ok: false, status: 503 };
  }
}

export class DeskAccessError extends Error {
  constructor(readonly status: 401 | 403 | 503) {
    super(status === 401
      ? "Please sign in again."
      : status === 403
        ? "You do not have access to the offers desk."
        : "The offers desk is temporarily unavailable.");
  }
}

export async function requireOffersDesk(): Promise<DeskContext> {
  const auth = await authorizeOffersDesk();
  if (!auth.ok) throw new DeskAccessError(auth.status);
  return auth.ctx;
}

/** Granting desk access and voiding vouchers stay with super admins. */
export async function requireDeskSuperAdmin(): Promise<DeskContext> {
  const ctx = await requireOffersDesk();
  if (ctx.role !== "super_admin") throw new DeskAccessError(403);
  return ctx;
}
