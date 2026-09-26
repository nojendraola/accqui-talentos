// Matching people on the desk by email or phone. Pure and dependency-free so
// the desk page can warn about a duplicate as staff type.

/**
 * Digits only, with a UK +44 prefix read as the leading 0, so "07700 900123",
 * "+44 7700 900123", "0044 7700 900123" and "+44 (0)7700 900123" all match.
 */
export function normalisePhone(phone: string | null | undefined): string | undefined {
  let digits = (phone ?? "").replace(/\D/g, "");
  if (!digits) return undefined;
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("44") && digits.length >= 12) {
    const national = digits.slice(2);
    return national.startsWith("0") ? national : `0${national}`;
  }
  return digits;
}

type Contact = { readonly email?: string | null; readonly phone?: string | null };

/** Whether two sets of contact details belong to the same person on the desk. */
export function sameContact(a: Contact, b: Contact): boolean {
  const emailA = a.email?.trim().toLowerCase();
  if (emailA && emailA === b.email?.trim().toLowerCase()) return true;
  const phoneA = normalisePhone(a.phone);
  return Boolean(phoneA && phoneA.length >= 7 && phoneA === normalisePhone(b.phone));
}

/** People already on the desk with this email or phone, leaving out a save that is only being replayed. */
export function duplicateIds(
  rows: readonly (Contact & { readonly id: string; readonly submission_key?: string | null })[],
  input: Contact,
  submissionKey?: string,
): string[] {
  return rows.filter((row) => row.submission_key !== submissionKey && sameContact(input, row)).map((row) => row.id);
}
