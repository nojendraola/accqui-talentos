import "server-only";
import { rewardsApiFetch } from "@/lib/rewards/private-api-transport";
import { z } from "zod";
import { RewardsApiCredentialError, rewardsApiBearerCredential } from "./api-credential";

const locations = z.object({ items: z.array(z.object({
  id: z.uuid(), name: z.string(), address: z.string(), postcode: z.string(),
  status: z.enum(["active", "inactive"]),
})).max(25) });
export type PartnerLocationResult = { state: "ready"; items: z.infer<typeof locations>["items"] } |
  { state: "unauthenticated" | "forbidden" | "disabled" | "unavailable" };

export async function getPartnerLocations(partnerId: string, offset = 0): Promise<PartnerLocationResult> {
  if (!z.uuid().safeParse(partnerId).success || !Number.isSafeInteger(offset) || offset < 0 || offset > 10000) return { state: "forbidden" };
  try {
    const token = await rewardsApiBearerCredential();
    const base = process.env.REWARDS_API_BASE_URL;
    if (!base) return { state: "unavailable" };
    const url = new URL(`/v1/web/partners/${partnerId}/locations`, base);
    if (url.protocol !== "https:" || url.username || url.password) return { state: "unavailable" };
    url.searchParams.set("limit", "25"); url.searchParams.set("offset", String(offset));
    // The API, not this page or the requested partnerId, grants tenant access.
    const response = await rewardsApiFetch(url, { headers: { authorization: `Bearer ${token}` },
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
  } catch (error) {
    return error instanceof RewardsApiCredentialError && error.reason === "unauthenticated"
      ? { state: "unauthenticated" }
      : { state: "unavailable" };
  }
}
