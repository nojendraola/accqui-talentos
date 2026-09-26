import { findDeskOffer, type DeskOffer } from "./catalogue";

// Parses what desk staff type. Every personal field is optional; what is given
// is trimmed and bounded, and the email is only used when the person agreed.

export type RecipientInput = {
  readonly fullName?: string;
  readonly email?: string;
  readonly phone?: string;
  readonly address?: string;
  readonly spunWheel: boolean;
  readonly gaveFeedback: boolean;
  readonly emailConsent: boolean;
  readonly marketingConsent: boolean;
  readonly notes?: string;
};

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const SUBMISSION_KEY = /^[A-Za-z0-9-]{16,100}$/;

function text(form: FormData, name: string, max: number): string | undefined | null {
  const value = form.get(name);
  if (typeof value !== "string") return undefined;
  const clean = value.trim().replace(/\s+/g, " ");
  if (!clean) return undefined;
  return clean.length > max ? null : clean;
}

const ticked = (form: FormData, name: string) => form.get(name) === "on" || form.get(name) === "true";

export function parseRecipient(form: FormData): ParseResult<RecipientInput> {
  const fullName = text(form, "fullName", 200);
  const email = text(form, "email", 320);
  const phone = text(form, "phone", 40);
  const address = text(form, "address", 500);
  const notes = text(form, "notes", 1000);
  if (fullName === null) return { ok: false, error: "The name is too long." };
  if (email === null || (email && !EMAIL.test(email))) return { ok: false, error: "Check the email address." };
  if (phone === null || (phone && !/^[+()0-9 .-]{3,40}$/.test(phone))) return { ok: false, error: "Check the phone number." };
  if (address === null) return { ok: false, error: "The address is too long." };
  if (notes === null) return { ok: false, error: "The notes are too long." };
  const emailConsent = ticked(form, "emailConsent");
  if (emailConsent && !email) return { ok: false, error: "Add an email address, or untick the email agreement." };
  return {
    ok: true,
    value: {
      ...(fullName ? { fullName } : {}),
      ...(email ? { email: email.toLowerCase() } : {}),
      ...(phone ? { phone } : {}),
      ...(address ? { address } : {}),
      ...(notes ? { notes } : {}),
      spunWheel: ticked(form, "spunWheel"),
      gaveFeedback: ticked(form, "gaveFeedback"),
      emailConsent,
      marketingConsent: ticked(form, "marketingConsent"),
    },
  };
}

export function parseOffers(form: FormData): ParseResult<readonly DeskOffer[]> {
  const keys = [...new Set(form.getAll("offer").filter((value): value is string => typeof value === "string"))];
  if (keys.length === 0) return { ok: false, error: "Choose at least one offer." };
  if (keys.length > 20) return { ok: false, error: "That is too many offers for one person." };
  const offers = keys.map(findDeskOffer);
  if (offers.some((offer) => !offer)) return { ok: false, error: "One of the offers is no longer available. Reload the page." };
  return { ok: true, value: offers as DeskOffer[] };
}

export function parseSubmissionKey(form: FormData): ParseResult<string> {
  const key = form.get("submissionKey");
  return typeof key === "string" && SUBMISSION_KEY.test(key) ? { ok: true, value: key } : { ok: false, error: "Reload the page and try again." };
}

export function parseUuid(form: FormData, name: string): ParseResult<string> {
  const value = form.get(name);
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
    ? { ok: true, value: value.toLowerCase() }
    : { ok: false, error: "Reload the page and try again." };
}
