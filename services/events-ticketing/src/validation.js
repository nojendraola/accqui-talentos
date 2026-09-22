// Input validation for staff event administration.
//
// SAME DISCIPLINE AS THE PRICING CORE, for the same reason: nothing is coerced.
// Number(null) and Number("") are both 0, so a coercing validator reads a
// missing price floor as £0.00 — an event points could take to free. Every
// value is checked for its actual type and refused otherwise.
//
// Pure module: no database, no network, no clock except where a caller passes
// one in. Every rule here is also a constraint or trigger in
// db/001_events_foundation.sql. That duplication is deliberate — this layer
// produces a message an administrator can act on, and the database is what
// holds if a future code path skips this layer entirely.

export class ValidationError extends Error {
  constructor(fields) {
    super(`invalid event input: ${fields.map((f) => f.field).join(", ")}`);
    this.name = "ValidationError";
    this.fields = fields;
    this.httpStatus = 422;
    this.code = "invalid_request";
  }
}

const MAX_PENCE = 100_000_000;

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value, field, { min = 1, max, required = true }, out) {
  if (value === undefined || value === null) {
    if (required) out.push({ field, message: `${field} is required` });
    return undefined;
  }
  if (typeof value !== "string") {
    out.push({ field, message: `${field} must be text` });
    return undefined;
  }
  const trimmed = value.trim();
  if (trimmed.length < min) { out.push({ field, message: `${field} must not be empty` }); return undefined; }
  if (trimmed.length > max) { out.push({ field, message: `${field} must be ${max} characters or fewer` }); return undefined; }
  return trimmed;
}

function integer(value, field, { min, max }, out) {
  if (typeof value !== "number" || Number.isNaN(value)) {
    out.push({ field, message: `${field} must be a number` }); return undefined;
  }
  if (!Number.isSafeInteger(value)) {
    out.push({ field, message: `${field} must be a whole number` }); return undefined;
  }
  if (value < min || value > max) {
    out.push({ field, message: `${field} must be between ${min} and ${max}` }); return undefined;
  }
  return value;
}

/** An ISO instant. Rejects "2026-13-45", and rejects a bare date, because a
 *  door time without a time is not a door time. */
function instant(value, field, { required = true }, out) {
  if (value === undefined || value === null) {
    if (required) out.push({ field, message: `${field} is required` });
    return undefined;
  }
  if (typeof value !== "string") { out.push({ field, message: `${field} must be an ISO timestamp` }); return undefined; }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) { out.push({ field, message: `${field} must be a valid ISO timestamp` }); return undefined; }
  if (!/\d{4}-\d{2}-\d{2}T/.test(value)) {
    out.push({ field, message: `${field} must include a time, not only a date` }); return undefined;
  }
  return new Date(ms).toISOString();
}

/** An IANA zone, checked by asking the platform rather than against a list that
 *  would go stale. "Europe/London" passes; "BST" and "GMT+1" do not. */
function timezone(value, field, out) {
  const name = text(value, field, { max: 64 }, out);
  if (name === undefined) return undefined;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: name });
  } catch {
    out.push({ field, message: `${field} must be an IANA time zone such as Europe/London` });
    return undefined;
  }
  return name;
}

function conditions(value, out) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) { out.push({ field: "entryConditions", message: "entryConditions must be a list" }); return undefined; }
  if (value.length > 20) { out.push({ field: "entryConditions", message: "at most 20 entry conditions" }); return undefined; }
  const cleaned = [];
  value.forEach((item, index) => {
    const line = text(item, `entryConditions[${index}]`, { max: 1000 }, out);
    if (line !== undefined) cleaned.push(line);
  });
  return cleaned;
}

/**
 * Validate a staff event-creation payload.
 *
 * Returns a normalised object, or throws ValidationError listing EVERY problem
 * at once — an administrator filling a form should not discover its faults one
 * refresh at a time.
 */
export function validateEventInput(body, { partial = false } = {}) {
  const out = [];
  if (!isPlainObject(body)) throw new ValidationError([{ field: "body", message: "body must be an object" }]);

  const allowed = new Set([
    "title", "description", "artworkObject", "venueName", "venueAddress", "venueCity",
    "startsAt", "endsAt", "timezone", "entryConditions",
    "regularPence", "minimumPence", "salesOpenAt", "salesCloseAt",
    "allocation",
  ]);
  for (const key of Object.keys(body)) {
    // An unknown field is refused rather than ignored: silently dropping
    // "minimumPrice" when the column is "minimumPence" publishes an event at a
    // floor nobody chose.
    if (key === "maxPerAccount") {
      // Named explicitly, because an old client sending it must learn that it
      // no longer does anything rather than believe a limit was configured.
      out.push({ field: key, message: "maxPerAccount was removed: there is no per-account purchase limit. "
        + "Customers may buy up to the remaining allocation." });
    } else if (!allowed.has(key)) {
      out.push({ field: key, message: `unknown field ${key}` });
    }
  }

  const req = (key) => !partial || key in body;
  const v = {};

  if (req("title"))        v.title = text(body.title, "title", { max: 200 }, out);
  if ("description" in body || !partial) v.description = text(body.description ?? "", "description", { min: 0, max: 4000, required: false }, out) ?? "";
  if ("artworkObject" in body) {
    v.artworkObject = body.artworkObject === null ? null : text(body.artworkObject, "artworkObject", { max: 512 }, out);
  }
  if (req("venueName"))    v.venueName = text(body.venueName, "venueName", { max: 200 }, out);
  if (req("venueAddress")) v.venueAddress = text(body.venueAddress, "venueAddress", { max: 300 }, out);
  if (req("venueCity"))    v.venueCity = text(body.venueCity, "venueCity", { max: 120 }, out);

  if (req("startsAt"))     v.startsAt = instant(body.startsAt, "startsAt", {}, out);
  if (req("endsAt"))       v.endsAt = instant(body.endsAt, "endsAt", {}, out);
  if (req("timezone"))     v.timezone = timezone(body.timezone ?? "Europe/London", "timezone", out);

  if ("entryConditions" in body || !partial) v.entryConditions = conditions(body.entryConditions, out);

  if (req("regularPence")) v.regularPence = integer(body.regularPence, "regularPence", { min: 0, max: MAX_PENCE }, out);
  if (req("minimumPence")) v.minimumPence = integer(body.minimumPence, "minimumPence", { min: 0, max: MAX_PENCE }, out);
  if (req("allocation"))   v.allocation = integer(body.allocation, "allocation", { min: 0, max: 1_000_000 }, out);

  if ("salesOpenAt" in body)  v.salesOpenAt = body.salesOpenAt === null ? null : instant(body.salesOpenAt, "salesOpenAt", {}, out);
  if ("salesCloseAt" in body) v.salesCloseAt = body.salesCloseAt === null ? null : instant(body.salesCloseAt, "salesCloseAt", {}, out);

  // Cross-field rules, only once both sides are individually valid — otherwise
  // a missing field produces a second, confusing error about their relationship.
  if (v.minimumPence !== undefined && v.regularPence !== undefined && v.minimumPence > v.regularPence) {
    out.push({
      field: "minimumPence",
      message: "the minimum price must not be above the regular price",
    });
  }
  if (v.startsAt !== undefined && v.endsAt !== undefined && new Date(v.endsAt) <= new Date(v.startsAt)) {
    out.push({ field: "endsAt", message: "the event must end after it starts" });
  }
  if (v.salesOpenAt && v.salesCloseAt && new Date(v.salesCloseAt) <= new Date(v.salesOpenAt)) {
    out.push({ field: "salesCloseAt", message: "sales must close after they open" });
  }

  if (out.length > 0) throw new ValidationError(out);
  return v;
}

const TRANSITIONS = {
  DRAFT: new Set(["PUBLISHED", "CANCELLED"]),
  PUBLISHED: new Set(["SALES_CLOSED", "CANCELLED"]),
  SALES_CLOSED: new Set(["CANCELLED"]),
  CANCELLED: new Set(),
};

/** The transition table, mirrored from the database trigger so the API can
 *  refuse with a clear message before touching a connection. The database is
 *  still the enforcer; this is the explanation. */
export function isAllowedTransition(from, to) {
  return TRANSITIONS[from]?.has(to) ?? false;
}

export function allowedTransitionsFrom(from) {
  return [...(TRANSITIONS[from] ?? [])];
}
