"use server";

// Event staff actions. The service checks the per-event role for every call;
// nothing here decides authority. There is NO action that excludes an order
// from a pack, and NO action that replaces or retires an ACTIVE device.

import { revalidatePath } from "next/cache";
import { staffCall, ScanningServiceError } from "@/lib/events/scanning/server";

export interface ActionState {
  ok: boolean | null;
  message: string;
  blockers?: { code: string; message: string }[];
  /** Shown ONCE, to pair a phone. Never stored by this page. */
  pairing?: { code: string; label: string; deviceId: string };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function run(eventId: string, fn: () => Promise<string>): Promise<ActionState> {
  if (!UUID.test(eventId)) return { ok: false, message: "Unknown event." };
  try {
    const message = await fn();
    revalidatePath(`/staff/events/${eventId}`);
    return { ok: true, message };
  } catch (error) {
    if (error instanceof ScanningServiceError) {
      const blockers = (error.details as { blockers?: ActionState["blockers"] } | undefined)?.blockers;
      return { ok: false, message: error.message, blockers };
    }
    return { ok: false, message: "The Events service could not be reached." };
  }
}

const field = (form: FormData, name: string) => String(form.get(name) ?? "");

export async function staffAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const eventId = field(form, "eventId");
  const intent = field(form, "intent");
  switch (intent) {
    case "close-sales":
      return run(eventId, async () => {
        const r = await staffCall<{ salesClosedAt: string }>(`events/${eventId}/close-sales`, { method: "POST" });
        return `Sales closed at ${new Date(r.salesClosedAt).toLocaleTimeString("en-GB")}.`;
      });
    case "reconcile":
      return run(eventId, async () => {
        const r = await staffCall<{ ordersChecked: number; settled: number }>(`events/${eventId}/reconcile-checkouts`, { method: "POST" });
        return `Asked the payment provider about ${r.ordersChecked} open payment(s); ${r.settled} settled. Nothing was released.`;
      });
    case "prepare-pack":
      return run(eventId, async () => {
        const r = await staffCall<{ packVersion: number; ticketCount: number }>(`events/${eventId}/packs`, { method: "POST" });
        return `Pack version ${r.packVersion} recorded on the server with ${r.ticketCount} ticket(s). The phone has not acknowledged it yet.`;
      });
    case "pair": {
      if (!UUID.test(eventId)) return { ok: false, message: "Unknown event." };
      try {
        const label = field(form, "label").trim() || "Door phone";
        const r = await staffCall<{ deviceId: string; deviceSecret: string }>(`events/${eventId}/devices`, { method: "POST", body: { label } });
        revalidatePath(`/staff/events/${eventId}`);
        return { ok: true, message: `"${label}" registered. Scan this pairing code with the scanner on that phone. It is shown once.`,
          pairing: { code: `ACQS1.${eventId}.${r.deviceId}.${r.deviceSecret}`, label, deviceId: r.deviceId } };
      } catch (error) {
        return { ok: false, message: error instanceof ScanningServiceError ? error.message : "The Events service could not be reached." };
      }
    }
    case "activate":
      return run(eventId, async () => {
        const deviceId = field(form, "deviceId");
        if (!UUID.test(deviceId)) throw new ScanningServiceError(422, "invalid_request", "Unknown device.");
        const r = await staffCall<{ label: string; authorityEpoch: number }>(`events/${eventId}/devices/${deviceId}/activate`, { method: "POST" });
        return `"${r.label}" is now the active scanning device (authority ${r.authorityEpoch}).`;
      });
    case "retire":
      return run(eventId, async () => {
        const deviceId = field(form, "deviceId");
        if (!UUID.test(deviceId)) throw new ScanningServiceError(422, "invalid_request", "Unknown device.");
        await staffCall(`events/${eventId}/devices/${deviceId}/retire`, { method: "POST" });
        return "The registered device was retired.";
      });
    case "resolve-conflict":
      return run(eventId, async () => {
        const recordId = field(form, "recordId");
        if (!UUID.test(recordId)) throw new ScanningServiceError(422, "invalid_request", "Unknown conflict.");
        await staffCall(`events/${eventId}/conflicts/${recordId}/resolve`, { method: "POST", body: { note: field(form, "note") } });
        return "Conflict resolved and recorded.";
      });
    default:
      return { ok: false, message: "Unknown action." };
  }
}
