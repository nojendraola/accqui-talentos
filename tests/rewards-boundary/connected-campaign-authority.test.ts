import { afterEach, describe, expect, it, vi } from "vitest";
import { createServer } from "node:http";
vi.mock("server-only", () => ({}));
const review = vi.hoisted(() => ({ required: false }));
vi.mock("@/lib/legal/rewards-policies", () => ({ get REWARDS_POLICIES_REQUIRE_REVIEW() { return review.required; } }));
import { createCurrentReturnReminderAuthority } from "@/lib/messaging/rewards-return-reminders-authority-current";
import { createCurrentReturnReminderRoute } from "@/lib/messaging/rewards-return-reminders-route-current";
import { createReturnReminderSourceReader } from "@/lib/messaging/rewards-return-reminders-source-current";
import { REWARDS_PROMOTIONAL_FROM, rewardsPromotionReviewDigest } from "@/lib/email/rewards-promotional-template";
import type { PlatformSqlExecutor } from "@/lib/platform/cloud-sql";
import type { ReturnReminderSelection } from "@/lib/messaging/rewards-return-reminders";
import type { TokenPayload } from "google-auth-library";
const id = (n: number) => `${n}f33cb08-11f7-4c2a-af2d-ebd9aee35f6d`;
function fixture() {
  const origin = "https://rewards.example.test";
  const draft = { subject: "Synthetic reminder", heading: "Saved place", message: "Synthetic approved content." };
  const env: Record<string, string | undefined> = {
    ACCQUI_PRODUCT_SURFACE: "rewards", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards", ACCQUI_BROWSER_IDENTITY_MODE: "identity-platform",
    REWARDS_RETURN_REMINDERS_ENABLED: "true", REWARDS_RETURN_REMINDER_SOURCE_ENABLED: "true", REWARDS_MARKETING_ENABLED: "true",
    REWARDS_CAMPAIGN_PRODUCER_ENABLED: "true", REWARDS_CAMPAIGN_EXPLICIT_SEND_ENABLED: "true", REWARDS_CAMPAIGN_RESEND_POLICY_APPROVED: "true",
    RESEND_FROM_EMAIL: REWARDS_PROMOTIONAL_FROM, REWARDS_MEMBER_CONSENT_DOCUMENTS_SHA256: "d".repeat(64),
    REWARDS_CAMPAIGN_TEMPLATE_SHA256: rewardsPromotionReviewDigest(draft, origin), REWARDS_MARKETING_UNSUBSCRIBE_ORIGIN: origin,
    REWARDS_MARKETING_UNSUBSCRIBE_KEY: Buffer.alloc(32, 31).toString("base64url"), ACCQUI_REWARDS_MESSAGING_STORE: "cloud-sql",
    ACCQUI_MESSAGING_CLOUDSQL_ENABLED: "true", ACCQUI_MESSAGING_CLOUDSQL_WRITES_ENABLED: "true", GOOGLE_CLOUD_PROJECT: "accqui-rewards-production",
    ACCQUI_PLATFORM_SQL_DATABASE: "accqui_platform", ACCQUI_DEPLOYMENT_ENVIRONMENT: "staging",
    ACCQUI_PLATFORM_SQL_INSTANCE: "accqui-rewards-production:europe-west2:accqui-platform-staging",
    ACCQUI_PLATFORM_SQL_USER: "accqui-platform-runtime-stg@accqui-rewards-production.iam",
    REWARDS_API_BASE_URL: "https://synthetic-api-123.europe-west2.run.app", REWARDS_PRIVATE_API_TRANSPORT_ENABLED: "true",
    REWARDS_MARKETING_PERMISSION_ENABLED: "true", REWARDS_RETURN_REMINDERS_SCHEDULER_AUDIENCE: `${origin}/api/internal/rewards-return-reminders`,
    REWARDS_RETURN_REMINDERS_SCHEDULER_SERVICE_ACCOUNT: "synthetic-scheduler@synthetic-project.iam.gserviceaccount.com",
  };
  const clock = new Date("2035-01-02T12:00:00.000Z");
  const selection: ReturnReminderSelection = { recipient: { memberId: id(0), uid: "synthetic-uid" }, campaignId: id(3),
    campaignVersion: "c".repeat(64), source: { kind: "saved_offer", id: id(4), version: "a".repeat(64) }, slot: 0 };
  const source = { ...selection.source, memberId: id(0), partnerId: id(1), offerId: id(2),
    anchorAt: "2035-01-02T11:00:00.000Z", status: "active", eligible: true };
  const approval = { approvedBy: "synthetic-independent-operator", approvedAt: "2035-01-01T00:00:00.000Z", revokedAt: null };
  const record = { recipient: selection.recipient, source,
    sourceApproval: { ...approval, version: selection.source.version, reviewId: "synthetic-source-review" },
    campaignApproval: { ...approval, version: selection.campaignVersion, reviewId: "synthetic-campaign-review" },
    campaign: { id: id(3), version: selection.campaignVersion, partnerId: id(1), offerId: id(2), purpose: "promotional_email", status: "approved",
      reviewId: "synthetic-campaign-review", funding: { status: "approved", reviewId: "synthetic-funding-review" },
      windowStartsAt: "2035-01-02T10:00:00.000Z", windowEndsAt: "2035-01-03T10:00:00.000Z", draft,
      timing: { offsetsMillis: [60_000], expiresAfterMillis: 7_200_000, queueDelayMillis: 30_000, maxSnapshotAgeMillis: 60_000,
        minContactGapMillis: 600_000, memberWindowMillis: 3_600_000, maxPerMember: 2, contactWindowMillis: 3_600_000, maxPerContact: 2 } } };
  const request = { recipient: selection.recipient, campaignId: selection.campaignId, campaignVersion: selection.campaignVersion,
    source: { ...selection.source, partnerId: id(1), offerId: id(2), anchorAt: source.anchorAt } };
  const eligible = { contractVersion: 1 as const, recipient: selection.recipient, memberStatus: "active" as const,
    source: { ...request.source, eligible: true as const }, offer: { id: id(2), partnerId: id(1), status: "available" as const, eligible: true as const } };
  const recipient = { ...selection.recipient, contractVersion: 1 as const, email: "synthetic@example.test", emailVerified: true as const, disabled: false as const };
  const state = { record: structuredClone(record) as unknown, eligible: true, permitted: true, suppressed: false };
  const query = vi.fn(async (sql: string) => ({ rows: [{ result: sql.includes("audience_page") ? [selection] : state.record }] }));
  const sourceReader = vi.fn(async () => state.eligible ? structuredClone(eligible) : null);
  const contactReader = vi.fn(async () => structuredClone(recipient));
  const permission = vi.fn(async () => ({ memberId: id(0), recipient: recipient.email, purpose: "promotional_email" as const,
    documentSet: env.REWARDS_MEMBER_CONSENT_DOCUMENTS_SHA256!, currentApprovedGrant: state.permitted }));
  const suppression = { marketingSuppressionStatus: vi.fn(async () => ({ contractVersion: 1 as const, suppressed: state.suppressed })),
    suppressMarketingEmail: vi.fn() };
  const dependencies = { environment: () => env, now: () => clock, db: { query } as unknown as PlatformSqlExecutor,
    sourceReader, contactReader, permission, suppression: () => suppression };
  return { env, clock, selection, record, request, eligible, recipient, state, query, sourceReader, contactReader, permission, suppression,
    dependencies, authority: createCurrentReturnReminderAuthority(dependencies) };
}
afterEach(() => { review.required = false; vi.restoreAllMocks(); vi.useRealTimers(); });
describe("connected campaign: synthetic sources, current SQL port and real loopback HTTP", () => {
  it("reads durable approval before and after actual contact/source/permission awaits", async () => {
    const f = fixture(); const result = await f.authority.readCurrent(f.selection);
    expect(result?.recipient).toEqual(f.recipient); expect(f.query).toHaveBeenCalledTimes(2);
    expect(f.sourceReader).toHaveBeenCalledTimes(2); expect(f.contactReader).toHaveBeenCalledTimes(2);
    expect(f.permission).toHaveBeenCalledTimes(2); expect(f.suppression.marketingSuppressionStatus).toHaveBeenCalledTimes(2);
  });
  it.each(["source", "campaign"])("refuses missing/revoked %s durable approval", async kind => {
    const f = fixture(); (f.record[`${kind}Approval` as "sourceApproval" | "campaignApproval"] as { revokedAt: unknown }).revokedAt = f.clock.toISOString();
    f.state.record = f.record; expect(await f.authority.readCurrent(f.selection)).toBeNull(); expect(f.sourceReader).not.toHaveBeenCalled();
  });
  it("refuses revocation during the final contact await", async () => {
    const f = fixture(); f.contactReader.mockImplementation(async () => { f.state.record = null; return f.recipient; });
    expect(await f.authority.readCurrent(f.selection)).toBeNull(); expect(f.query).toHaveBeenCalledTimes(2);
  });
  it.each(["unpublished", "no approval", "withdrawal", "suppression"])("keeps %s candidates outside selected audience/outbox", async reason => {
    const f = fixture();
    if (reason === "unpublished") f.state.eligible = false;
    if (reason === "no approval") f.state.record = null;
    if (reason === "withdrawal") f.state.permitted = false;
    if (reason === "suppression") f.state.suppressed = true;
    expect(await f.authority.selectDue()).toEqual([]);
    expect(f.query.mock.calls.every(([sql]) => !/claim|enqueue/.test(sql))).toBe(true);
    expect(f.query.mock.calls.filter(([sql]) => sql.includes("audience_page"))).toHaveLength(4);
  });
  it("denies stale documents and contact drift across awaits", async () => {
    const f = fixture(); f.permission.mockImplementation(async () => { f.env.REWARDS_MEMBER_CONSENT_DOCUMENTS_SHA256 = "e".repeat(64);
      return { memberId: id(0), recipient: f.recipient.email, purpose: "promotional_email", documentSet: "d".repeat(64), currentApprovedGrant: true }; });
    expect(await f.authority.readCurrent(f.selection)).toBeNull();
    const g = fixture(); g.contactReader.mockResolvedValueOnce(g.recipient).mockResolvedValueOnce({ ...g.recipient, email: "different@example.test" });
    expect(await g.authority.readCurrent(g.selection)).toBeNull();
  });
  it("caps server-owned selection at 25 without any request selectors", async () => {
    const f = fixture();
    const candidates = Array.from({ length: 25 }, (_, n) => ({ ...f.selection,
      source: { ...f.selection.source, id: `${n.toString(16).padStart(8, "0")}-11f7-4c2a-af2d-ebd9aee35f6d` } }));
    f.query.mockImplementation(async (sql, ...values: unknown[]) => {
      const bound = values[0] as string[] | undefined;
      const selection = bound?.[0] ? JSON.parse(bound[0]) as ReturnReminderSelection : f.selection;
      return { rows: [{ result: sql.includes("audience_page") ? candidates
        : { ...f.record, source: { ...f.record.source, id: selection.source.id } } }] };
    });
    f.sourceReader.mockImplementation(async (...values: unknown[]) => {
      const request = values[0] as typeof f.request;
      return { ...f.eligible, source: { ...request.source, eligible: true } };
    });
    expect(await f.authority.selectDue()).toHaveLength(25);
    expect(f.query.mock.calls.filter(([sql]) => sql.includes("audience_page"))).toHaveLength(1);
  });
  it("successful selection does not acknowledge pending work or emit duplicate occurrences within an invocation", async () => {
    const f = fixture();
    f.query.mockImplementation(async sql => ({ rows: [{ result: sql.includes("audience_page") ? Array(2).fill(f.selection) : f.state.record }] }));
    expect(await f.authority.selectDue()).toEqual([f.selection]);
    expect(f.sourceReader).toHaveBeenCalledTimes(2);
    expect(await f.authority.selectDue()).toEqual([f.selection]); // Still pending until a durable claim.
    expect(f.query.mock.calls.every(([sql]) => /current_authority|audience_page/.test(sql))).toBe(true);
  });
  it("null/unknown remains retryable on the next invocation, never a fabricated definite refusal", async () => {
    const f = fixture(); f.state.eligible = false;
    expect(await f.authority.selectDue()).toEqual([]);
    expect(f.sourceReader).toHaveBeenCalledTimes(1); // Reissued pages do not repeat this invocation's unknown.
    f.state.eligible = true;
    expect(await f.authority.selectDue()).toEqual([f.selection]);
    expect(f.query.mock.calls.every(([sql]) => /current_authority|audience_page/.test(sql))).toBe(true);
  });
  it("review/default-off and JSON-credential gates perform zero SQL/source work", async () => {
    const f = fixture(); review.required = true;
    expect(await f.authority.readCurrent(f.selection)).toBeNull();
    review.required = false; f.env.REWARDS_RETURN_REMINDERS_ENABLED = undefined;
    expect(await f.authority.readCurrent(f.selection)).toBeNull();
    f.env.REWARDS_RETURN_REMINDERS_ENABLED = "true"; f.env.GOOGLE_APPLICATION_CREDENTIALS = "/synthetic/forbidden.json";
    expect(await f.authority.readCurrent(f.selection)).toBeNull(); expect(f.query).not.toHaveBeenCalled();
  });
  it("uses actual private HTTP with bounded strict source bindings and no member credential", async () => {
    const f = fixture(); const bodies: unknown[] = [];
    const server = createServer(async (req, res) => {
      expect(req.method).toBe("POST"); expect(req.url).toBe("/internal/marketing/return-reminder-source");
      expect(req.headers.cookie).toBeUndefined(); expect(req.headers.authorization).toBeUndefined();
      const chunks = []; for await (const chunk of req) chunks.push(chunk);
      bodies.push(JSON.parse(Buffer.concat(chunks).toString())); res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(f.eligible));
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address(); if (!address || typeof address === "string") throw new Error();
    try {
      const reader = createReturnReminderSourceReader({ environment: () => f.env,
        transport: async (target, init) => fetch(`http://127.0.0.1:${address.port}${new URL(target).pathname}`, init).then(async response =>
          new Response(await response.arrayBuffer(), { status: response.status, headers: response.headers })) });
      expect(await reader(f.request)).toEqual(f.eligible); expect(bodies).toEqual([f.request]);
      f.eligible.source.offerId = id(8); expect(await reader(f.request)).toBeNull();
    } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
  });
  it.each(["oversize", "extra authority", "wrong recipient", "ineligible"])("refuses %s private response", async reason => {
    const f = fixture(); const body = reason === "oversize" ? " ".repeat(2049) : JSON.stringify({ ...f.eligible,
      ...(reason === "extra authority" ? { approved: true } : reason === "wrong recipient" ? { recipient: { memberId: id(1), uid: "other" } }
        : { source: { ...f.eligible.source, eligible: false } }) });
    expect(await createReturnReminderSourceReader({ environment: () => f.env, transport: async () => new Response(body,
      { headers: { "content-type": "application/json" } }) })(f.request)).toBeNull();
  });
  it("mounted route stays default-off with private aggregate refusal", async () => {
    const response = await createCurrentReturnReminderRoute({ environment: () => ({}) })(new Request("https://rewards.example.test/api/internal/rewards-return-reminders", { method: "POST" }));
    expect(response.status).toBe(503); expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ status: "refused", code: "reminder_scheduler_unavailable" });
  });
  it.each(["query", "body", "wrong caller", "wrong audience", "expired"])("strict scheduled route rejects %s before selection", async reason => {
    const f = fixture(); const selectDue = vi.fn(async () => []);
    const audience = f.env.REWARDS_RETURN_REMINDERS_SCHEDULER_AUDIENCE!;
    const payload: TokenPayload = { aud: audience, iss: "https://accounts.google.com", sub: "synthetic-job",
      email: f.env.REWARDS_RETURN_REMINDERS_SCHEDULER_SERVICE_ACCOUNT, email_verified: true, exp: Math.floor(f.clock.getTime() / 1000) + 3600, iat: 1 };
    if (reason === "wrong caller") payload.email = "other@synthetic-project.iam.gserviceaccount.com";
    if (reason === "wrong audience") payload.aud = "https://other.example.test";
    if (reason === "expired") payload.exp = 1;
    const response = await createCurrentReturnReminderRoute({ environment: () => f.env, now: () => f.clock, selectDue,
      verifyToken: async () => payload })(new Request(audience + (reason === "query" ? "?memberId=forbidden" : ""),
      { method: "POST", headers: { authorization: "Bearer synthetic.synthetic.synthetic" }, ...(reason === "body" ? { body: "{}" } : {}) }));
    expect(response.status).toBe(503); expect(selectDue).not.toHaveBeenCalled();
  });
  it("valid synthetic scheduled identity sees only aggregate counts", async () => {
    const f = fixture(); const audience = f.env.REWARDS_RETURN_REMINDERS_SCHEDULER_AUDIENCE!;
    const response = await createCurrentReturnReminderRoute({ environment: () => f.env, now: () => f.clock, selectDue: async () => [],
      verifyToken: async () => ({ aud: audience, iss: "https://accounts.google.com", sub: "synthetic-job", email: f.env.REWARDS_RETURN_REMINDERS_SCHEDULER_SERVICE_ACCOUNT,
        email_verified: true, exp: Math.floor(f.clock.getTime() / 1000) + 3600, iat: 1 }) })(new Request(audience,
      { method: "POST", headers: { authorization: "Bearer synthetic.synthetic.synthetic" } }));
    expect(response.status).toBe(200); expect(await response.json()).toEqual({ status: "processed", processed: 0, queued: 0, reconciliationRequired: 0 });
  });
  it("withdrawal or suppression during contact awaits denies final authority", async () => {
    for (const reason of ["permission", "suppression"]) {
      const f = fixture(); let calls = 0;
      f.contactReader.mockImplementation(async () => { calls++; if (calls === 2) {
        if (reason === "permission") f.state.permitted = false; else f.state.suppressed = true;
      } return f.recipient; });
      expect(await f.authority.readCurrent(f.selection)).toBeNull();
    }
  });
  it("bounds invocation lifetime and closes authority before a stalled audience returns", async () => {
    vi.useFakeTimers(); const f = fixture(); let resolve!: (value: ReturnReminderSelection[]) => void;
    const audience = f.env.REWARDS_RETURN_REMINDERS_SCHEDULER_AUDIENCE!;
    const readCurrent = vi.fn();
    const response = createCurrentReturnReminderRoute({ environment: () => f.env, now: () => f.clock, readCurrent,
      selectDue: () => new Promise(value => { resolve = value; }),
      verifyToken: async () => ({ aud: audience, iss: "https://accounts.google.com", sub: "synthetic-job",
        email: f.env.REWARDS_RETURN_REMINDERS_SCHEDULER_SERVICE_ACCOUNT, email_verified: true, exp: Math.floor(f.clock.getTime() / 1000) + 3600, iat: 1 }) })(
      new Request(audience, { method: "POST", headers: { authorization: "Bearer synthetic.synthetic.synthetic" } }));
    await vi.advanceTimersByTimeAsync(30_001); expect((await response).status).toBe(503);
    resolve([f.selection]); await vi.advanceTimersByTimeAsync(1); expect(readCurrent).not.toHaveBeenCalled();
  });
});
