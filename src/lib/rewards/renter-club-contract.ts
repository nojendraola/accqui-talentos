import { z } from "zod";

// Pure shared wire contract. No HTTP, credentials or server-only imports here.
export function isRenterClubEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.REWARDS_RENTER_CLUB_ENABLED === "true";
}

export const clubUuidSchema = z.uuid();
export const clubQuoteTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const clubSpendBandSchema = z.enum(["under_10", "10_24", "25_49", "50_99", "100_plus"]);
export type ClubSpendBand = z.infer<typeof clubSpendBandSchema>;
const timestamp = z.iso.datetime({ offset: true });
const label = z.string().min(1);

export const clubStatusSchema = z.strictObject({
  rentVerified: z.boolean(),
  membershipReference: z.string()
    .regex(/^AQ-[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/)
    .refine((value) => clubUuidSchema.safeParse(value.slice(3)).success),
});
export type ClubStatus = z.infer<typeof clubStatusSchema>;

export const clubOfferSchema = z.strictObject({
  offerId: clubUuidSchema,
  partnerId: clubUuidSchema,
  partnerName: label,
  title: label,
  description: z.string(),
  terms: z.string(),
  validTo: z.union([z.iso.date(), timestamp]),
  eligible: z.boolean(),
  pointsCost: z.literal(0),
  quoteToken: clubQuoteTokenSchema,
});
export type ClubOffer = z.infer<typeof clubOfferSchema>;

export const clubRedemptionSchema = z.strictObject({
  id: clubUuidSchema,
  offerId: clubUuidSchema,
  partnerId: clubUuidSchema,
  partnerName: label,
  offerTitle: label,
  terms: z.string(),
  reference: label,
  activatedAt: timestamp,
  liveUntil: timestamp,
  status: z.enum(["activated", "honoured"]),
  pointsCost: z.literal(0),
  spendBand: clubSpendBandSchema.optional(),
}).refine((value) => Date.parse(value.liveUntil) > Date.parse(value.activatedAt), {
  message: "Invalid live confirmation interval", path: ["liveUntil"],
});
export type ClubRedemption = z.infer<typeof clubRedemptionSchema>;
export const clubRedemptionsSchema = z.strictObject({ items: z.array(clubRedemptionSchema) });

export const clubActivateInputSchema = z.strictObject({
  offerId: clubUuidSchema,
  quoteToken: clubQuoteTokenSchema,
  idempotencyKey: clubUuidSchema,
  staffReady: z.literal("yes"),
});
export const clubSpendInputSchema = z.strictObject({ redemptionId: clubUuidSchema, spendBand: clubSpendBandSchema });

export type ClubActivateState =
  | { status: "idle"; idempotencyKey: string }
  | { status: "failed"; idempotencyKey: string; message: string; retryable: boolean; verifyRent?: boolean };
export type ClubSpendState =
  | { status: "idle" }
  | { status: "saved"; spendBand: ClubSpendBand }
  | { status: "failed"; message: string };

/** An activation is not evidence of payment or of the merchant honouring it. */
export function clubConfirmationIsLive(redemption: ClubRedemption, now: number): boolean {
  return redemption.status === "activated" && Number.isFinite(now)
    && now >= Date.parse(redemption.activatedAt) && now < Date.parse(redemption.liveUntil);
}

export function clubWhen(value: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Europe/London",
  }).format(new Date(value));
}
