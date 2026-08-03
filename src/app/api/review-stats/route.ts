// GET /api/review-stats — aggregate counts that power the review flow's "live
// reaction" moments ("you and 61% of renters said the same"). COUNTS ONLY, by
// category, so nothing here can enumerate an individual submission.
//
// Honesty rule: numbers are real, read live from review_submissions. Below a
// floor of MIN_TOTAL responses we return ready:false and the client shows the
// witty line WITHOUT a number — a percentage of a tiny population would both
// mislead and leak something about that population.
//
// Route-handler signature per this Next version: see
// node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Below this many total responses, no percentages are exposed.
const MIN_TOTAL = 25;

function tally(values: Array<string | null>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const v of values) {
    const key = (v ?? "").trim();
    if (key === "") continue;
    out[key] = (out[key] ?? 0) + 1;
  }
  return out;
}

export async function GET(): Promise<Response> {
  try {
    const db = supabaseAdmin();
    // Explicit order + high cap: PostgREST silently truncates an unordered,
    // unbounded select at its server max-rows, which would skew these "live,
    // real" numbers past that scale. Matches the admin dashboard's guard.
    const { data, error } = await db
      .from("review_submissions")
      .select("frustration, deposit_returned, rent_again")
      .order("created_at", { ascending: false })
      .limit(50000);

    if (error) {
      // Never surface DB detail; the client treats this as "no stats yet".
      return Response.json({ ready: false, total: 0 }, { status: 200 });
    }

    const rows = data ?? [];
    const total = rows.length;
    const ready = total >= MIN_TOTAL;

    const body = ready
      ? {
          ready: true,
          total,
          frustration: tally(rows.map((r) => r.frustration)),
          depositReturned: tally(rows.map((r) => r.deposit_returned)),
        }
      : { ready: false, total };

    return Response.json(body, {
      status: 200,
      // Aggregate + cheap: a short shared cache smooths bursts without going stale.
      headers: { "Cache-Control": "public, max-age=60, s-maxage=60" },
    });
  } catch {
    return Response.json({ ready: false, total: 0 }, { status: 200 });
  }
}
