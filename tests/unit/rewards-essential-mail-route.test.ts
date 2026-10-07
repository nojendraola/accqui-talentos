// OIDC and runtime are mocked. This proves route boundaries, not hosted IAM or delivery.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ verify: vi.fn(), create: vi.fn(), dispatch: vi.fn() }));
vi.mock("google-auth-library", () => ({ OAuth2Client: class { verifyIdToken = mocks.verify; } }));
vi.mock("@/lib/messaging/rewards-essential-mail-runtime", () => ({ createRewardsEssentialMailRuntime: mocks.create }));
import { POST, dynamic, maxDuration, runtime } from "@/app/api/rewards/internal/essential-mail/route";

const AUDIENCE = "https://accqui-web-rewards-production-piczaj4d5q-nw.a.run.app";
const SCHEDULER = "accqui-rw-mail-schedule-prod@accqui-rewards-production.iam.gserviceaccount.com";
const NOW = new Date("2026-10-07T12:00:00.000Z");
const environment = {
  REWARDS_ESSENTIAL_MAIL_ENABLED: "true", REWARDS_ESSENTIAL_MAIL_ACTIVATED_AT: "2026-10-07T11:00:00.000Z",
  REWARDS_ESSENTIAL_SCHEDULER_AUDIENCE: AUDIENCE, REWARDS_ESSENTIAL_SCHEDULER_SERVICE_ACCOUNT: SCHEDULER,
  ACCQUI_PRODUCT_SURFACE: "rewards", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards",
  ACCQUI_REWARDS_MESSAGING_STORE: "cloud-sql", ACCQUI_MESSAGING_CLOUDSQL_ENABLED: "true",
  ACCQUI_MESSAGING_CLOUDSQL_WRITES_ENABLED: "true", ACCQUI_MESSAGING_PRODUCTION_AUTHORITY_APPROVED: "true",
  GOOGLE_CLOUD_PROJECT: "accqui-rewards-production", ACCQUI_DEPLOYMENT_ENVIRONMENT: "production",
  ACCQUI_PLATFORM_SQL_DATABASE: "accqui_platform",
  ACCQUI_PLATFORM_SQL_INSTANCE: "accqui-rewards-production:europe-west2:accqui-platform-production",
  ACCQUI_PLATFORM_SQL_USER: "accqui-platform-runtime-prod@accqui-rewards-production.iam.gserviceaccount.com",
  OUTBOX_ENABLED: "false",
};
const success = { enabled: true, processed: 1, sent: 1, blocked: 0, unsettled: 0 };
function request(headers: Record<string, string> = { authorization: "Bearer mock-valid-oidc" }, body?: string) {
  return new Request(`${AUDIENCE}/api/rewards/internal/essential-mail`, { method: "POST", headers, body });
}
async function assertUnauthorized(req: Request) {
  const response = await POST(req); expect(response.status).toBe(401);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ error: "unauthorized" });
  expect(mocks.create).not.toHaveBeenCalled(); expect(mocks.dispatch).not.toHaveBeenCalled();
}

describe("Rewards essential mail scheduler route", () => {
  beforeEach(() => {
    vi.resetAllMocks(); vi.useFakeTimers(); vi.setSystemTime(NOW);
    for (const [key, value] of Object.entries(environment)) vi.stubEnv(key, value);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network forbidden in mocked tests")));
    mocks.verify.mockResolvedValue({ getPayload: () => ({ email: SCHEDULER, email_verified: true }) });
    mocks.create.mockReturnValue({ dispatch: mocks.dispatch }); mocks.dispatch.mockResolvedValue(success);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("declares an uncached Node route", () => {
    expect(runtime).toBe("nodejs"); expect(dynamic).toBe("force-dynamic"); expect(maxDuration).toBe(180);
  });

  it("verifies the exact audience and exact verified scheduler principal before dispatch", async () => {
    const response = await POST(request()); expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store"); expect(await response.json()).toEqual(success);
    expect(mocks.verify).toHaveBeenCalledExactlyOnceWith({ idToken: "mock-valid-oidc", audience: AUDIENCE });
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith(); expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith();
    expect(mocks.verify.mock.invocationCallOrder[0]).toBeLessThan(mocks.create.mock.invocationCallOrder[0]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each<Record<string, string>>([
    {}, { authorization: "Basic mock-valid-oidc" }, { authorization: "Bearer" },
    { authorization: "Bearer mock-valid-oidc injected" }, { authorization: "bearer mock-valid-oidc" },
    { cookie: "session=mock-valid-oidc" }, { "x-forwarded-authorization": "Bearer mock-valid-oidc" },
    { "x-goog-authenticated-user-email": SCHEDULER }, { "x-cron-secret": "fixture-secret" },
  ])("headers cannot bypass OIDC: %j", async headers => {
    await assertUnauthorized(request(headers)); expect(mocks.verify).not.toHaveBeenCalled();
  });

  it.each([
    ["REWARDS_ESSENTIAL_SCHEDULER_AUDIENCE", undefined],
    ["REWARDS_ESSENTIAL_SCHEDULER_AUDIENCE", "https://wrong.example.test"],
    ["REWARDS_ESSENTIAL_SCHEDULER_SERVICE_ACCOUNT", undefined],
    ["REWARDS_ESSENTIAL_SCHEDULER_SERVICE_ACCOUNT", "other@accqui-rewards-production.iam.gserviceaccount.com"],
  ])("fails before verification when scheduler configuration %s is not exact", async (key, value) => {
    vi.stubEnv(key!, value); await assertUnauthorized(request()); expect(mocks.verify).not.toHaveBeenCalled();
  });

  it.each([
    { email: "other@accqui-rewards-production.iam.gserviceaccount.com", email_verified: true },
    { email: SCHEDULER, email_verified: false }, { email: SCHEDULER, email_verified: "true" },
    { email: SCHEDULER }, {}, undefined,
  ])("refuses unverified/wrong payload %j without runtime creation", async payload => {
    mocks.verify.mockResolvedValue({ getPayload: () => payload }); await assertUnauthorized(request());
    expect(mocks.verify).toHaveBeenCalledOnce();
  });

  it("does not accept CRON_SECRET as a fallback bearer credential", async () => {
    vi.stubEnv("CRON_SECRET", "fixture-legacy-secret");
    mocks.verify.mockRejectedValue(new Error("Not a Google-signed token"));
    await assertUnauthorized(request({ authorization: "Bearer fixture-legacy-secret" }));
    expect(mocks.verify).toHaveBeenCalledExactlyOnceWith({ idToken: "fixture-legacy-secret", audience: AUDIENCE });
  });

  it.each(["invalid signature", "audience mismatch", "expired token"])("verifier refusal %s never creates runtime or echoes details", async reason => {
    mocks.verify.mockRejectedValue(new Error(`${reason}: private fixture details`)); await assertUnauthorized(request());
  });

  it("checks authentication even when the delivery gate is off", async () => {
    vi.stubEnv("REWARDS_ESSENTIAL_MAIL_ENABLED", undefined); await assertUnauthorized(request({}));
  });

  it.each([
    ["REWARDS_ESSENTIAL_MAIL_ENABLED", undefined], ["REWARDS_ESSENTIAL_MAIL_ENABLED", "false"],
    ["ACCQUI_PRODUCT_SURFACE", "careers"], ["OUTBOX_ENABLED", "true"],
    ["REWARDS_ESSENTIAL_MAIL_ACTIVATED_AT", "2026-10-08T12:00:00Z"],
  ])("authenticated but disabled/invalid %s makes no runtime or queue queries", async (key, value) => {
    vi.stubEnv(key!, value); const response = await POST(request());
    expect(response.status).toBe(200); expect(await response.json()).toEqual({ enabled: false });
    expect(mocks.verify).toHaveBeenCalledOnce(); expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it("body, query, cookies and forwarded recipient assertions are ignored", async () => {
    const req = new Request(`${AUDIENCE}/api/rewards/internal/essential-mail?to=other@example.test&onlyKey=untrusted`, {
      method: "POST", headers: { authorization: "Bearer mock-valid-oidc", "content-type": "application/json",
        cookie: "recipient=other@example.test", "x-recipient": "other@example.test" },
      body: JSON.stringify({ to: "other@example.test", recipientId: "untrusted", templateKey: "unreviewed", force: true }),
    });
    const parse = vi.spyOn(req, "json"); const text = vi.spyOn(req, "text");
    expect((await POST(req)).status).toBe(200); expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith();
    expect(parse).not.toHaveBeenCalled(); expect(text).not.toHaveBeenCalled();
  });

  it("a malformed untrusted body is not parsed", async () => {
    expect((await POST(request({ authorization: "Bearer mock-valid-oidc" }, "not-json"))).status).toBe(200);
    expect(mocks.dispatch).toHaveBeenCalledExactlyOnceWith();
  });

  it("unknown delivery settlement returns 503 for operator reconciliation", async () => {
    const result = { ...success, sent: 0, unsettled: 1 }; mocks.dispatch.mockResolvedValue(result);
    const response = await POST(request()); expect(response.status).toBe(503); expect(await response.json()).toEqual(result);
    expect(mocks.dispatch).toHaveBeenCalledOnce();
  });

  it.each(["create", "dispatch"])("%s failure is sanitized with no route-level retry", async seam => {
    if (seam === "create") mocks.create.mockImplementation(() => { throw new Error("private fixture detail"); });
    else mocks.dispatch.mockRejectedValue(new Error("private fixture detail"));
    const response = await POST(request()); expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "rewards_mail_unavailable" });
    expect(mocks.create).toHaveBeenCalledOnce(); expect(mocks.dispatch).toHaveBeenCalledTimes(seam === "create" ? 0 : 1);
  });
});
