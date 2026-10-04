import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verify: vi.fn(), admin: vi.fn(), executor: vi.fn(), query: vi.fn(),
  legacyClaim: vi.fn(), legacyUpdate: vi.fn(), legacyRepository: vi.fn(),
  send: vi.fn(), permission: vi.fn(),
}));
vi.mock("google-auth-library", () => ({
  OAuth2Client: class { verifyIdToken = mocks.verify; },
  GoogleAuth: class { getIdTokenClient() { throw new Error("ADC transport forbidden"); } },
}));
vi.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: mocks.admin }));
vi.mock("@/lib/platform/cloud-sql", () => ({ platformCloudSqlExecutor: mocks.executor }));
vi.mock("@/lib/messaging/supabase", () => ({
  SupabaseMessagingRepository: class {
    constructor() { mocks.legacyRepository(); }
    claimDue = mocks.legacyClaim;
    updateOutbox = mocks.legacyUpdate;
  },
}));
vi.mock("@/lib/email/resend", () => ({ sendByTemplateKey: mocks.send }));
vi.mock("@/lib/email/templates", () => ({ EMAIL_TEMPLATES: { "heard-edition": {}, "events-tickets": {} } }));
vi.mock("@/lib/email/rewards-promotional-template", () => ({ REWARDS_PROMOTIONAL_TEMPLATE_KEY: "rewards-promotion-v1" }));
vi.mock("@/lib/messaging/marketing-dispatch", () => ({ checkMarketingDispatch: mocks.permission }));

// Real POST, cron authorization, product assertion, messaging selector and
// Cloud SQL repository. Only identity verification and database/mail transport
// are mocked. These fixtures confer no hosted approval and perform no SQL.
import * as messaging from "@/lib/messaging";
import { POST } from "@/app/api/internal/outbox-dispatch/route";

const AUDIENCE = "https://rewards.example.test";
const SCHEDULER = "synthetic-scheduler@example.test";
const STAGING = {
  ACCQUI_PRODUCT_SURFACE: "rewards", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards",
  ACCQUI_REWARDS_MESSAGING_STORE: "cloud-sql",
  ACCQUI_MESSAGING_CLOUDSQL_ENABLED: "true", ACCQUI_MESSAGING_CLOUDSQL_WRITES_ENABLED: "true",
  GOOGLE_CLOUD_PROJECT: "accqui-rewards-production", ACCQUI_PLATFORM_SQL_DATABASE: "accqui_platform",
  ACCQUI_DEPLOYMENT_ENVIRONMENT: "staging",
  ACCQUI_PLATFORM_SQL_INSTANCE: "accqui-rewards-production:europe-west2:accqui-platform-staging",
  ACCQUI_PLATFORM_SQL_USER: "accqui-platform-runtime-stg@accqui-rewards-production.iam",
} as const;
const PRODUCTION = {
  ...STAGING, ACCQUI_DEPLOYMENT_ENVIRONMENT: "production",
  ACCQUI_PLATFORM_SQL_INSTANCE: "accqui-rewards-production:europe-west2:accqui-platform-production",
  ACCQUI_PLATFORM_SQL_USER: "accqui-platform-runtime-prod@accqui-rewards-production.iam.gserviceaccount.com",
  ACCQUI_MESSAGING_PRODUCTION_AUTHORITY_APPROVED: "true",
};
function configure(values: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(values)) vi.stubEnv(key, value);
}
function request(authenticated = true) {
  return new Request(`${AUDIENCE}/api/internal/outbox-dispatch`, {
    method: "POST", headers: authenticated ? { authorization: "Bearer synthetic-oidc-token" } : {},
  });
}
let selection: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.resetAllMocks();
  configure({ ...STAGING, ACCQUI_MESSAGING_STORE: undefined, ACCQUI_MESSAGING_PRODUCTION_AUTHORITY_APPROVED: undefined,
    OUTBOX_ENABLED: "true", CRON_SECRET: undefined,
    GCP_SCHEDULER_AUDIENCE: AUDIENCE, GCP_SCHEDULER_SERVICE_ACCOUNT: SCHEDULER });
  selection = vi.spyOn(messaging, "resolveMessagingStore"); // Observe; do not replace the real selector.
  mocks.verify.mockResolvedValue({ getPayload: () => ({ email: SCHEDULER, email_verified: true }) });
  mocks.admin.mockImplementation(() => { throw new Error("Forbidden legacy admin construction"); });
  mocks.executor.mockReturnValue({ query: mocks.query });
  mocks.query.mockResolvedValue({ rows: [] });
  mocks.legacyClaim.mockResolvedValue({ recovered: 0, rows: [] });
  mocks.legacyUpdate.mockResolvedValue(undefined);
  mocks.permission.mockResolvedValue({ allowed: false, code: "marketing_consent_not_granted" });
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("External transport forbidden"); }));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

function untouched() {
  for (const fn of [mocks.admin, mocks.executor, mocks.query, mocks.legacyRepository,
    mocks.legacyClaim, mocks.legacyUpdate, mocks.send, mocks.permission]) expect(fn).not.toHaveBeenCalled();
}

describe("dispatcher pre-claim authority with the real selector", () => {
  const invalid: [string, Record<string, string | undefined>][] = [
    ["absent store", { ACCQUI_REWARDS_MESSAGING_STORE: undefined }],
    ["explicit legacy store", { ACCQUI_REWARDS_MESSAGING_STORE: "supabase" }],
    ["unknown store", { ACCQUI_REWARDS_MESSAGING_STORE: "unknown" }],
    ["legacy product override", { ACCQUI_REWARDS_MESSAGING_STORE: "supabase", ACCQUI_MESSAGING_STORE: "cloud-sql" }],
    ["missing enable gate", { ACCQUI_MESSAGING_CLOUDSQL_ENABLED: undefined }],
    ["missing write gate", { ACCQUI_MESSAGING_CLOUDSQL_WRITES_ENABLED: undefined }],
    ["wrong project", { GOOGLE_CLOUD_PROJECT: "wrong-project" }],
    ["wrong database", { ACCQUI_PLATFORM_SQL_DATABASE: "wrong_database" }],
    ["wrong instance", { ACCQUI_PLATFORM_SQL_INSTANCE: "wrong-instance" }],
    ["wrong IAM identity", { ACCQUI_PLATFORM_SQL_USER: "wrong@example.test" }],
    ["wrong deployment", { ACCQUI_DEPLOYMENT_ENVIRONMENT: "unknown" }],
    ["production approval absent", { ...PRODUCTION, ACCQUI_MESSAGING_PRODUCTION_AUTHORITY_APPROVED: undefined }],
    ["production approval inexact", { ...PRODUCTION, ACCQUI_MESSAGING_PRODUCTION_AUTHORITY_APPROVED: "TRUE" }],
    ["surface mismatch", { NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "careers" }],
    ["invalid matching surfaces", { ACCQUI_PRODUCT_SURFACE: "unknown", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "unknown" }],
    ["invalid browser-only surface", { ACCQUI_PRODUCT_SURFACE: undefined, NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "unknown" }],
  ];
  it.each(invalid)("returns safe 503 before any transport for %s", async (_name, values) => {
    configure(values);
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "Outbox configuration unavailable." });
    untouched();
  });
  it.each([undefined, "false", "TRUE", "1"])("preserves disabled no-op with malformed config and flag %s", async flag => {
    configure({ OUTBOX_ENABLED: flag, ACCQUI_PRODUCT_SURFACE: "unknown", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "careers",
      ACCQUI_REWARDS_MESSAGING_STORE: "unknown" });
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ enabled: false });
    expect(selection).not.toHaveBeenCalled();
    untouched();
  });
  it("keeps cron authentication ahead of malformed configuration", async () => {
    configure({ ACCQUI_REWARDS_MESSAGING_STORE: "unknown" });
    expect((await POST(request(false))).status).toBe(401);
    expect(selection).not.toHaveBeenCalled();
    untouched();
  });
  it.each([["staging", STAGING], ["production", PRODUCTION]] as const)("accepts exact %s selector gates with mocked executor only", async (_name, values) => {
    configure(values);
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ enabled: true, processed: 0, sent: 0 });
    expect(selection).toHaveBeenCalledTimes(1);
    expect(selection).toHaveBeenCalledWith(process.env);
    expect(mocks.executor).toHaveBeenCalledTimes(1);
    expect(mocks.query).toHaveBeenCalledTimes(1);
    expect(mocks.query.mock.calls[0]![0]).toContain("messaging_claim_due");
    expect(mocks.admin).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("uses the approved global Cloud SQL setting when no Rewards override exists", async () => {
    configure({ ACCQUI_REWARDS_MESSAGING_STORE: undefined, ACCQUI_MESSAGING_STORE: "cloud-sql" });
    expect((await POST(request())).status).toBe(200);
    expect(selection).toHaveBeenCalledTimes(1);
    expect(mocks.admin).not.toHaveBeenCalled();
  });
  it("keeps real marketing refusal independent from essential delivery on the approved store", async () => {
    const actual = await vi.importActual<typeof import("@/lib/messaging/marketing-dispatch")>("@/lib/messaging/marketing-dispatch");
    mocks.permission.mockImplementation(actual.checkMarketingDispatch);
    vi.stubEnv("REWARDS_MARKETING_ENABLED", "false");
    mocks.send.mockResolvedValue("sent"); // Provider transport only; never delivers mail.
    const row = { recovered_count: 0, id: "synthetic-marketing", template_key: "heard-edition",
      to_email: "synthetic@example.test", vars: {}, entity_type: null, entity_id: null, attempts: 0 };
    mocks.query.mockResolvedValueOnce({ rows: [row, { ...row, id: "synthetic-essential", template_key: "events-tickets" }] })
      .mockResolvedValue({ rows: [{ value: true }] });
    expect(await (await POST(request())).json()).toMatchObject({ processed: 2, sent: 1, failed: 1, requeued: 0 });
    expect(selection).toHaveBeenCalledTimes(1);
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.send.mock.calls[0]![0]).toBe("events-tickets");
    expect(mocks.query.mock.calls[1]![1]).toContain("marketing_disabled");
    expect(mocks.admin).not.toHaveBeenCalled();
  });
  it.each(["main", "careers", undefined])("preserves legacy dispatch for surface %s", async surface => {
    configure({ ACCQUI_PRODUCT_SURFACE: surface, NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: surface });
    mocks.admin.mockReturnValue({});
    expect((await POST(request())).status).toBe(200);
    expect(mocks.admin).toHaveBeenCalledTimes(1);
    expect(mocks.legacyRepository).toHaveBeenCalledTimes(1);
    expect(mocks.legacyClaim).toHaveBeenCalledTimes(1);
    expect(mocks.executor).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("shares the checked decision and repository across refusal bookkeeping retries", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [{ recovered_count: 0, id: "synthetic-row",
      template_key: "rewards-promotion-v1", to_email: "synthetic@example.test", vars: {},
      entity_type: "rewards_member", entity_id: "synthetic-member", attempts: 0 }] })
      .mockRejectedValueOnce(new Error("Synthetic transport failure"))
      .mockResolvedValue({ rows: [{ value: true }] });
    mocks.permission.mockImplementation(async () => {
      vi.stubEnv("ACCQUI_REWARDS_MESSAGING_STORE", "supabase");
      return { allowed: false, code: "marketing_consent_not_granted" };
    });
    expect(await (await POST(request())).json()).toMatchObject({ processed: 1, failed: 1, sent: 0 });
    expect(selection).toHaveBeenCalledTimes(1);
    expect(mocks.executor).toHaveBeenCalledTimes(1);
    expect(mocks.query).toHaveBeenCalledTimes(3);
    expect(mocks.query.mock.calls.slice(1).every(call => String(call[0]).includes("messaging_update_outbox"))).toBe(true);
    expect(mocks.admin).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
});
