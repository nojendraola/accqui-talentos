import "server-only";
import { rewardsApiFetch } from "@/lib/rewards/private-api-transport";

import { z } from "zod";
import { RewardsApiCredentialError, rewardsApiBearerCredential } from "@/lib/rewards/api-credential";

const deskRole = z.enum(["super_admin", "admin", "desk"]);
const voucherStatus = z.enum(["issued", "redeemed", "void"]);
const emailStatus = z.enum(["not_sent", "sent", "failed", "skipped"]);

const voucher = z.object({
  id: z.uuid(),
  code: z.string().min(1).max(64),
  offerKey: z.string().min(1).max(240),
  partnerId: z.string().min(1).max(160),
  partnerName: z.string().max(240),
  offerTitle: z.string().max(300),
  terms: z.string().max(8_000),
  validUntil: z.string(),
  status: voucherStatus,
  emailStatus,
  issuedAt: z.string(),
});

const recipient = z.object({
  id: z.uuid(),
  fullName: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  address: z.string().nullable(),
  spunWheel: z.boolean(),
  gaveFeedback: z.boolean(),
  emailConsent: z.boolean(),
  marketingConsent: z.boolean(),
  notes: z.string().nullable(),
  createdAt: z.string(),
  vouchers: z.array(voucher).max(500),
});

const issuedVoucher = z.object({
  id: z.uuid(),
  code: z.string().min(1).max(64),
  offerKey: z.string().min(1).max(240),
  partnerId: z.string().min(1).max(160).optional(),
  partnerName: z.string().max(240).optional(),
  offerTitle: z.string().max(300).optional(),
  terms: z.string().max(8_000).optional(),
});

const stats = z.object({
  people: z.number().int().nonnegative(),
  spun: z.number().int().nonnegative(),
  feedback: z.number().int().nonnegative(),
  vouchers: z.number().int().nonnegative(),
  emailed: z.number().int().nonnegative(),
  topPartner: z.object({
    id: z.string().min(1).max(160),
    name: z.string().max(240),
    count: z.number().int().nonnegative(),
  }).optional(),
});

const staff = z.object({
  userId: z.string().min(1).max(128),
  email: z.email(),
  grantedAt: z.string(),
});

const okResponse = z.object({ ok: z.literal(true) });
const errorResponse = z.object({
  code: z.string().regex(/^[a-z][a-z0-9_]{2,63}$/).optional(),
  details: z.object({ offerKey: z.string().min(1).max(240).optional() }).optional(),
});

export type OffersDeskAccess = { readonly userId: string; readonly role: z.infer<typeof deskRole> };
export type OffersDeskRecipient = z.infer<typeof recipient>;
export type OffersDeskVoucher = z.infer<typeof voucher>;
export type OffersDeskIssuedVoucher = z.infer<typeof issuedVoucher>;
export type OffersDeskStats = z.infer<typeof stats>;
export type OffersDeskStaff = z.infer<typeof staff>;

export type OffersDeskVoucherInput = {
  readonly code: string;
  readonly offerKey: string;
  readonly partnerId: string;
  readonly partnerName: string;
  readonly offerTitle: string;
  readonly terms: string;
  readonly validUntil: string;
  readonly offerLimit: number | null;
};

export type OffersDeskRecipientInput = {
  readonly fullName?: string;
  readonly email?: string;
  readonly phone?: string;
  readonly address?: string;
  readonly notes?: string;
  readonly spunWheel: boolean;
  readonly gaveFeedback: boolean;
  readonly emailConsent: boolean;
  readonly marketingConsent: boolean;
};

export class OffersDeskApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
    readonly offerKey?: string,
  ) {
    super(message);
    this.name = "OffersDeskApiError";
  }
}

type ApiClientDependencies = {
  readonly origin: string;
  readonly credential: () => Promise<string>;
  readonly fetcher?: typeof fetch;
};

function checkedOrigin(raw: string): string {
  const url = new URL(raw);
  if ((process.env.NODE_ENV === "production" && url.protocol !== "https:")
    || !["https:", "http:"].includes(url.protocol)
    || url.username || url.password || url.search || url.hash) {
    throw new OffersDeskApiError("Offers Desk service configuration is invalid.", 503);
  }
  return url.origin;
}

function runtimeOrigin(): string {
  const raw = process.env.REWARDS_API_BASE_URL?.trim();
  if (!raw) throw new OffersDeskApiError("Offers Desk service is not configured.", 503);
  return checkedOrigin(raw);
}

async function responseError(response: Response): Promise<OffersDeskApiError> {
  try {
    const parsed = errorResponse.safeParse(await response.json());
    if (parsed.success) {
      return new OffersDeskApiError(
        response.status === 401 ? "Please sign in again." : "The Offers Desk request was refused.",
        response.status,
        parsed.data.code,
        parsed.data.details?.offerKey,
      );
    }
  } catch {
    // The API's prose and malformed bodies never cross this trust boundary.
  }
  return new OffersDeskApiError(
    response.status === 401 ? "Please sign in again." : "The Offers Desk service is unavailable.",
    response.status,
  );
}

export function createOffersDeskApiClient(dependencies: ApiClientDependencies) {
  const origin = checkedOrigin(dependencies.origin);
  const fetcher = dependencies.fetcher ?? fetch;

  async function request<T>(path: string, schema: z.ZodType<T>, init: RequestInit = {}): Promise<T> {
    if (!path.startsWith("/v1/web/offers-desk") || path.includes("..")) {
      throw new OffersDeskApiError("Offers Desk path is invalid.");
    }
    let response: Response;
    try {
      response = await rewardsApiFetch(`${origin}${path}`, {
        ...init,
        headers: {
          authorization: `Bearer ${await dependencies.credential()}`,
          accept: "application/json",
          ...(init.body ? { "content-type": "application/json" } : {}),
          ...init.headers,
        },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      }, fetcher);
    } catch (error) {
      if (error instanceof OffersDeskApiError) throw error;
      if (error instanceof RewardsApiCredentialError && error.reason === "unauthenticated") {
        throw new OffersDeskApiError("Please sign in again.", 401);
      }
      throw new OffersDeskApiError("The Offers Desk service is unavailable.", 503);
    }
    if (!response.ok) throw await responseError(response);
    try {
      return schema.parse(await response.json());
    } catch {
      throw new OffersDeskApiError("The Offers Desk service returned an invalid response.", 502);
    }
  }

  const json = (method: "POST" | "PATCH" | "DELETE", body?: unknown, idempotencyKey?: string): RequestInit => ({
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    ...(idempotencyKey ? { headers: { "idempotency-key": idempotencyKey } } : {}),
  });

  return {
    access: () => request("/v1/web/offers-desk/access", z.object({ userId: z.string().min(1).max(128), role: deskRole })),
    recipients: (limit: number) => request(
      `/v1/web/offers-desk/recipients?limit=${Math.min(500, Math.max(1, Math.trunc(limit)))}`,
      z.object({ items: z.array(recipient).max(500) }),
    ),
    recipient: (id: string) => request(
      `/v1/web/offers-desk/recipients/${encodeURIComponent(id)}`,
      z.object({ item: recipient.nullable() }),
    ),
    overview: () => request("/v1/web/offers-desk/overview", z.object({
      counts: z.record(z.string(), z.number().int().nonnegative()), stats,
    })),
    duplicateRecipients: (contact: { email?: string; phone?: string }, submissionKey: string) => request(
      "/v1/web/offers-desk/recipients/duplicate-check",
      z.object({ recipientIds: z.array(z.uuid()).max(100) }),
      json("POST", { contact: { email: contact.email, phone: contact.phone }, submissionKey }),
    ),
    createRecipient: (input: OffersDeskRecipientInput, vouchers: readonly OffersDeskVoucherInput[], submissionKey: string) => request(
      "/v1/web/offers-desk/recipients",
      z.object({ recipientId: z.uuid(), replayed: z.boolean(), vouchers: z.array(issuedVoucher).max(20) }),
      json("POST", { recipient: input, vouchers, submissionKey }, submissionKey),
    ),
    addVouchers: (recipientId: string, vouchers: readonly OffersDeskVoucherInput[]) => request(
      `/v1/web/offers-desk/recipients/${encodeURIComponent(recipientId)}/vouchers`,
      z.object({ vouchers: z.array(issuedVoucher).max(20) }),
      json("POST", { vouchers }),
    ),
    updateRecipient: (recipientId: string, contact: Omit<OffersDeskRecipientInput, "notes" | "spunWheel" | "gaveFeedback">) => request(
      `/v1/web/offers-desk/recipients/${encodeURIComponent(recipientId)}`,
      z.object({ item: recipient }),
      json("PATCH", { contact }),
    ),
    markRecipientFlags: (recipientId: string, flags: { spunWheel: boolean; gaveFeedback: boolean }) => request(
      `/v1/web/offers-desk/recipients/${encodeURIComponent(recipientId)}/flags`,
      okResponse,
      json("PATCH", flags),
    ),
    setEmailStatus: (voucherIds: readonly string[], status: "sent" | "failed" | "skipped") => request(
      "/v1/web/offers-desk/vouchers/email-status",
      okResponse,
      json("PATCH", { voucherIds, status }),
    ),
    voidVoucher: (voucherId: string) => request(
      `/v1/web/offers-desk/vouchers/${encodeURIComponent(voucherId)}/void`,
      okResponse,
      json("POST"),
    ),
    staff: () => request("/v1/web/offers-desk/staff", z.object({ items: z.array(staff).max(500) })),
    grantStaff: (email: string) => request(
      "/v1/web/offers-desk/staff/grants",
      okResponse,
      json("POST", { email }),
    ),
    revokeStaff: (userId: string) => request(
      `/v1/web/offers-desk/staff/grants/${encodeURIComponent(userId)}`,
      okResponse,
      json("DELETE"),
    ),
    memberVouchers: (email: string) => request(
      "/v1/web/offers-desk/member-vouchers",
      z.object({ items: z.array(voucher).max(500) }),
      json("POST", { email }),
    ),
  };
}

export function offersDeskApi() {
  return createOffersDeskApiClient({ origin: runtimeOrigin(), credential: rewardsApiBearerCredential });
}
