import "server-only";
import { rewardsApiFetch } from "@/lib/rewards/private-api-transport";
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
const businessInput = z.object({
  partnerId: z.uuid(), locationId: z.uuid(),
  legalName: z.string().trim().min(1).max(200), displayName: z.string().trim().min(1).max(200),
  category: z.string().trim().min(1).max(120), description: z.string().trim().min(20).max(1000),
  tags: z.array(z.string().trim().min(1).max(40)).min(1).max(20),
  brandTint: z.string().regex(/^#[0-9a-f]{6}$/i),
  locationName: z.string().trim().min(1).max(200), address: z.string().trim().min(1).max(500),
  postcode: z.string().trim().min(2).max(12), latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});
const businessAck = z.object({
  status: z.literal("provisioned"), partnerId: z.uuid(), locationId: z.uuid(),
});
const directAccessInput = z.object({
  partnerId: z.uuid(),
  userId: z.string().min(1).max(128).regex(/^[A-Za-z0-9:._-]+$/),
  role: z.literal("manager"),
  email: z.email().max(320),
  displayName: z.string().trim().min(1).max(160),
});
const directAccessAck = directAccessInput.pick({ partnerId: true, userId: true, role: true }).extend({
  status: z.literal("active"), staffId: z.uuid(),
});
type ExactAuthority = z.infer<typeof revokeAuthority>;
type AdminAck = z.infer<typeof prebindAck> | z.infer<typeof revokeAck>;

export type PartnerAdminApiResult =
  | { state: "prebound" | "revoked" }
  | { state: "forbidden" | "disabled" | "conflict" | "unavailable" };

export type PartnerBusinessApiResult =
  | { state: "provisioned"; partnerId: string; locationId: string }
  | { state: "forbidden" | "disabled" | "conflict" | "unavailable" };

export type PartnerAccessApiResult =
  | { state: "active" | "revoked"; staffId: string }
  | { state: "forbidden" | "disabled" | "conflict" | "unavailable" };
const directRevokeInput = z.object({
  partnerId: z.uuid(),
  userId: z.string().min(1).max(128).regex(/^[A-Za-z0-9:._-]+$/),
  reason: z.string().trim().min(3).max(1000),
});
const directRevokeAck = directRevokeInput.pick({ partnerId: true, userId: true }).extend({
  status: z.literal("revoked"), staffId: z.uuid(),
});

export async function provisionRewardsPartnerAccess(
  body: z.input<typeof directAccessInput>, accessToken: string, idempotencyKey: string,
  fetcher: typeof fetch = fetch,
): Promise<PartnerAccessApiResult> {
  const parsed = directAccessInput.safeParse(body);
  if (!parsed.success || !accessToken || idempotencyKey.length < 16) return { state: "forbidden" };
  try {
    const base = process.env.REWARDS_API_BASE_URL;
    if (!base) return { state: "unavailable" };
    const url = new URL("/v1/web/admin/partner-access/provision", base);
    if (url.protocol !== "https:" || url.username || url.password) return { state: "unavailable" };
    const response = await rewardsApiFetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json",
        "idempotency-key": idempotencyKey,
      },
      body: JSON.stringify(parsed.data), cache: "no-store", redirect: "error",
      signal: AbortSignal.timeout(10_000),
    }, fetcher);
    if (response.status === 401 || response.status === 403) return { state: "forbidden" };
    if (response.status === 409) return { state: "conflict" };
    if (response.status === 503) return { state: "disabled" };
    if (!response.ok) return { state: "unavailable" };
    const result = directAccessAck.safeParse(await response.json());
    if (!result.success || result.data.partnerId !== parsed.data.partnerId ||
        result.data.userId !== parsed.data.userId) return { state: "unavailable" };
    return { state: "active", staffId: result.data.staffId };
  } catch {
    return { state: "unavailable" };
  }
}

export async function revokeRewardsPartnerAccess(
  body: z.input<typeof directRevokeInput>, accessToken: string, idempotencyKey: string,
  fetcher: typeof fetch = fetch,
): Promise<PartnerAccessApiResult> {
  const parsed = directRevokeInput.safeParse(body);
  if (!parsed.success || !accessToken || idempotencyKey.length < 16) return { state: "forbidden" };
  try {
    const base = process.env.REWARDS_API_BASE_URL;
    if (!base) return { state: "unavailable" };
    const response = await rewardsApiFetch(new URL("/v1/web/admin/partner-access/revoke", base), {
      method: "POST",
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json",
        "idempotency-key": idempotencyKey,
      },
      body: JSON.stringify(parsed.data), cache: "no-store", redirect: "error",
      signal: AbortSignal.timeout(10_000),
    }, fetcher);
    if (response.status === 401 || response.status === 403) return { state: "forbidden" };
    if (response.status === 409) return { state: "conflict" };
    if (response.status === 503) return { state: "disabled" };
    if (!response.ok) return { state: "unavailable" };
    const result = directRevokeAck.safeParse(await response.json());
    if (!result.success || result.data.partnerId !== parsed.data.partnerId ||
        result.data.userId !== parsed.data.userId) return { state: "unavailable" };
    return { state: "revoked", staffId: result.data.staffId };
  } catch {
    return { state: "unavailable" };
  }
}

export async function provisionRewardsPartnerBusiness(
  body: z.input<typeof businessInput>, accessToken: string, idempotencyKey: string,
  fetcher: typeof fetch = fetch,
): Promise<PartnerBusinessApiResult> {
  const parsed = businessInput.safeParse(body);
  if (!parsed.success || !accessToken || idempotencyKey.length < 16) return { state: "forbidden" };
  try {
    const base = process.env.REWARDS_API_BASE_URL;
    if (!base) return { state: "unavailable" };
    const url = new URL("/v1/web/admin/partners/provision", base);
    if (url.protocol !== "https:" || url.username || url.password) return { state: "unavailable" };
    const response = await rewardsApiFetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${accessToken}`, "content-type": "application/json",
        "idempotency-key": idempotencyKey,
      },
      body: JSON.stringify(parsed.data), cache: "no-store", redirect: "error",
      signal: AbortSignal.timeout(10_000),
    }, fetcher);
    if (response.status === 401 || response.status === 403) return { state: "forbidden" };
    if (response.status === 409) return { state: "conflict" };
    if (response.status === 503) return { state: "disabled" };
    if (!response.ok) return { state: "unavailable" };
    const result = businessAck.safeParse(await response.json());
    if (!result.success || result.data.partnerId !== parsed.data.partnerId ||
        result.data.locationId !== parsed.data.locationId) return { state: "unavailable" };
    return { state: "provisioned", partnerId: result.data.partnerId, locationId: result.data.locationId };
  } catch {
    return { state: "unavailable" };
  }
}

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
    const response = await rewardsApiFetch(url, {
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
    }, input.fetcher);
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
