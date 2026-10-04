import { z } from "zod";

export const WORKSPACE_STATUSES = {
  members: ["active", "suspended", "closed"],
  rent: ["processing", "verified", "more_information_required", "duplicate", "not_eligible", "technical_failure"],
  ledger: ["pending", "confirmed", "reversed"],
  redemptions: ["reserved", "revealed", "redeemed", "released", "expired"],
} as const;
export type WorkspaceResource = keyof typeof WORKSPACE_STATUSES;
const count = z.string().regex(/^\d{1,30}$/);
const points = z.string().regex(/^-?\d{1,30}$/);
const timestamp = z.iso.datetime();
const id = z.uuid();
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export const workspaceSummarySchema = z.object({
  counts: z.object({
    members: z.object({ active: count, suspended: count, closed: count }),
    rent: z.object({ processing: count, verified: count, more_information_required: count, duplicate: count, not_eligible: count, technical_failure: count }),
    ledger: z.object({ pending: count, confirmed: count, reversed: count }),
    redemptions: z.object({ reserved: count, revealed: count, redeemed: count, released: count, expired: count }),
  }),
  capabilities: z.object({ manualRentReview: z.boolean(), rentEvidenceDocumentRead: z.boolean() }),
});
export type WorkspaceSummary = z.infer<typeof workspaceSummarySchema>;

const member = z.object({ id, status: z.enum(WORKSPACE_STATUSES.members), joinedAt: timestamp,
  balances: z.object({ confirmedPoints: points, pendingPoints: points, availablePoints: points }),
});
const rent = z.object({ id, memberId: id, status: z.enum(WORKSPACE_STATUSES.rent), rentalMonth: month,
  amountPence: z.number().int().nonnegative(), currency: z.literal("GBP"), submittedAt: timestamp,
});
const ledger = z.object({ id, memberId: id, eventType: z.string().max(200), status: z.enum(WORKSPACE_STATUSES.ledger),
  deltaPoints: z.number().int(), rentalMonth: month.nullable(), createdAt: timestamp,
});
const redemption = z.object({ id, memberId: id, offerId: id, partnerId: id,
  status: z.enum(WORKSPACE_STATUSES.redemptions), pointsCost: z.number().int().nonnegative(),
  reservedAt: timestamp, redeemedAt: timestamp.nullable(),
});
function page<T extends z.ZodType>(item: T) {
  return z.object({ items: z.array(item).max(100), nextCursor: z.string().regex(/^[A-Za-z0-9_-]+$/).max(512).optional() });
}
export const workspacePageSchemas = { members: page(member), rent: page(rent), ledger: page(ledger), redemptions: page(redemption) };
export type WorkspaceMember = z.infer<typeof member>;
export type WorkspaceRent = z.infer<typeof rent>;
export type WorkspaceLedger = z.infer<typeof ledger>;
export type WorkspaceRedemption = z.infer<typeof redemption>;
export type WorkspaceQuery = { status?: string; search?: string; cursor?: string };

export function workspaceQuery(resource: WorkspaceResource, input: Record<string, string | string[] | undefined>): WorkspaceQuery | null {
  const query: WorkspaceQuery = {};
  for (const key of ["status", "search", "cursor"] as const) {
    const value = input[key];
    if (value === undefined || value === "") continue;
    if (typeof value !== "string") return null;
    if (key === "status" && !(WORKSPACE_STATUSES[resource] as readonly string[]).includes(value)) return null;
    if (key === "search" && !id.safeParse(value).success) return null;
    if (key === "cursor" && (!/^[A-Za-z0-9_-]+$/.test(value) || value.length > 512)) return null;
    query[key] = value;
  }
  return query;
}

export function formatWorkspaceCount(value: string | number) {
  return BigInt(value).toLocaleString("en-GB");
}

export function totalWorkspaceCounts(values: Record<string, string>) {
  return Object.values(values).reduce((total, value) => total + BigInt(value), BigInt(0)).toString();
}
