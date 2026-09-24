// Server actions for event administration.
//
// ── A SERVER ACTION IS A PUBLIC ENDPOINT ───────────────────────────────────
// The layout's `notFound()` hides the SCREENS; it does not protect the actions,
// which are reachable by their own generated ids whether or not a page rendered.
// So every action below re-checks `administrationAvailable()` itself, and the
// Events service re-checks the credential again on the other side. Three
// refusals, none of them relying on a link being hidden.
//
// ── WHAT THESE ACTIONS DO NOT DO ───────────────────────────────────────────
// No refund, paid-order cancellation or event cancellation. Those remain
// manual, by email to support@accqui.com. In addition to publishing and closing
// sales, staff can safely abandon an UNPAID Stripe checkout: the Events service
// must prove every intent cancelled before it releases points or inventory.
//
// ── EXPECTED VERSION IS NOT OPTIONAL ───────────────────────────────────────
// Every mutation carries the version the form was rendered from. Two
// administrators editing one event must not silently overwrite each other, and
// a customer's quote frozen against version 4 must not be honoured against a
// version 5 nobody re-accepted. The service answers 409 `stale_version`, and
// the message tells the administrator to reload rather than retrying blindly.

"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  AdministrationError, administrationAvailable, staffCall, type StaffEvent,
} from "@/lib/events/administration/server";
import { ArtworkError, artworkStoreAvailable, storeArtwork } from "@/lib/events/administration/artwork";
import type { AdminFormState } from "@/lib/events/administration/form-state";
import { zonedInstant } from "@/lib/events/administration/time";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** What was typed, so a refused form can be handed back with it still in it.
 *
 *  Text entries only: a File has no place in a state object, and the
 *  acknowledgement is deliberately NOT restored — re-confirming a publish is
 *  the one thing an administrator should have to do again. */
function submitted(form: FormData): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [name, value] of form.entries()) {
    if (typeof value !== "string") continue;
    if (name === "acknowledged") continue;
    values[name] = value;
  }
  return values;
}

/** Turn whatever went wrong into something an administrator can act on, and
 *  never into a stack trace or a service internal. */
function failure(error: unknown, form: FormData): AdminFormState {
  if (error instanceof AdministrationError) {
    return {
      status: "error", message: error.message, fields: [...error.fields],
      values: submitted(form),
    };
  }
  if (error instanceof ArtworkError) {
    return { status: "error", message: error.message, values: submitted(form) };
  }
  return { status: "error", message: "That could not be saved. Try again.", values: submitted(form) };
}

function guard(): void {
  if (!administrationAvailable()) {
    throw new AdministrationError(404, "administration_unavailable",
      "Event administration is not available.");
  }
}

/* ── Reading the form ───────────────────────────────────────────────────────
 *
 * Nothing is coerced. `Number("")` is 0, so a coercing reader turns an empty
 * price floor into "free", and an empty allocation into "none". Each helper
 * distinguishes absent from invalid and lets the service refuse the rest with
 * its own field-level messages. */

function text(form: FormData, name: string): string | undefined {
  const value = form.get(name);
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function pence(form: FormData, name: string): number | undefined {
  const raw = text(form, name);
  if (raw === undefined) return undefined;
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) return Number.NaN;
  return Math.round(Number(raw) * 100);
}

function whole(form: FormData, name: string): number | undefined {
  const raw = text(form, name);
  if (raw === undefined) return undefined;
  if (!/^\d+$/.test(raw)) return Number.NaN;
  return Number(raw);
}

/** A local date-and-time from the form, read in the EVENT'S zone.
 *
 *  `undefined` means the field was left out; `null` means it was filled in with
 *  something that is not a date and a time. The two are different answers and
 *  the caller treats them differently. */
function instant(form: FormData, name: string, timezone: string): string | undefined | null {
  const raw = text(form, name);
  if (raw === undefined) return undefined;
  return zonedInstant(raw, timezone);
}

function conditions(form: FormData): string[] {
  const raw = form.get("entryConditions");
  if (typeof raw !== "string") return [];
  return raw.split("\n").map((line) => line.trim()).filter((line) => line.length > 0);
}

/** The event fields shared by create and edit. Returns the payload, or the
 *  field problems this layer can see before the service is asked. */
function eventFields(form: FormData): { payload: Record<string, unknown>; problems: { field: string; message: string }[] } {
  const problems: { field: string; message: string }[] = [];
  const timezone = text(form, "timezone") ?? "Europe/London";
  const payload: Record<string, unknown> = {
    title: text(form, "title"),
    description: form.get("description") === null ? undefined : String(form.get("description")).trim(),
    venueName: text(form, "venueName"),
    venueAddress: text(form, "venueAddress"),
    venueCity: text(form, "venueCity"),
    timezone,
    entryConditions: conditions(form),
  };

  for (const [name, label] of [["startsAt", "Start"], ["endsAt", "End"]] as const) {
    const value = instant(form, name, timezone);
    if (value === null) problems.push({ field: name, message: `${label} must be a date and a time.` });
    else payload[name] = value;
  }
  for (const [name, label] of [["salesOpenAt", "Sales open"], ["salesCloseAt", "Sales close"]] as const) {
    const raw = text(form, name);
    if (raw === undefined) { payload[name] = null; continue; }
    const value = instant(form, name, timezone);
    if (value === null) problems.push({ field: name, message: `${label} must be a date and a time.` });
    else payload[name] = value;
  }
  for (const [name, label] of [["regularPence", "Regular price"], ["minimumPence", "Minimum selling price"]] as const) {
    const value = pence(form, name);
    if (value === undefined || Number.isNaN(value)) {
      problems.push({ field: name, message: `${label} must be an amount in pounds, such as 12.00.` });
    } else payload[name] = value;
  }

  for (const key of Object.keys(payload)) {
    if (payload[key] === undefined) delete payload[key];
  }
  return { payload, problems };
}

/* ── The actions ────────────────────────────────────────────────────────── */

export async function createEventAction(
  _previous: AdminFormState, form: FormData,
): Promise<AdminFormState> {
  guard();
  const { payload, problems } = eventFields(form);
  const allocation = whole(form, "allocation");
  if (allocation === undefined || Number.isNaN(allocation)) {
    problems.push({ field: "allocation", message: "Accqui allocation must be a whole number of tickets." });
  } else {
    payload.allocation = allocation;
  }
  if (problems.length > 0) {
    return { status: "error", message: "Check the highlighted fields.", fields: problems, values: submitted(form) };
  }

  let created: StaffEvent;
  try {
    created = await staffCall<StaffEvent>("events", { method: "POST", body: payload });
  } catch (error) {
    return failure(error, form);
  }
  // A new event is always a DRAFT: the service decides that, not this form.
  // Publishing is a separate, explicit act on the next screen.
  revalidatePath("/staff/event-administration");
  redirect(`/staff/event-administration/${created.id}?created=1`);
}

export async function updateEventAction(
  _previous: AdminFormState, form: FormData,
): Promise<AdminFormState> {
  guard();
  const eventId = text(form, "eventId");
  const expectedVersion = whole(form, "expectedVersion");
  if (!eventId || !UUID.test(eventId) || expectedVersion === undefined || Number.isNaN(expectedVersion)) {
    return { status: "error", message: "That form is out of date. Reload the page and try again.", values: submitted(form) };
  }
  const { payload, problems } = eventFields(form);
  if (problems.length > 0) {
    return { status: "error", message: "Check the highlighted fields.", fields: problems, values: submitted(form) };
  }

  try {
    await staffCall(`events/${eventId}`, {
      method: "PATCH", body: { ...payload, expectedVersion },
    });
  } catch (error) {
    return failure(error, form);
  }
  revalidatePath(`/staff/event-administration/${eventId}`);
  revalidatePath("/staff/event-administration");
  return { status: "ok", message: "Saved." };
}

/**
 * Change how many tickets Accqui has for this event.
 *
 * Separate from the edit form because it is a different kind of decision, and
 * because the service enforces a rule the other fields do not have: an
 * allocation below what is already held and sold is refused
 * (`allocation_below_commitments`), in code and again by a database trigger.
 * Those tickets belong to customers. This screen never tries to work around it.
 */
export async function setAllocationAction(
  _previous: AdminFormState, form: FormData,
): Promise<AdminFormState> {
  guard();
  const eventId = text(form, "eventId");
  const allocation = whole(form, "allocation");
  if (!eventId || !UUID.test(eventId)) {
    return { status: "error", message: "That form is out of date. Reload the page and try again.", values: submitted(form) };
  }
  if (allocation === undefined || Number.isNaN(allocation)) {
    return {
      status: "error", message: "Check the highlighted field.",
      fields: [{ field: "allocation", message: "Allocation must be a whole number of tickets." }],
      values: submitted(form),
    };
  }
  try {
    await staffCall(`events/${eventId}/allocation`, { method: "POST", body: { allocation } });
  } catch (error) {
    return failure(error, form);
  }
  revalidatePath(`/staff/event-administration/${eventId}`);
  revalidatePath("/staff/event-administration");
  return { status: "ok", message: `Allocation set to ${allocation}.` };
}

/**
 * Publish, or close sales.
 *
 * CANCELLED is a valid transition in the service and is deliberately NOT
 * offered here: event cancellation is excluded from this increment, and an
 * irreversible state change with customer money behind it needs the workflow
 * that was excluded, not a button.
 */
export async function transitionAction(
  _previous: AdminFormState, form: FormData,
): Promise<AdminFormState> {
  guard();
  const eventId = text(form, "eventId");
  const to = text(form, "to");
  const expectedVersion = whole(form, "expectedVersion");
  if (!eventId || !UUID.test(eventId) || expectedVersion === undefined || Number.isNaN(expectedVersion)) {
    return { status: "error", message: "That form is out of date. Reload the page and try again.", values: submitted(form) };
  }
  if (to !== "PUBLISHED" && to !== "SALES_CLOSED") {
    return { status: "error", message: "Only publishing and closing sales are available here.", values: submitted(form) };
  }
  // The acknowledgement is checked HERE as well as being required in the form.
  // A `required` attribute is a convenience for the person filling the form, not
  // a control: the action is reachable without ever rendering the page. This is
  // the only state change on this screen that customers see immediately, so it
  // is worth the second check.
  if (form.get("acknowledged") !== "yes") {
    return {
      status: "error",
      message: to === "PUBLISHED"
        ? "Confirm you understand that customers will be able to buy tickets."
        : "Confirm you understand that no new checkout can start.",
    };
  }
  try {
    await staffCall(`events/${eventId}/transitions`, {
      method: "POST", body: { to, expectedVersion },
    });
  } catch (error) {
    return failure(error, form);
  }
  revalidatePath(`/staff/event-administration/${eventId}`);
  revalidatePath("/staff/event-administration");
  // Customers read a different route entirely, and it caches nothing — but the
  // listing is rendered on the Partners page too, so both are refreshed.
  revalidatePath("/app/events");
  return {
    status: "ok",
    message: to === "PUBLISHED"
      ? "Published. Customers can find this event now."
      : "Sales closed. No new checkout can start.",
  };
}

/**
 * Acknowledge one attention item (migration 018): a person looked at it and
 * says what they did. It resolves nothing and changes nothing else. Abandoned
 * work is not acknowledgeable; it is retried.
 */
export async function acknowledgeAttentionAction(
  _previous: AdminFormState, form: FormData,
): Promise<AdminFormState> {
  guard();
  const kind = text(form, "kind");
  const ref = text(form, "ref");
  const note = text(form, "note");
  if ((kind !== "PAYMENT_EVENT" && kind !== "TICKET_DELIVERY") || !ref || ref.length > 255) {
    return { status: "error", message: "That form is out of date. Reload the page and try again.", values: submitted(form) };
  }
  if (!note || note.length < 3) {
    return { status: "error", message: "Say what was done about it (for example: refunded manually in Stripe).",
      values: submitted(form) };
  }
  try {
    await staffCall("orders/attention/acknowledgements", { method: "POST", body: { kind, ref, note } });
  } catch (error) {
    return failure(error, form);
  }
  revalidatePath("/staff/event-administration/attention");
  return { status: "ok", message: "Acknowledged." };
}

/**
 * Mark one ticket NOT VALID FOR ENTRY, with a note saying why.
 *
 * The refunded-ticket admission procedure (DECISIONS, 23 Sep 2026). It is not a
 * refund and does not start one: it moves no money and no points and releases
 * no seat. It cannot be undone from here. The service records it at once; a
 * door phone learns it only from a newer pack, and the answer says which.
 */
export async function revokeTicketEntryAction(
  _previous: AdminFormState, form: FormData,
): Promise<AdminFormState> {
  guard();
  const eventId = text(form, "eventId");
  const ticketId = text(form, "ticketId");
  const note = text(form, "note");
  if (!eventId || !UUID.test(eventId) || !ticketId || !UUID.test(ticketId)) {
    return { status: "error", message: "That form is out of date. Reload the page and try again.", values: submitted(form) };
  }
  if (!note || note.length < 3) {
    return { status: "error", message: "Say why this ticket may not enter (for example: refunded by email on 23 Sep).",
      values: submitted(form) };
  }
  if (form.get("acknowledged") !== "yes") {
    return { status: "error", message: "Confirm you understand that this cannot be undone.", values: submitted(form) };
  }
  let answer: { alreadyRevoked: boolean; doorPack: { message: string } };
  try {
    answer = await staffCall(`tickets/${ticketId}/entry-revocation`, { method: "POST", body: { note } });
  } catch (error) {
    return failure(error, form);
  }
  revalidatePath(`/staff/event-administration/${eventId}/orders`);
  revalidatePath(`/staff/events/${eventId}`);
  return {
    status: "ok",
    message: `${answer.alreadyRevoked ? "Already marked not valid for entry." : "Marked not valid for entry."} `
      + `Recorded on the server. ${answer.doorPack.message}`,
  };
}

/**
 * Safely abandon an unpaid Stripe checkout.
 *
 * This is not a refund or a paid-order cancellation. The Events service looks
 * the customer up from the order, cancels and re-reads every Stripe intent,
 * then releases the points hold and ticket inventory in that order. If either
 * provider is uncertain, the holds remain in place and the action fails closed.
 */
export async function abandonCheckoutAction(
  _previous: AdminFormState, form: FormData,
): Promise<AdminFormState> {
  guard();
  const eventId = text(form, "eventId");
  const orderId = text(form, "orderId");
  if (!eventId || !UUID.test(eventId) || !orderId || !UUID.test(orderId)) {
    return { status: "error", message: "That form is out of date. Reload the page and try again.", values: submitted(form) };
  }
  if (form.get("acknowledged") !== "yes") {
    return {
      status: "error",
      message: "Confirm that this is an unpaid abandoned checkout and that Stripe must report every payment cancelled.",
    };
  }

  let result: { status: string; releasePending: boolean; message: string };
  try {
    result = await staffCall(`orders/${orderId}/checkout/abandon`, { method: "POST", body: {} });
  } catch (error) {
    return failure(error, form);
  }

  revalidatePath(`/staff/event-administration/${eventId}/orders`);
  revalidatePath(`/staff/event-administration/${eventId}`);
  return {
    status: "ok",
    message: result.releasePending
      ? "Stripe confirmed cancellation, but the release is not complete and the tickets remain held. Review the payment attention status before retrying."
      : "Checkout abandoned safely. Stripe confirmed cancellation; points and tickets were released once.",
  };
}

/**
 * Attach official artwork.
 *
 * The bytes go to a DEVELOPMENT stand-in for Cloud Storage; the event row
 * stores the object NAME the server chose, never a URL. See
 * `src/lib/events/administration/artwork.ts` for what that does and does not
 * prove.
 */
export async function uploadArtworkAction(
  _previous: AdminFormState, form: FormData,
): Promise<AdminFormState> {
  guard();
  if (!artworkStoreAvailable()) {
    return { status: "error", message: "Artwork storage is not configured on this preview.", values: submitted(form) };
  }
  const eventId = text(form, "eventId");
  const expectedVersion = whole(form, "expectedVersion");
  const file = form.get("artwork");
  if (!eventId || !UUID.test(eventId) || expectedVersion === undefined || Number.isNaN(expectedVersion)) {
    return { status: "error", message: "That form is out of date. Reload the page and try again.", values: submitted(form) };
  }
  if (!(file instanceof File) || file.size === 0) {
    return { status: "error", message: "Choose a PNG, JPEG or WebP image to upload.", values: submitted(form) };
  }
  try {
    const artworkObject = await storeArtwork(eventId, file);
    await staffCall(`events/${eventId}`, {
      method: "PATCH", body: { artworkObject, expectedVersion },
    });
  } catch (error) {
    return failure(error, form);
  }
  revalidatePath(`/staff/event-administration/${eventId}`);
  revalidatePath("/staff/event-administration");
  return { status: "ok", message: "Artwork saved." };
}
