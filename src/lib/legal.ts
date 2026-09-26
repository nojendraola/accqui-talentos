// Single source of truth for Accqui's legal identity.
//
// UK trading-disclosure rules (Companies Act 2006 s.82 + the Company,
// Limited Liability Partnership and Business (Names and Trading
// Disclosures) Regulations 2015) require the registered name, company
// number, registered office and place of registration on the website and
// on business emails. The ICO registration number belongs alongside them
// for a data controller.
//
// HONESTY RULE: leave a field as "" until the real value is known. Every
// consumer of this module renders a field ONLY when it is non-empty — we
// never show placeholder numbers, because a fabricated disclosure is worse
// than a missing one.

export const LEGAL = {
  /** Registered company name. */
  legalName: "Accqui Ltd",
  /** Companies House number, e.g. "12345678". Empty until supplied. */
  companyNumber: "",
  /** Registered office address, single line. Empty until supplied. */
  registeredOffice: "",
  /** Place of registration once the number is known. */
  registeredIn: "England and Wales",
  /** ICO registration number, e.g. "ZA123456". Empty until supplied. */
  icoRegistration: "",
  /** Public contact address. */
  contactEmail: "hello@accqui.com",
  /** The date the current Terms + Privacy notice were last materially
      changed. Update BY HAND when (and only when) the documents change —
      never stamp this programmatically. */
  documentsUpdated: "5 September 2026",
  /** Privacy notice version date; separate because privacy can change without
      silently re-versioning the terms. */
  privacyUpdated: "26 September 2026",
} as const;

/**
 * One-line legal identity for footers (web + email). Renders only what is
 * true: with no company number yet it degrades to "Accqui Ltd · Leeds, UK".
 */
export function legalLine(): string {
  const parts: string[] = [LEGAL.legalName];
  if (LEGAL.companyNumber) {
    parts.push(`Company No. ${LEGAL.companyNumber} (${LEGAL.registeredIn})`);
  }
  parts.push(LEGAL.registeredOffice || "Leeds, UK");
  if (LEGAL.icoRegistration) {
    parts.push(`ICO Reg. ${LEGAL.icoRegistration}`);
  }
  return parts.join(" · ");
}
