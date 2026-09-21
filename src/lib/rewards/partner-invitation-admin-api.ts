import "server-only";
import { z } from "zod";

const exactIds = z.object({
  invitationId: z.uuid(),
  partnerId: z.uuid(),
  userId: z.uuid(),
});
const prebindAuthority = exactIds.extend({ role: z.literal("manager") });
const revokeAuthority = exactIds.extend({ role: z.enum(["owner", "manager", "readonly"]) });
const prebindInput = prebindAuthority.extend({
  email: z.email().max(320),
  displayName: z.string().trim().min(1).max(160),
});
const revokeInput = revokeAuthority.extend({ reason: z.string().trim().min(3).max(1000) });
const prebindAck = prebindAuthority.extend({ status: z.literal("prebound"), staffId: z.uuid() });
const revokeAck = revokeAuthority.extend({ status: z.literal("revoked"), staffId: z.uuid() });
type ExactAuthority = z.infer<typeof revokeAuthority>;
type AdminAck = z.infer<typeof prebindAck> | z.infer<typeof revokeAck>;

export type PartnerAdminApiResult =
  | { state: "prebound" | "revoked" }
  | { state: "forbidden" | "disabled" | "conflict" | "unavailable" };

async function postExact(input: {
  path: string;
  body: unknown;
  bodySchema: z.ZodType;
  responseSchema: z.ZodType<AdminAck>;
  expected: ExactAuthority;
  accessToken: string;
  idempotencyKey: string;
  fetcher: typeof fetch;
}): Promise<PartnerAdminApiResult> {
  const parsed = input.bodySchema.safeParse(input.body);
  if (!parsed.success || !input.accessToken || input.idempotencyKey.length < 16) return { state: "forbidden" };
  try {
    const base = process.env.REWARDS_API_BASE_URL;
    if (!base) return { state: "unavailable" };
    const url = new URL(input.path, base);
    if (url.protocol !== "https:" || url.username || url.password) return { state: "unavailable" };
    const response = await input.fetcher(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${input.accessToken}`,
        "content-type": "application/json",
        "idempotency-key": input.idempotencyKey,
      },
      body: JSON.stringify(parsed.data),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 401 || response.status === 403) return { state: "forbidden" };
    if (response.status === 409) return { state: "conflict" };
    if (response.status === 503) {
      const error: unknown = await response.json().catch(() => null);
      return z.object({ code: z.literal("partner_provisioning_unavailable") }).safeParse(error).success
        ? { state: "disabled" }
        : { state: "unavailable" };
    }
    if (!response.ok) return { state: "unavailable" };
    const result = input.responseSchema.safeParse(await response.json());
    if (!result.success) return { state: "unavailable" };
    for (const key of ["invitationId", "partnerId", "userId", "role"] as const) {
      if (result.data[key] !== input.expected[key]) return { state: "unavailable" };
    }
    return { state: result.data.status };
  } catch {
    return { state: "unavailable" };
  }
}

export function prebindRewardsPartnerInvitation(
  body: z.input<typeof prebindInput>, accessToken: string, idempotencyKey: string,
  fetcher: typeof fetch = fetch,
): Promise<PartnerAdminApiResult> {
  return postExact({
    path: "/v1/web/admin/partner-invitations/prebind",
    body, bodySchema: prebindInput, responseSchema: prebindAck,
    expected: body, accessToken, idempotencyKey, fetcher,
  });
}

export function revokeRewardsPartnerInvitation(
  body: z.input<typeof revokeInput>, accessToken: string, idempotencyKey: string,
  fetcher: typeof fetch = fetch,
): Promise<PartnerAdminApiResult> {
  return postExact({
    path: "/v1/web/admin/partner-invitations/revoke",
    body, bodySchema: revokeInput, responseSchema: revokeAck,
    expected: body, accessToken, idempotencyKey, fetcher,
  });
}
