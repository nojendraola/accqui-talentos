import "server-only";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabase/server";

const locations = z.object({ items: z.array(z.object({
  id: z.uuid(), name: z.string(), address: z.string(), postcode: z.string(),
  status: z.enum(["active", "inactive"]),
})).max(25) });
export type PartnerLocationResult = { state: "ready"; items: z.infer<typeof locations>["items"] } |
  { state: "unauthenticated" | "forbidden" | "disabled" | "unavailable" };

export async function getPartnerLocations(partnerId: string, offset = 0): Promise<PartnerLocationResult> {
  if (!z.uuid().safeParse(partnerId).success || !Number.isSafeInteger(offset) || offset < 0 || offset > 10000) return { state: "forbidden" };
  try {
    const db = await supabaseServer();
    const { data: { user }, error } = await db.auth.getUser();
    if (error || !user || user.is_anonymous) return { state: "unauthenticated" };
    const { data: { session }, error: sessionError } = await db.auth.getSession();
    if (sessionError || !session?.access_token || session.user.id !== user.id) return { state: "unauthenticated" };
    const base = process.env.REWARDS_API_BASE_URL;
    if (!base) return { state: "unavailable" };
    const url = new URL(`/v1/web/partners/${partnerId}/locations`, base);
    if (url.protocol !== "https:" || url.username || url.password) return { state: "unavailable" };
    url.searchParams.set("limit", "25"); url.searchParams.set("offset", String(offset));
    // The API, not this page or the requested partnerId, grants tenant access.
    const response = await fetch(url, { headers: { authorization: `Bearer ${session.access_token}` },
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10000) });
    if (response.status === 401) return { state: "unauthenticated" };
    if (response.status === 403) return { state: "forbidden" };
    if (response.status === 503) {
      const body = await response.json();
      return { state: body?.code === "partner_reads_unavailable" ? "disabled" : "unavailable" };
    }
    if (!response.ok) return { state: "unavailable" };
    const parsed = locations.safeParse(await response.json());
    return parsed.success ? { state: "ready", items: parsed.data.items } : { state: "unavailable" };
  } catch { return { state: "unavailable" }; }
}
