export type AdminCatalogueState = {
  status: "idle" | "failed" | "unknown" | "pending" | "done";
  message: string;
  idempotencyKey?: string;
  values?: Record<string, string[]>;
  fieldErrors?: Record<string, string>;
  destination?: string;
};

// Only the editable catalogue form fields are returned to the caller. Arbitrary
// browser fields and framework action metadata are never copied into feedback.
const fields = new Set([
  "partnerId", "locationId", "offerId", "idempotencyKey", "displayName", "category", "description", "tags", "brandTint",
  "name", "address", "postcode", "latitude", "longitude", "visible", "primary", "title", "type", "discountPercent",
  "pointsBonus", "cashbackPence", "terms", "validFrom", "validTo", "pointsCost", "redemptionLimitPerMember",
  "voucherValidityMinutes", "status", "maxRedemptions", "fundingAttestationId", "benefitSummary", "benefitValuePence",
  "benefitValueKind", "restrictionsSummary",
]);

export function adminCatalogueValues(form: FormData): Record<string, string[]> {
  const values: Record<string, string[]> = {};
  for (const [name, value] of form.entries()) {
    if ((fields.has(name) || /^(opens|closes)-[0-6]$/.test(name)) && typeof value === "string") {
      (values[name] ??= []).push(value.slice(0, 5000));
    }
  }
  return values;
}

export function adminCatalogueRetry(values: Record<string, string[]>): FormData {
  const form = new FormData();
  for (const [name, entries] of Object.entries(values)) for (const value of entries) form.append(name, value);
  return form;
}
