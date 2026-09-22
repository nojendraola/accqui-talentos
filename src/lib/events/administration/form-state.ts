// The shape a staff form's server action reports back.
//
// It lives here rather than in the actions module because a `"use server"` file
// may only export async functions — a constant or a type exported from one is a
// build error. Keeping it apart also means a client component can import the
// type without importing the actions themselves.

export interface AdminFormState {
  status: "idle" | "ok" | "error";
  message?: string;
  /** Field-level problems, as the service reports them: every problem at once,
   *  so an administrator filling a form does not discover its faults one
   *  submission at a time. */
  fields?: { field: string; message: string }[];
  /** What was submitted, echoed back so a refused form can be restored.
   *
   *  React resets an uncontrolled form once its action resolves. Without this,
   *  a refusal hands back a blank form — which would waste the service's
   *  careful "every problem at once" validation, because the administrator has
   *  to retype eleven fields to act on it. Never contains a file or the
   *  acknowledgement checkbox. */
  values?: Record<string, string>;
}

export const IDLE: AdminFormState = { status: "idle" };

/** How each field is labelled when its problem is listed. Anything unlisted
 *  falls back to the field name, which is ugly but never wrong. */
const LABELS: Record<string, string> = {
  title: "Title",
  description: "Description",
  artworkObject: "Artwork",
  venueName: "Venue",
  venueAddress: "Venue address",
  venueCity: "Town or city",
  startsAt: "Start",
  endsAt: "End",
  timezone: "Time zone",
  entryConditions: "Entry conditions",
  regularPence: "Regular price",
  minimumPence: "Minimum selling price",
  salesOpenAt: "Sales open",
  salesCloseAt: "Sales close",
  allocation: "Accqui allocation",
};

export function fieldLabel(field: string): string {
  return LABELS[field] ?? field;
}
