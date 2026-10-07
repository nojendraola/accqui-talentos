// Public unsubscribe route handler. No auth. Keyed off ?token.
//
// POST: RFC 8058 "List-Unsubscribe=One-Click". A mail client POSTs here with no
// human in the loop, so there is nothing to render: we attempt suppression and
// ALWAYS return 200, even for a missing or unknown token. Returning 404 for an
// unknown token would be an enumeration oracle; 200 reveals nothing.
//
// GET is informational only; a scanner, prefetch or link open cannot opt out.
// A human confirms with POST on the page, independently of RFC 8058 POSTs.
//
// The token is a random secret and is case-sensitive: we trim it but never
// lowercase it. Only the email address is lowercased (on store/compare).
import { siteOrigin } from "@/lib/seo";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { suppressEmail } from "@/lib/email/suppression";
import { marketingSurface } from "@/lib/messaging/marketing-contract";
import { handleMarketingUnsubscribe, marketingUnsubscribeEntry } from "@/lib/messaging/marketing-unsubscribe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function readToken(req: Request): string {
  try {
    const value = new URL(req.url).searchParams.get("token");
    return value && value.length <= 4096 ? value.trim() : "";
  } catch {
    return "";
  }
}

/**
 * Idempotently suppress the address behind a token. Never throws: a one-click
 * unsubscribe must not fail just because logging or the DB hiccuped.
 */
async function suppressByToken(token: string): Promise<void> {
  if (!token) return;
  try {
    const supabase = supabaseAdmin();
    const { data: row } = await supabase
      .from("restart_london_recipients")
      .select("id, email")
      .eq("unsubscribe_token", token)
      .maybeSingle();

    if (!row?.email) return;

    const email = row.email.toLowerCase().trim();

    await suppressEmail(email, "unsubscribe", "restart-london");

    await supabase
      .from("restart_london_recipients")
      .update({ suppressed: true })
      .eq("id", row.id);
  } catch {
    console.error("[api/unsubscribe] suppression unavailable");
  }
}

// One-click unsubscribe (RFC 8058). Always 200, regardless of token validity.
export async function POST(req: Request): Promise<Response> {
  if (marketingSurface(process.env) !== "legacy") return handleMarketingUnsubscribe(req);
  await suppressByToken(readToken(req));
  const body = await req.text().catch(() => "");
  const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
  if (new URLSearchParams(body).get("intent") !== "confirm") return new Response(null, { status: 200, headers });
  return new Response(null, { status: 303, headers: { ...headers, Location: siteOrigin() + "/unsubscribe?status=requested" } });
}

// Human-facing links and mailbox scans may only open the confirmation form.
export async function GET(req: Request): Promise<Response> {
  if (marketingSurface(process.env) !== "legacy") {
    // Link GETs and scanners never unsubscribe Rewards members. The page asks
    // for explicit POST; the signed capability is scoped to marketing only.
    return marketingUnsubscribeEntry(req);
  }
  const token = readToken(req);

  const target =
    siteOrigin() +
    "/unsubscribe" +
    (token ? `?token=${encodeURIComponent(token)}` : "");

  return new Response(null, { status: 303, headers: { Location: target, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
