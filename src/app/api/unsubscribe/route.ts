// Public unsubscribe route handler. No auth. Keyed off ?token.
//
// POST: RFC 8058 "List-Unsubscribe=One-Click". A mail client POSTs here with no
// human in the loop, so there is nothing to render: we attempt suppression and
// ALWAYS return 200, even for a missing or unknown token. Returning 404 for an
// unknown token would be an enumeration oracle; 200 reveals nothing.
//
// GET: a human clicked the link. We run the same idempotent suppression and
// then redirect to /unsubscribe?token=... so the page is the single source of
// truth for the human-facing confirmation, neutral-message, and noindex
// handling.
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
    return value ? value.trim() : "";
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
  } catch (err) {
    console.error("[api/unsubscribe] suppression failed:", err);
  }
}

// One-click unsubscribe (RFC 8058). Always 200, regardless of token validity.
export async function POST(req: Request): Promise<Response> {
  if (marketingSurface(process.env) !== "legacy") return handleMarketingUnsubscribe(req);
  await suppressByToken(readToken(req));
  return new Response(null, { status: 200 });
}

// Human-facing link. Suppress (idempotent) then redirect to the confirmation
// page, which renders success vs neutral copy and carries noindex.
export async function GET(req: Request): Promise<Response> {
  if (marketingSurface(process.env) !== "legacy") {
    // Link GETs and scanners never unsubscribe Rewards members. The page asks
    // for explicit POST; the signed capability is scoped to marketing only.
    return marketingUnsubscribeEntry(req);
  }
  const token = readToken(req);
  await suppressByToken(token);

  const target =
    siteOrigin() +
    "/unsubscribe" +
    (token ? `?token=${encodeURIComponent(token)}` : "");

  return Response.redirect(target, 303);
}
