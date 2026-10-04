// Mocked server boundaries only. No live identity, ADC, GCS, evidence or ledger.
// Runtime authentication is unchanged: only the external SDK/session boundaries
// are doubles here, and all readers use the real private transport helper.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  credential: vi.fn(), fetch: vi.fn(), iamClient: vi.fn(), iamHeaders: vi.fn(),
  headers: vi.fn(), cookies: vi.fn(), deleteCookie: vi.fn(),
}));
vi.mock("google-auth-library", () => ({ GoogleAuth: class { getIdTokenClient = mocks.iamClient; } }));
vi.mock("@/lib/rewards/api-credential", () => ({
  rewardsApiBearerCredential: mocks.credential,
  RewardsApiCredentialError: class extends Error { constructor(readonly reason: string) { super(reason); } },
}));
vi.mock("next/headers", () => ({ headers: mocks.headers, cookies: mocks.cookies }));
vi.mock("@/lib/auth/identity-platform-config", () => ({
  identityPlatformSessionConfig: () => ({ sessionCookieName: "__Host-fixture", csrfCookieName: "__Host-fixture-csrf" }),
}));
vi.mock("@/lib/auth/identity-platform-session", () => ({
  verifyIdentityPlatformSession: vi.fn(async () => ({ uid: "fixture-admin", verifiedEmail: "fixture@example.test" })),
}));

import { activateClubOffer, getRenterClubStatus, saveClubSpend } from "@/lib/rewards/renter-club-transport";
import { claimReferralAttribution, getReferralAttributionSummary } from "@/lib/rewards/referral-attribution";
import { confirmClubBenefit, getClubPartnerSummary } from "@/lib/rewards/renter-club-partner";
import { getMemberFavourites, setMemberFavourite } from "@/lib/rewards/gateway";
import { getOwnPartnerAccess } from "@/lib/rewards/partner-access";
import { getPartnerWorkspace } from "@/lib/rewards/partner-workspace";
import { getPartnerLocations } from "@/lib/rewards/partner-locations";
import { getRentEvidenceHistory, submitRentEvidence } from "@/lib/rewards/rent-evidence";
import { deleteRewardsAccount } from "@/lib/rewards/account-deletion";
import { getPublicCatalogue } from "@/lib/rewards/public-catalogue";
import { createOffersDeskApiClient } from "@/lib/offers-desk/api-client";
import { listWorkspaceRecords } from "@/lib/rewards/admin-workspace";
import { listAdminBusinesses } from "@/lib/rewards/web-admin-ops";
import { activateRewardsPartnerInvitation } from "@/lib/rewards/partner-invitation-api";
import { prebindRewardsPartnerInvitation, provisionRewardsPartnerBusiness, provisionRewardsPartnerAccess, revokeRewardsPartnerAccess, revokeRewardsPartnerInvitation } from "@/lib/rewards/partner-invitation-admin-api";

const audience = "https://fixture-api-123456789.europe-west2.run.app";
const tag = "https://review---fixture-api-123456789.europe-west2.run.app";
const member = "TEST_ONLY_MEMBER_SESSION";
const partnerId = "62b4f614-b8ed-46f9-b46f-8ded74139b47";
const offerId = "a92d4301-2aa9-4bf8-bd82-40fa7a93fd78";
const id = "31ed6f3f-e4df-4500-9072-f22b89a4fa47";
const key = "9f3a7489-74ca-4ca0-96ed-c6f81f09ad24";
const quoteToken = "a".repeat(43);
const code = `ref_${"A".repeat(43)}`;
const status = { rentVerified: true, membershipReference: `AQ-${id}` };
const redemption = {
  id, offerId, partnerId, partnerName: "Fixture", offerTitle: "Fixture", terms: "Published fixture terms",
  reference: "Fixture reference", activatedAt: "2026-10-01T00:00:00.000Z", liveUntil: "2026-10-01T00:10:00.000Z",
  status: "activated", pointsCost: 0,
};
const summary = {
  periodStart: "2026-09-01T00:00:00.000Z", periodEnd: "2026-10-01T00:00:00.000Z",
  activationCount: 0, honouredCount: 0, uniqueMembers: 0, repeatMembers: 0, declaredSpendCount: 0,
  spendBands: { under_10: 0, "10_24": 0, "25_49": 0, "50_99": 0, "100_plus": 0 },
};
const workspace = {
  id: partnerId, name: "Fixture", legalName: "Fixture", category: "Fixture", status: "active", description: "",
  tags: [], brandTint: "#183666", published: true, version: 1, locationCount: 0, visibleLocationCount: 0,
  activeOfferCount: 0, ready: false, readinessIssues: [], locations: [], offers: [], journeys: [],
};
const evidence = { id, tenancyMonth: "2026-10", status: "technical_failure", decisionCode: "fixture", pointsAwarded: 0, createdAt: "2026-10-01T00:00:00Z" };
let iam: string;
function iamToken(aud = audience) {
  return `eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify({ aud, iss: "https://accounts.google.com", exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url")}.TEST_ONLY_SIGNATURE`;
}

function response(input: string | URL, init: RequestInit = {}) {
  const path = new URL(input.toString()).pathname;
  if (path === "/v1/club/status") return Response.json(status);
  if (path === "/v1/club/redemptions" && init.method === "POST") return Response.json(redemption, { status: 201 });
  if (path === `/v1/club/redemptions/${id}/spend`) return new Response(null, { status: 204 });
  if (path === `/v1/club/redemptions/${id}`) return Response.json({ ...redemption, spendBand: "10_24" });
  if (path === "/v1/referrals/me") return Response.json({ code, invitedCount: 0, verifiedCount: 0, honouredCount: 0 });
  if (path === "/v1/referrals/claim") return Response.json({ status: "attributed" });
  if (path === `/v1/web/partners/${partnerId}/club/summary`) return Response.json(summary);
  if (path === `/v1/web/partners/${partnerId}/club/redemptions/${id}/confirm`) return Response.json({ ...redemption, status: "honoured" });
  if (path === "/v1/catalogue/member-state") return Response.json({ favourites: [] });
  if (path === `/v1/catalogue/favourites/${partnerId}`) return Response.json({ partnerId, favourite: true });
  if (path === "/v1/web/partner-access") return Response.json({ assignments: [], hasMore: false });
  if (path === "/v1/web/admin/partner-access-summary") return Response.json({ counts: [] });
  if (path === "/v1/web/partner-invitations/activate") return Response.json({ invitationId: id, partnerId, role: "manager", status: "active" });
  if (path === "/v1/web/admin/partner-invitations/prebind" || path === "/v1/web/admin/partner-invitations/revoke") {
    return Response.json({ invitationId: id, partnerId, userId: offerId, role: "manager", staffId: key, status: path.endsWith("prebind") ? "prebound" : "revoked" });
  }
  if (path === "/v1/web/admin/partner-access/provision" || path === "/v1/web/admin/partner-access/revoke") {
    return Response.json({ partnerId, userId: "fixture-business", role: "manager", staffId: key, status: path.endsWith("provision") ? "active" : "revoked" });
  }
  if (path === "/v1/web/admin/partners/provision") return Response.json({ status: "provisioned", partnerId, locationId: id });
  if (path === `/v1/web/partners/${partnerId}/workspace`) return Response.json(workspace);
  if (path === "/v1/rent/evidence-submissions" && init.method === "POST") return Response.json(evidence, { status: 201 });
  if (path === "/v1/member/account" && init.method === "DELETE") return new Response(null, { status: 204 });
  if ([`/v1/web/partners/${partnerId}/locations`, "/v1/rent/evidence-submissions", "/v1/public/catalogue/partners", "/v1/public/catalogue/offers", "/v1/web/offers-desk/member-vouchers", "/v1/web/admin/ops/workspace/members", "/v1/web/admin/ops/local-catalogue/partners"].includes(path)) return Response.json({ items: [] });
  throw new Error("Unexpected mocked API path");
}

beforeEach(() => {
  vi.resetAllMocks();
  for (const flag of ["REWARDS_RENTER_CLUB_ENABLED", "REWARDS_REFERRAL_ATTRIBUTION_ENABLED", "REWARDS_RENT_EVIDENCE_ENABLED", "REWARDS_ACCOUNT_DELETION_ENABLED", "REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED"]) vi.stubEnv(flag, "true");
  vi.stubEnv("REWARDS_API_BASE_URL", audience);
  vi.stubEnv("REWARDS_PRIVATE_API_AUDIENCE", audience);
  vi.stubEnv("REWARDS_PRIVATE_API_ALLOWED_ORIGINS", audience);
  vi.stubEnv("REWARDS_PRIVATE_API_TRANSPORT_ENABLED", "false");
  vi.stubGlobal("fetch", mocks.fetch);
  mocks.fetch.mockImplementation(response);
  mocks.credential.mockResolvedValue(member);
  iam = iamToken();
  mocks.iamClient.mockResolvedValue({ getRequestHeaders: mocks.iamHeaders });
  mocks.iamHeaders.mockResolvedValue(new Headers({ authorization: `Bearer ${iam}` }));
  mocks.headers.mockResolvedValue(new Headers({ origin: "https://fixture-web.example.test", host: "fixture-web.example.test", "sec-fetch-site": "same-origin" }));
  mocks.cookies.mockResolvedValue({ delete: mocks.deleteCookie, get: () => ({ value: "TEST_ONLY_ADMIN_COOKIE" }) });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const readers: [string, () => Promise<unknown>, unknown, boolean?][] = [
  ["renter club", getRenterClubStatus, status],
  ["referral attribution", getReferralAttributionSummary, { code, invitedCount: 0, verifiedCount: 0, honouredCount: 0 }],
  ["renter club partner", () => getClubPartnerSummary(partnerId), summary],
  ["gateway", getMemberFavourites, []],
  ["partner access", getOwnPartnerAccess, { state: "ready", assignments: [], hasMore: false }],
  ["partner workspace", () => getPartnerWorkspace(partnerId), workspace],
  ["partner locations", () => getPartnerLocations(partnerId), { state: "ready", items: [] }],
  ["rent evidence", getRentEvidenceHistory, []],
  ["account deletion", deleteRewardsAccount, { status: "deleted" }],
  ["public catalogue", () => getPublicCatalogue(mocks.fetch), { partners: [], offers: [] }, true],
  ["offers desk member vouchers", () => createOffersDeskApiClient({ origin: process.env.REWARDS_API_BASE_URL!, credential: mocks.credential, fetcher: mocks.fetch }).memberVouchers("fixture@example.test"), { items: [] }],
  ["admin workspace", () => listWorkspaceRecords("members", {}, mocks.fetch), { state: "ready", data: { items: [] } }],
  ["web admin operations", () => listAdminBusinesses(member, mocks.fetch), { state: "ok", data: [] }],
  ["partner invitation", () => activateRewardsPartnerInvitation({ invitationId: id, partnerId, role: "manager" }, member, mocks.fetch), { state: "active" }],
  ["partner invitation admin", () => prebindRewardsPartnerInvitation({ invitationId: id, partnerId, userId: offerId, role: "manager", email: "fixture@example.test", displayName: "Fixture" }, member, key, mocks.fetch), { state: "prebound" }],
];

function assertHeaders(enabled: boolean, anonymous = false) {
  expect(mocks.fetch).toHaveBeenCalled();
  for (const [input, init] of mocks.fetch.mock.calls) {
    expect(new URL(input.toString()).origin).toBe(process.env.REWARDS_API_BASE_URL);
    const headers = new Headers(init.headers);
    expect(headers.get("authorization")).toBe(anonymous ? null : `Bearer ${member}`);
    expect(headers.get("x-serverless-authorization")).toBe(enabled ? `Bearer ${iam}` : null);
    expect(init).toMatchObject({ redirect: "error", cache: "no-store" });
  }
  if (enabled) {
    expect(mocks.iamClient).toHaveBeenCalledTimes(mocks.fetch.mock.calls.length);
    for (const args of mocks.iamClient.mock.calls) expect(args).toEqual([audience]);
  } else expect(mocks.iamClient).not.toHaveBeenCalled();
}

describe.each([false, true])("wired Rewards readers (private mode %s)", (enabled) => {
  beforeEach(() => vi.stubEnv("REWARDS_PRIVATE_API_TRANSPORT_ENABLED", enabled ? "true" : "false"));
  it.each(readers)("%s preserves caller behavior and separates member/IAM auth", async (_name, read, expected, anonymous) => {
    await expect(read()).resolves.toEqual(expected);
    assertHeaders(enabled, anonymous);
    if (anonymous) expect(mocks.credential).not.toHaveBeenCalled();
  });

  it("activation preserves the frozen quote/body/key and existing rent precheck", async () => {
    await expect(activateClubOffer({ offerId, quoteToken, idempotencyKey: key, staffReady: "yes" })).resolves.toEqual(redemption);
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    expect(mocks.fetch.mock.calls[0][0]).toBe(`${audience}/v1/club/status`);
    const [, init] = mocks.fetch.mock.calls[1];
    expect(init).toMatchObject({ method: "POST", body: JSON.stringify({ offerId, quoteToken }) });
    expect(new Headers(init.headers).get("idempotency-key")).toBe(key);
    assertHeaders(enabled);
  });

  it("spend report remains declared-only with authoritative readback", async () => {
    await expect(saveClubSpend(id, "10_24")).resolves.toEqual({ ...redemption, spendBand: "10_24" });
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    expect(mocks.fetch.mock.calls[0][1]).toMatchObject({ method: "POST", body: JSON.stringify({ spendBand: "10_24" }) });
    assertHeaders(enabled);
  });

  it("partner honour and referral claim preserve downstream idempotency keys", async () => {
    await expect(confirmClubBenefit(partnerId, id, key)).resolves.toEqual({ ...redemption, status: "honoured" });
    await expect(claimReferralAttribution({ code, idempotencyKey: key })).resolves.toEqual({ status: "attributed" });
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    expect(mocks.fetch.mock.calls.map(([, init]) => init.body)).toEqual(["{}", JSON.stringify({ code })]);
    for (const [, init] of mocks.fetch.mock.calls) expect(new Headers(init.headers).get("idempotency-key")).toBe(key);
    assertHeaders(enabled);
  });

  it("binary evidence goes only to API, unmodified; no signed GCS URL is fetched", async () => {
    const file = new File(["%PDF-test-only"], "fixture.pdf", { type: "application/pdf" });
    await expect(submitRentEvidence({ tenancyMonth: "2026-10", paymentDate: "2026-10-01", amountPounds: 200, payerType: "self", recipientType: "landlord", recipientName: "Fixture" }, file, key)).resolves.toEqual(evidence);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = mocks.fetch.mock.calls[0];
    expect(url).toBe(`${audience}/v1/rent/evidence-submissions`);
    expect(init.body).toEqual(new Uint8Array(await file.arrayBuffer()));
    expect(new Headers(init.headers).get("idempotency-key")).toBe(key);
    expect(new Headers(init.headers).get("content-type")).toBe("application/pdf");
    assertHeaders(enabled);
  });

  it("gateway PUT retains the exact state acknowledgement", async () => {
    await expect(setMemberFavourite({ partnerId, favourite: true })).resolves.toEqual({ partnerId, favourite: true });
    expect(mocks.fetch.mock.calls[0][1]).toMatchObject({ method: "PUT", body: JSON.stringify({ favourite: true }) });
    assertHeaders(enabled);
  });

  it("all admin invitation/access/business mutations preserve authority, keys and bodies", async () => {
    const invitation = { invitationId: id, partnerId, userId: offerId, role: "manager" as const, reason: "Fixture revocation" };
    const access = { partnerId, userId: "fixture-business", role: "manager" as const, email: "fixture@example.test", displayName: "Fixture" };
    const revoke = { partnerId, userId: "fixture-business", reason: "Fixture revocation" };
    const business = {
      partnerId, locationId: id, legalName: "Fixture", displayName: "Fixture", category: "Fixture",
      description: "Test-only fictional business description", tags: ["Fixture"], brandTint: "#123456",
      locationName: "Fixture", address: "Test address", postcode: "AA1 1AA", latitude: 51, longitude: 0,
    };
    await expect(revokeRewardsPartnerInvitation(invitation, member, key, mocks.fetch)).resolves.toEqual({ state: "revoked" });
    await expect(provisionRewardsPartnerAccess(access, member, key, mocks.fetch)).resolves.toEqual({ state: "active", staffId: key });
    await expect(revokeRewardsPartnerAccess(revoke, member, key, mocks.fetch)).resolves.toEqual({ state: "revoked", staffId: key });
    await expect(provisionRewardsPartnerBusiness(business, member, key, mocks.fetch)).resolves.toEqual({ state: "provisioned", partnerId, locationId: id });
    expect(mocks.fetch).toHaveBeenCalledTimes(4);
    expect(mocks.fetch.mock.calls.map(([, init]) => init.body)).toEqual([invitation, access, revoke, business].map((body) => JSON.stringify(body)));
    for (const [, init] of mocks.fetch.mock.calls) {
      expect(init.method).toBe("POST");
      expect(new Headers(init.headers).get("idempotency-key")).toBe(key);
    }
    assertHeaders(enabled);
  });

  it("admin feature/authorization refusals are not bypassed by IAM", async () => {
    vi.stubEnv("REWARDS_SUPER_ADMIN_OPERATIONS_ENABLED", "false");
    await expect(listWorkspaceRecords("members", {}, mocks.fetch)).resolves.toEqual({ state: "disabled" });
    await expect(activateRewardsPartnerInvitation({ invitationId: id, partnerId, role: "manager" }, "", mocks.fetch)).resolves.toEqual({ state: "forbidden" });
    expect(mocks.fetch).not.toHaveBeenCalled(); expect(mocks.iamClient).not.toHaveBeenCalled();
    expect(mocks.credential).not.toHaveBeenCalled();
  });
});

describe("private reader refusal boundaries", () => {
  beforeEach(() => vi.stubEnv("REWARDS_PRIVATE_API_TRANSPORT_ENABLED", "true"));
  it.each([
    ["REWARDS_PRIVATE_API_AUDIENCE", tag],
    ["REWARDS_PRIVATE_API_AUDIENCE", "https://other-api-123456789.europe-west2.run.app"],
    ["REWARDS_PRIVATE_API_ALLOWED_ORIGINS", "https://other-api-123456789.europe-west2.run.app"],
    ["REWARDS_API_BASE_URL", "https://other-api-123456789.europe-west2.run.app"],
    ["REWARDS_PRIVATE_API_AUDIENCE", ""],
  ])("%s mismatch refuses real club reader before IAM or HTTP", async (name, value) => {
    vi.stubEnv(name, value);
    await expect(getRenterClubStatus()).rejects.toMatchObject({ code: "unavailable" });
    expect(mocks.iamClient).not.toHaveBeenCalled(); expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("only an explicitly allowed service tag can use its canonical IAM audience", async () => {
    vi.stubEnv("REWARDS_API_BASE_URL", tag);
    await expect(getRenterClubStatus()).rejects.toMatchObject({ code: "unavailable" });
    expect(mocks.fetch).not.toHaveBeenCalled(); expect(mocks.iamClient).not.toHaveBeenCalled();
    vi.stubEnv("REWARDS_PRIVATE_API_ALLOWED_ORIGINS", tag);
    await expect(getRenterClubStatus()).resolves.toEqual(status);
    assertHeaders(true);
  });
  it("SDK credentials bound to the wrong audience never reach HTTP", async () => {
    mocks.iamHeaders.mockResolvedValue(new Headers({ authorization: `Bearer ${iamToken(tag)}` }));
    await expect(getRenterClubStatus()).rejects.toMatchObject({ code: "unavailable" });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("ADC retrieval failures are generic, with no member/API request", async () => {
    mocks.iamClient.mockRejectedValue(new Error("PRIVATE_IAM_TOKEN_OR_IDENTITY"));
    const error = await getRenterClubStatus().catch((error) => error);
    expect(error).toMatchObject({ code: "unavailable" });
    expect(error.message).not.toContain("PRIVATE"); expect(error.cause).toBeUndefined();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("public catalogue DI cannot send private auth to another service", async () => {
    vi.stubEnv("REWARDS_API_BASE_URL", "https://other-api-123456789.europe-west2.run.app");
    await expect(getPublicCatalogue(mocks.fetch)).rejects.toThrow("Public catalogue is unavailable");
    expect(mocks.fetch).not.toHaveBeenCalled(); expect(mocks.iamClient).not.toHaveBeenCalled();
  });
});
