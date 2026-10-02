import { afterEach, describe, expect, it, vi } from "vitest";
import { createMarketingUnsubscribeHandler, createMarketingUnsubscribeUrl, marketingUnsubscribeEntry } from "@/lib/messaging/marketing-unsubscribe";
import { CloudSqlMessagingRepository } from "@/lib/messaging/cloud-sql";

const env = { ACCQUI_PRODUCT_SURFACE: "rewards", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards",
  REWARDS_MARKETING_UNSUBSCRIBE_ORIGIN: "https://rewards.example.test", REWARDS_MARKETING_UNSUBSCRIBE_KEY: Buffer.alloc(32, 41).toString("base64url") };
function fixture() {
  const url = new URL(createMarketingUnsubscribeUrl("synthetic@example.test", env)); url.pathname = "/api/unsubscribe";
  const stored = new Set<string>();
  const repository = {
    marketingSuppressionStatus: vi.fn(async (email: string) => ({ contractVersion: 1 as const, suppressed: stored.has(email) })),
    suppressMarketingEmail: vi.fn(async (email: string) => { stored.add(email); }),
  };
  const handler = createMarketingUnsubscribeHandler({ environment: () => env, repository: () => repository });
  return { url, repository, stored, handler };
}
afterEach(() => vi.restoreAllMocks());
describe("explicit unauthenticated marketing unsubscribe (mocked durable storage)", () => {
  it("valid signed POST persists and read-verifies suppression, replay is idempotent without auth", async () => {
    const f = fixture();
    for (let run = 0; run < 2; run += 1) {
      const response = await f.handler(new Request(f.url, { method: "POST", body: "List-Unsubscribe=One-Click" }));
      expect(response.status).toBe(200); expect(await response.json()).toEqual({ status: "unsubscribed" });
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    }
    expect([...f.stored]).toEqual(["synthetic@example.test"]);
    expect(f.repository.marketingSuppressionStatus).toHaveBeenCalledTimes(4);
  });
  it("GET never writes, entry redirects only canonical same origin with private no-referrer", async () => {
    const f = fixture();
    expect((await f.handler(new Request(f.url))).status).toBe(405);
    const response = marketingUnsubscribeEntry(new Request(f.url), env);
    expect(response.status).toBe(303);
    expect(new URL(response.headers.get("location")!).pathname).toBe("/unsubscribe");
    const wrong = new URL(f.url); wrong.hostname = "other.example.test";
    expect(marketingUnsubscribeEntry(new Request(wrong), env).status).toBe(503);
    expect(f.repository.suppressMarketingEmail).not.toHaveBeenCalled();
  });
  it.each(["missing", "tampered", "duplicate", "email-field", "wrong-origin"])("refuses %s before any storage access", async (mode) => {
    const f = fixture();
    if (mode === "missing") f.url.search = "";
    if (mode === "tampered") f.url.searchParams.set("token", "rmu1.invalid");
    if (mode === "duplicate") f.url.searchParams.append("token", f.url.searchParams.get("token")!);
    if (mode === "email-field") f.url.searchParams.set("email", "other@example.test");
    if (mode === "wrong-origin") f.url.hostname = "other.example.test";
    const response = await f.handler(new Request(f.url, { method: "POST" }));
    expect(response.status).toBe(400); expect(await response.json()).toEqual({ status: "invalid" });
    expect(f.repository.marketingSuppressionStatus).not.toHaveBeenCalled();
    expect(f.repository.suppressMarketingEmail).not.toHaveBeenCalled();
  });
  it("missing config or unavailable/version-mismatched storage never claims success", async () => {
    const f = fixture();
    expect((await createMarketingUnsubscribeHandler({ environment: () => ({}) })(new Request(f.url, { method: "POST" }))).status).toBe(503);
    f.repository.marketingSuppressionStatus.mockRejectedValue(new Error("private sql and email"));
    let response = await f.handler(new Request(f.url, { method: "POST" }));
    expect(response.status).toBe(503); expect(await response.json()).toEqual({ status: "unavailable" });
    expect(f.repository.suppressMarketingEmail).not.toHaveBeenCalled();
    f.repository.marketingSuppressionStatus.mockResolvedValue({ contractVersion: 2, suppressed: false } as never);
    response = await f.handler(new Request(f.url, { method: "POST" }));
    expect(response.status).toBe(503); expect(f.repository.suppressMarketingEmail).not.toHaveBeenCalled();
  });
  it("failed durable write or readback returns 503, never best-effort 200", async () => {
    const f = fixture();
    f.repository.suppressMarketingEmail.mockRejectedValue(new Error("raw secret"));
    expect((await f.handler(new Request(f.url, { method: "POST" }))).status).toBe(503);
    f.repository.suppressMarketingEmail.mockResolvedValue(undefined);
    const response = await f.handler(new Request(f.url, { method: "POST" }));
    expect(response.status).toBe(503); expect(await response.json()).toEqual({ status: "unavailable" });
  });
  it("human HTML confirmation contains neither token nor recipient and keeps essential distinction", async () => {
    const f = fixture();
    const response = await f.handler(new Request(f.url, { method: "POST", headers: { accept: "text/html" } }));
    const html = await response.text();
    expect(response.status).toBe(200); expect(html).toContain("Promotional emails are now suppressed");
    expect(html).toContain("account messages are independent");
    expect(html).not.toContain("synthetic@example.test"); expect(html).not.toContain(f.url.searchParams.get("token")!);
  });
});

describe("GCP execute-only marketing suppression adapter (SQL mocked; no grants proof)", () => {
  it("uses versioned functions, not direct tables/global legacy suppression", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ contract_version: 1, suppressed: true }] });
    const repository = new CloudSqlMessagingRepository({ query });
    expect(await repository.marketingSuppressionStatus(" Synthetic@Example.test ")).toEqual({ contractVersion: 1, suppressed: true });
    await repository.suppressMarketingEmail("Synthetic@Example.test");
    expect(query.mock.calls).toEqual([
      ["SELECT * FROM accqui_runtime.messaging_marketing_suppression_status($1::text)", ["synthetic@example.test"]],
      ["SELECT * FROM accqui_runtime.messaging_suppress_marketing_email($1::text)", ["synthetic@example.test"]],
    ]);
  });
  it.each([{ rows: [] }, { rows: [{ contract_version: 2, suppressed: true }] }, { rows: [{ contract_version: 1, suppressed: "false" }] },
    { rows: [{ contract_version: 1, suppressed: true }, { contract_version: 1, suppressed: true }] }])("refuses invalid/version-mismatched read projections", async ({ rows }) => {
    const repository = new CloudSqlMessagingRepository({ query: vi.fn().mockResolvedValue({ rows }) });
    await expect(repository.marketingSuppressionStatus("synthetic@example.test")).rejects.toThrow("could not be confirmed");
  });
  it("requires durable write acknowledgement and sanitizes SQL/function-unavailable failures", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ contract_version: 1, suppressed: false }] });
    const repository = new CloudSqlMessagingRepository({ query });
    await expect(repository.suppressMarketingEmail("synthetic@example.test")).rejects.toThrow("could not be confirmed");
    query.mockRejectedValue(new Error("private SQL and credential"));
    const error = await repository.suppressMarketingEmail("synthetic@example.test").catch((value: unknown) => value);
    expect(String(error)).toBe("MarketingBoundaryError: Email preferences could not be confirmed.");
    expect(error).not.toHaveProperty("cause");
  });
});
