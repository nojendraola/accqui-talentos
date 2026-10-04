import "server-only";
import { rewardsApiFetch } from "@/lib/rewards/private-api-transport";
import { z } from "zod";

const role = z.literal("manager");
const activation = z.object({
  invitationId: z.uuid(),
  partnerId: z.uuid(),
  role,
  status: z.literal("active"),
});

export type PartnerInvitationAuthority = {
  invitationId: string;
  partnerId: string;
  role: z.infer<typeof role>;
};

export type PartnerInvitationApiResult =
  | { state: "active" }
  | { state: "forbidden" | "disabled" | "conflict" | "unavailable" };

export async function activateRewardsPartnerInvitation(
  authority: PartnerInvitationAuthority,
  accessToken: string,
  fetcher: typeof fetch = fetch,
): Promise<PartnerInvitationApiResult> {
  const parsed = z.object({ invitationId: z.uuid(), partnerId: z.uuid(), role }).safeParse(authority);
  if (!parsed.success || !accessToken) return { state: "forbidden" };
  try {
    const base = process.env.REWARDS_API_BASE_URL;
    if (!base) return { state: "unavailable" };
    const url = new URL("/v1/web/partner-invitations/activate", base);
    if (url.protocol !== "https:" || url.username || url.password) return { state: "unavailable" };
    const response = await rewardsApiFetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(parsed.data),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    }, fetcher);
    if (response.status === 401 || response.status === 403) return { state: "forbidden" };
    if (response.status === 409) return { state: "conflict" };
    if (response.status === 503) {
      const body: unknown = await response.json().catch(() => null);
      return z.object({ code: z.literal("partner_invitations_unavailable") }).safeParse(body).success
        ? { state: "disabled" }
        : { state: "unavailable" };
    }
    if (!response.ok) return { state: "unavailable" };
    const body = activation.safeParse(await response.json());
    if (!body.success || body.data.invitationId !== parsed.data.invitationId ||
        body.data.partnerId !== parsed.data.partnerId || body.data.role !== parsed.data.role) {
      return { state: "unavailable" };
    }
    return { state: "active" };
  } catch {
    return { state: "unavailable" };
  }
}
