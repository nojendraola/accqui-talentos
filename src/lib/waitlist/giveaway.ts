// Giveaway waitlist entry: validation and normalisation, shared by the client
// form and the server action so both sides enforce exactly the same rules.
// Pure — no I/O, no env, no Supabase — and therefore unit-testable in Vitest.

export const INSTAGRAM_ACCOUNT = {
  handle: "accqui.ai",
  url: "https://instagram.com/accqui.ai",
} as const;

export const GIVEAWAY_FIELDS = ["fullName", "email", "postcode", "address", "instagramHandle"] as const;
export type GiveawayField = (typeof GIVEAWAY_FIELDS)[number];
export type GiveawayFieldErrors = Partial<Record<GiveawayField, string>>;

export type GiveawayEntry = {
  fullName: string;
  email: string;
  /** Upper case, single standard space, e.g. "LS1 4AB". */
  postcode: string;
  /** The address line the person selected for that postcode (or typed). */
  address: string;
  /** Lowercase, no leading "@". */
  instagramHandle: string;
};

export type GiveawayValidation =
  | { ok: true; entry: GiveawayEntry }
  | { ok: false; fieldErrors: GiveawayFieldErrors };

// Same pragmatic shape check the existing waitlist and review actions use.
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const EMAIL_MAX = 320;
export const FULL_NAME_MAX = 120;
export const ADDRESS_MAX = 400;
export const HANDLE_MAX = 30;

// Instagram usernames: letters, digits, dots, underscores; case-insensitive.
const HANDLE_RE = /^[a-z0-9._]{1,30}$/;

export const GIVEAWAY_MESSAGES = {
  fullName: "Enter your full name.",
  fullNameLong: `Keep your name under ${FULL_NAME_MAX} characters.`,
  email: "Enter a valid email address.",
  postcode: "Enter a valid UK postcode.",
  address: "Find your postcode, then select your address.",
  addressLong: `Keep your address under ${ADDRESS_MAX} characters.`,
  handleEmpty: "Enter your Instagram handle.",
  handleUrl: "Enter just your handle, for example @yourhandle, not a link.",
  handleInvalid:
    "Handles use letters, numbers, dots and underscores only (up to 30 characters).",
} as const;

export function collapseWhitespace(raw: unknown): string {
  return String(raw ?? "").trim().replace(/\s+/g, " ");
}

export function normalizeEmail(raw: unknown): string {
  return String(raw ?? "").trim().toLowerCase();
}

// Pragmatic UK postcode shape (outward + inward); the address provider does
// the real lookup. Normalised to upper case with the single standard space.
const POSTCODE_RE = /^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/;
export function normalizePostcode(raw: unknown): string | null {
  const compact = String(raw ?? "").toUpperCase().replace(/\s+/g, "");
  if (!POSTCODE_RE.test(compact)) return null;
  return `${compact.slice(0, -3)} ${compact.slice(-3)}`;
}

export function isValidEmail(email: string): boolean {
  return email.length > 0 && email.length <= EMAIL_MAX && EMAIL_RE.test(email);
}

export type HandleNormalization =
  | { ok: true; handle: string }
  | { ok: false; reason: "empty" | "url" | "invalid" };

/**
 * Accepts "@handle" or "handle" and returns the canonical stored form
 * (lowercase, no "@"). A profile URL is refused rather than parsed: the product
 * has no URL support, and silently extracting a username from a link would
 * store something the person never typed.
 */
export function normalizeInstagramHandle(raw: unknown): HandleNormalization {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return { ok: false, reason: "empty" };
  if (
    /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ||
    /instagram\.com/i.test(trimmed) ||
    trimmed.includes("/") ||
    /\s/.test(trimmed)
  ) {
    return { ok: false, reason: "url" };
  }
  const handle = trimmed.replace(/^@+/, "").toLowerCase();
  if (!HANDLE_RE.test(handle)) return { ok: false, reason: "invalid" };
  return { ok: true, handle };
}

/** Display form of a stored handle. */
export function formatInstagramHandle(handle: string): string {
  return `@${handle}`;
}

export function validateGiveawayEntry(
  input: Partial<Record<GiveawayField, unknown>>,
): GiveawayValidation {
  const fieldErrors: GiveawayFieldErrors = {};

  const fullName = collapseWhitespace(input.fullName);
  if (fullName.length < 2) fieldErrors.fullName = GIVEAWAY_MESSAGES.fullName;
  else if (fullName.length > FULL_NAME_MAX) fieldErrors.fullName = GIVEAWAY_MESSAGES.fullNameLong;

  const email = normalizeEmail(input.email);
  if (!isValidEmail(email)) fieldErrors.email = GIVEAWAY_MESSAGES.email;

  const postcode = normalizePostcode(input.postcode);
  if (!postcode) fieldErrors.postcode = GIVEAWAY_MESSAGES.postcode;

  const address = collapseWhitespace(input.address);
  if (address.length < 3) fieldErrors.address = GIVEAWAY_MESSAGES.address;
  else if (address.length > ADDRESS_MAX) fieldErrors.address = GIVEAWAY_MESSAGES.addressLong;

  const handle = normalizeInstagramHandle(input.instagramHandle);
  if (!handle.ok) {
    fieldErrors.instagramHandle =
      handle.reason === "empty"
        ? GIVEAWAY_MESSAGES.handleEmpty
        : handle.reason === "url"
          ? GIVEAWAY_MESSAGES.handleUrl
          : GIVEAWAY_MESSAGES.handleInvalid;
  }

  if (Object.keys(fieldErrors).length > 0 || !handle.ok || !postcode) {
    return { ok: false, fieldErrors };
  }
  return { ok: true, entry: { fullName, email, postcode, address, instagramHandle: handle.handle } };
}
