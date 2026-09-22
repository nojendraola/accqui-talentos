import { z } from "zod";

// Shared by the browser form and the server route. The browser copy is a
// convenience only: every rule is enforced again on the server, and the
// Rewards API applies the authoritative eligibility policy after that.

export const RENT_EVIDENCE_MAX_BYTES = 8 * 1024 * 1024;
export const RENT_EVIDENCE_MEDIA_TYPES = ["image/jpeg", "image/png", "application/pdf"] as const;
export type RentEvidenceMediaType = (typeof RENT_EVIDENCE_MEDIA_TYPES)[number];

export const RENT_RECIPIENT_TYPES = [
  ["landlord", "Landlord"],
  ["letting_agency", "Letting agency"],
  ["student_accommodation", "Student accommodation"],
  ["friend_or_housemate", "Friend or housemate"],
  ["family", "Family member"],
  ["other", "Someone else"],
] as const;

export const RENT_PAYER_TYPES = [
  ["self", "I paid it"],
  ["parent_or_sponsor", "A parent or sponsor"],
  ["friend_or_housemate", "A friend or housemate"],
  ["other", "Someone else"],
] as const;

type RecipientType = (typeof RENT_RECIPIENT_TYPES)[number][0];
type PayerType = (typeof RENT_PAYER_TYPES)[number][0];

const recipientTypes = RENT_RECIPIENT_TYPES.map(([value]) => value) as [RecipientType, ...RecipientType[]];
const payerTypes = RENT_PAYER_TYPES.map(([value]) => value) as [PayerType, ...PayerType[]];

// Metadata travels to the Rewards API as HTTP header values, which only carry
// Latin-1 safely. Names are limited to printable Latin characters so a renter
// gets a clear message instead of an opaque transport failure.
const LATIN_NAME = /^[\p{Script=Latin}0-9 .,'&()\-/]+$/u;

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function monthIndex(month: string): number {
  const [year, m] = month.split("-").map(Number);
  return year * 12 + (m - 1);
}

function validDay(day: string): boolean {
  if (!DAY.test(day)) return false;
  const parsed = new Date(`${day}T12:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day;
}

/** Latest selectable rent month: next month, because rent is often paid in advance. */
export function latestRentMonth(now = new Date()): string {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return next.toISOString().slice(0, 7);
}

/** Earliest selectable rent month: eleven months back from the current month. */
export function earliestRentMonth(now = new Date()): string {
  const earliest = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1));
  return earliest.toISOString().slice(0, 7);
}

/** Latest payment date: today in UTC plus one day of timezone tolerance. */
export function latestPaymentDate(now = new Date()): string {
  return new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function rentEvidenceFieldsAt(now: Date) {
  return z.object({
    tenancyMonth: z.string().regex(MONTH, "Choose the month this rent covers.")
      .refine((value) => monthIndex(value) >= monthIndex(earliestRentMonth(now)) && monthIndex(value) <= monthIndex(latestRentMonth(now)), "Choose a rent month from the last year or next month."),
    paymentDate: z.string().refine(validDay, "Enter the date the payment was made.")
      .refine((value) => value <= latestPaymentDate(now), "The payment date cannot be in the future."),
    amountPounds: z.coerce.number({ error: "Enter the amount paid." }).positive("Enter the amount paid.").max(100_000, "Enter the amount paid in pounds, up to £100,000.")
      .refine((value) => Math.abs(Math.round(value * 100) - value * 100) < 1e-6, "Use pounds and pence, for example 725.50."),
    recipientType: z.enum(recipientTypes, { error: "Choose who received the rent." }),
    payerType: z.enum(payerTypes, { error: "Choose who made the payment." }),
    recipientName: z.string().trim().min(2, "Enter the name shown on the payment.").max(160, "Use 160 characters or fewer.")
      .regex(LATIN_NAME, "Use the recipient name in English letters, as it appears on the payment."),
  }).superRefine((value, context) => {
    // A payment for a month is normally made shortly before or during it.
    // Anything far outside that window is almost certainly the wrong month.
    if (!MONTH.test(value.tenancyMonth) || !DAY.test(value.paymentDate)) return;
    const gap = monthIndex(value.paymentDate.slice(0, 7)) - monthIndex(value.tenancyMonth);
    if (gap < -2 || gap > 2) {
      context.addIssue({ code: "custom", path: ["paymentDate"], message: "The payment date should be close to the rent month. Check both dates." });
    }
  });
}

export const rentEvidenceFields = z.object({
  tenancyMonth: z.string().regex(MONTH),
  paymentDate: z.string().refine(validDay),
  amountPounds: z.coerce.number().positive().max(100_000),
  recipientType: z.enum(recipientTypes),
  payerType: z.enum(payerTypes),
  recipientName: z.string().trim().min(2).max(160),
});

export type RentEvidenceFields = z.infer<typeof rentEvidenceFields>;
export type RentEvidenceFieldErrors = Partial<Record<keyof RentEvidenceFields | "document", string>>;

export function rentEvidenceFileProblem(file: { size: number; type: string } | null | undefined): string | null {
  if (!file || file.size === 0) return "Choose a screenshot, photo or PDF of the payment.";
  if (!(RENT_EVIDENCE_MEDIA_TYPES as readonly string[]).includes(file.type)) return "Use a JPG, PNG or PDF file.";
  if (file.size > RENT_EVIDENCE_MAX_BYTES) return "This file is over 8 MB. Use a smaller screenshot or PDF.";
  return null;
}

export function validateRentEvidence(
  raw: Record<string, unknown>,
  file: { size: number; type: string } | null | undefined,
  now = new Date(),
): { ok: true; fields: RentEvidenceFields } | { ok: false; errors: RentEvidenceFieldErrors } {
  const parsed = rentEvidenceFieldsAt(now).safeParse(raw);
  const errors: RentEvidenceFieldErrors = {};
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = issue.path[0] as keyof RentEvidenceFieldErrors | undefined;
      if (key && !errors[key]) errors[key] = issue.message;
    }
  }
  const fileProblem = rentEvidenceFileProblem(file);
  if (fileProblem) errors.document = fileProblem;
  if (!parsed.success || fileProblem) return { ok: false, errors };
  return { ok: true, fields: parsed.data };
}
