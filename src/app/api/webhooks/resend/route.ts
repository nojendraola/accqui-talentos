// POST /api/webhooks/resend — Resend (Svix-signed) delivery events.
//
// On a hard bounce or a spam complaint, add the address to the global
// email_suppressions list (so it is never emailed again) and flag the matching
// Restart London recipient row. This protects sending-domain reputation during
// the cold campaign without any manual list hygiene.
//
// Set up in Resend: add an endpoint at <site>/api/webhooks/resend subscribed to
// email.bounced + email.complained, and put its signing secret in the
// RESEND_WEBHOOK_SECRET server env var. With no secret set, this is a safe
// no-op (we never trust an unverifiable payload).

import { supabaseAdmin } from "@/lib/supabase/admin";
import { suppressEmail } from "@/lib/email/suppression";
import { verifySvixSignature } from "@/lib/email/svix";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Pull recipient addresses out of a Resend event payload, defensively. */
function extractEmails(data: Record<string, unknown>): string[] {
  const to = data.to;
  if (Array.isArray(to)) return to.map((v) => String(v));
  if (typeof to === "string") return [to];
  return [];
}

export async function POST(req: Request): Promise<Response> {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  const body = await req.text();

  // Without a signing secret we cannot trust the payload, so we never act on it.
  if (!secret) {
    console.warn("[resend-webhook] RESEND_WEBHOOK_SECRET not set; ignoring event.");
    return new Response(null, { status: 200 });
  }

  const id = req.headers.get("svix-id") ?? "";
  const timestamp = req.headers.get("svix-timestamp") ?? "";
  const signature = req.headers.get("svix-signature") ?? "";
  if (!verifySvixSignature(secret, id, timestamp, body, signature)) {
    return new Response("invalid signature", { status: 401 });
  }

  let event: { type?: string; data?: Record<string, unknown> };
  try {
    event = JSON.parse(body) as typeof event;
  } catch {
    return new Response("invalid json", { status: 400 });
  }

  const type = event.type ?? "";
  const data = event.data ?? {};

  // Complaints always suppress. Bounces suppress unless clearly transient/soft
  // (those can recover, so re-trying them later is fine).
  let reason: "complaint" | "bounce" | null = null;
  if (type === "email.complained") {
    reason = "complaint";
  } else if (type === "email.bounced") {
    const bounceType = String(
      (data.bounce as Record<string, unknown> | undefined)?.type ?? "",
    ).toLowerCase();
    if (!bounceType.includes("transient") && !bounceType.includes("soft")) {
      reason = "bounce";
    }
  }
  if (!reason) return new Response(null, { status: 200 }); // event we don't act on

  const db = supabaseAdmin();
  for (const raw of extractEmails(data)) {
    const email = raw.trim().toLowerCase();
    if (!email) continue;
    await suppressEmail(email, reason, "resend-webhook");
    // Best-effort: reflect on the campaign row so the admin table shows it.
    await db
      .from("restart_london_recipients")
      .update({ suppressed: true, send_status: "failed" })
      .eq("email", email);
  }

  return new Response(null, { status: 200 });
}
