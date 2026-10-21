// Mocked web boundaries; no live grant, IAM, database or delivery verification.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  guard: vi.fn(), events: vi.fn(), mode: vi.fn(), query: vi.fn(), executor: vi.fn(),
}));
vi.mock("@/lib/rewards/partner-access", () => ({ requireRewardsSuperAdmin: mocks.guard }));
vi.mock("@/lib/platform/cloud-sql", () => ({ platformCloudSqlExecutor: mocks.executor }));
vi.mock("@/lib/events/administration/server", async (original) => ({
  ...await original<typeof import("@/lib/events/administration/server")>(),
  listEvents: mocks.events, administrationMode: mocks.mode,
}));
vi.mock("next/link", () => ({
  default: ({ children, href, className }: { children: React.ReactNode; href: string; className: string }) => createElement("a", { href, className }, children),
}));

import { AdministrationError, StaffSessionRequired } from "@/lib/events/administration/server";
import { AdminEventsWorkspace } from "@/components/rewards/AdminEventsWorkspace";
import { AdminMessagingWorkspace } from "@/components/rewards/AdminMessagingWorkspace";
import { adminMessagingStoreState, getAdminMessagingSnapshot } from "@/lib/rewards/admin-messaging";
import { resolveMessagingStore } from "@/lib/messaging/selector";
import { productRouteDecision } from "@/lib/product-surface";

const environment = {
  ACCQUI_PRODUCT_SURFACE: "rewards", NEXT_PUBLIC_ACCQUI_PRODUCT_SURFACE: "rewards",
  ACCQUI_REWARDS_MESSAGING_STORE: "cloud-sql", ACCQUI_MESSAGING_STORE: "supabase",
  ACCQUI_MESSAGING_CLOUDSQL_ENABLED: "true", ACCQUI_MESSAGING_CLOUDSQL_WRITES_ENABLED: "true",
  GOOGLE_CLOUD_PROJECT: "accqui-rewards-production", ACCQUI_PLATFORM_SQL_DATABASE: "accqui_platform",
  ACCQUI_DEPLOYMENT_ENVIRONMENT: "staging",
  ACCQUI_PLATFORM_SQL_INSTANCE: "accqui-rewards-production:europe-west2:accqui-platform-staging",
  ACCQUI_PLATFORM_SQL_USER: "accqui-platform-runtime-stg@accqui-rewards-production.iam.gserviceaccount.com",
  OUTBOX_ENABLED: "false",
};
const event = {
  id: "00000000-0000-4000-8000-000000000001", title: "Actual service event", status: "PUBLISHED",
  startsAt: "2026-10-12T18:00:00Z", timezone: "Europe/London", venue: { name: "Event Hall", city: "London" },
  allocation: 30, held: 4, committed: 6, remaining: 20,
};
const send = {
  id: "private-send-id", template_key: "private-template", to_email: "private@example.com",
  status: "sent", error: "private error text", entity_type: "private-entity", entity_id: "private-reference",
  created_at: "2026-09-30T12:30:00Z",
};

beforeEach(() => {
  vi.resetAllMocks();
  for (const [key, value] of Object.entries(environment)) vi.stubEnv(key, value);
  vi.stubEnv("EVENTS_ADMIN_WEB_ORIGIN", undefined);
  mocks.guard.mockResolvedValue({ role: "super_admin" });
  mocks.mode.mockReturnValue("session");
  mocks.events.mockResolvedValue([event]);
  mocks.executor.mockReturnValue({ query: mocks.query });
  mocks.query.mockImplementation(async (sql: string) => ({ rows: sql.includes("messaging_list_sends") ? [send] : [
    { batch_id: "private-batch", status: "queued", created_at: "2026-09-30T12:00:00Z" },
    { batch_id: "private-batch", status: "failed", created_at: "2026-09-30T12:00:00Z" },
  ] }));
});
afterEach(() => vi.unstubAllEnvs());

describe("Events workspace boundary", () => {
  it("requires Rewards super-admin before configuration or event reads", async () => {
    mocks.guard.mockRejectedValue(new Error("private reason"));
    const html = renderToStaticMarkup(await AdminEventsWorkspace());
    expect(html).toContain("Super-admin access required");
    expect(html).not.toContain("private reason");
    expect(mocks.events).not.toHaveBeenCalled();
    expect(mocks.mode).not.toHaveBeenCalled();
  });

  it.each(["off", "development"])("does not read events using %s authority", async (mode) => {
    mocks.mode.mockReturnValue(mode);
    expect(renderToStaticMarkup(await AdminEventsWorkspace())).toContain("Events unavailable");
    expect(mocks.events).not.toHaveBeenCalled();
  });

  it("reports a separate Events grant denial without event data or tools", async () => {
    mocks.events.mockRejectedValue(new AdministrationError(403, "forbidden", "private reason"));
    const html = renderToStaticMarkup(await AdminEventsWorkspace());
    expect(html).toContain("Events access denied");
    expect(html).toContain("Rewards super-admin access does not include Events permissions");
    expect(html).not.toContain("Actual service event");
    expect(html).not.toContain("href=");
    expect(html).not.toContain("private reason");
  });

  it.each([new StaffSessionRequired(), new AdministrationError(401, "expired", "private reason")])("distinguishes rejected sessions from missing grants", async (error) => {
    mocks.events.mockRejectedValue(error);
    expect(renderToStaticMarkup(await AdminEventsWorkspace())).toContain("Events sign-in required");
  });

  it("renders actual summary, venue-time and guarded tool links", async () => {
    mocks.events.mockResolvedValue([event, { ...event, id: "00000000-0000-4000-8000-000000000002", status: "DRAFT", title: "Private draft" }]);
    const html = renderToStaticMarkup(await AdminEventsWorkspace());
    expect(mocks.guard.mock.invocationCallOrder[0]).toBeLessThan(mocks.events.mock.invocationCallOrder[0]);
    expect(html).toContain("Actual service event");
    expect(html).toContain("12 Oct 2026, 19:00");
    expect(html).toMatch(/Events in this list<\/dt><dd[^>]*>2<\/dd>/);
    expect(html).toMatch(/Published<\/dt><dd[^>]*>1<\/dd>/);
    for (const path of ["/staff/event-administration/new", "/staff/event-administration/attention", "/staff/events", `/staff/event-administration/${event.id}`, `/staff/event-administration/${event.id}/orders`, `/staff/events/${event.id}`]) {
      expect(html).toContain(`href="https://accqui.com${path}"`);
      expect(html).not.toContain(`href="${path}"`);
      expect(productRouteDecision("rewards", path)).toEqual({ action: "redirect", location: "/app" });
      expect(productRouteDecision("main", path)).toEqual({ action: "allow" });
    }
    expect(html).toContain("That origin has a separate session");
    expect(html).toContain("Your Rewards session is not transferred");
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<button");
  });

  it("uses only the configured Events origin for all Rewards tool links", async () => {
    vi.stubEnv("EVENTS_ADMIN_WEB_ORIGIN", "https://events-admin.example.test/");
    const html = renderToStaticMarkup(await AdminEventsWorkspace());
    const staffLinks = [...html.matchAll(/href="([^"]*\/staff\/[^\"]*)"/g)].map((match) => match[1]);
    expect(staffLinks).toHaveLength(6);
    for (const link of staffLinks) {
      const url = new URL(link);
      expect(url.origin).toBe("https://events-admin.example.test");
      expect(url.search).toBe("");
      expect(url.hash).toBe("");
    }
  });

  it.each(["not a url", "//events-admin.example.test", "javascript:alert(1)", "https://user:password@example.test", "https://example.test/?credential=private", "https://example.test/#private", "https://example.test/nested"])("suppresses tool links for invalid origin %s", async (origin) => {
    vi.stubEnv("EVENTS_ADMIN_WEB_ORIGIN", origin);
    const html = renderToStaticMarkup(await AdminEventsWorkspace());
    expect(html).toContain("Event tools unavailable");
    expect(html).toContain("Actual service event");
    expect(html).not.toMatch(/href="[^\"]*\/staff\//);
    expect(html).not.toContain("credential=private");
    expect(html).not.toContain("user:password");
  });

  it("requires HTTPS for the Events web origin in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("EVENTS_ADMIN_WEB_ORIGIN", "http://localhost:3000");
    expect(renderToStaticMarkup(await AdminEventsWorkspace())).toContain("Event tools unavailable");
    vi.stubEnv("EVENTS_ADMIN_WEB_ORIGIN", "https://events-admin.example.test");
    expect(renderToStaticMarkup(await AdminEventsWorkspace())).toContain('href="https://events-admin.example.test/staff/events"');
  });

  it("allows an explicitly configured local origin outside production", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("EVENTS_ADMIN_WEB_ORIGIN", "http://localhost:3000");
    expect(renderToStaticMarkup(await AdminEventsWorkspace())).toContain('href="http://localhost:3000/staff/events"');
  });

  it("retains relative staff tools on the main product surface", async () => {
    vi.stubEnv("ACCQUI_PRODUCT_SURFACE", "main");
    const html = renderToStaticMarkup(await AdminEventsWorkspace());
    expect(html).toContain('href="/staff/events"');
    expect(html).not.toContain("That origin has a separate session");
  });

  it("shows an honest empty list", async () => {
    mocks.events.mockResolvedValue([]);
    expect(renderToStaticMarkup(await AdminEventsWorkspace())).toContain("No events yet");
  });

  it.each([new Error("private@example.com"), new AdministrationError(503, "unreachable", "private@example.com")])("keeps read failures unavailable without leaking service errors", async (error) => {
    mocks.events.mockRejectedValue(error);
    const html = renderToStaticMarkup(await AdminEventsWorkspace());
    expect(html).toContain("Events unavailable");
    expect(html).not.toContain("Event summary");
    expect(html).not.toContain("private@example.com");
  });

  it.each([{ ...event, remaining: -1 }, { ...event, status: "unexpected" }, { ...event, startsAt: "not a date" }])("refuses malformed event data", async (invalid) => {
    mocks.events.mockResolvedValue([invalid]);
    expect(renderToStaticMarkup(await AdminEventsWorkspace())).toContain("Events unavailable");
  });

  it("labels list-cap summaries and refuses an oversized response", async () => {
    mocks.events.mockResolvedValue(Array.from({ length: 200 }, (_, index) => ({ ...event, id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}` })));
    expect(renderToStaticMarkup(await AdminEventsWorkspace())).toContain("may omit further events");
    mocks.events.mockResolvedValue(Array(201).fill(event));
    expect(renderToStaticMarkup(await AdminEventsWorkspace())).toContain("Events unavailable");
  });
});

describe("Workspace integration and ticket support", () => {
  it.each([AdminEventsWorkspace, AdminMessagingWorkspace])("lets the parent own headings and keeps archived ticket support out of messaging", async (workspace) => {
    const html = renderToStaticMarkup(await workspace());
    expect(html).not.toContain("<h1");
    expect(html).not.toContain("<header");
    if (workspace === AdminEventsWorkspace) {
      // Recoverable Events component retains its original private-safe support.
      expect(html).toContain('href="mailto:support@accqui.com"');
      expect(html).toContain("event name, date and public ticket reference");
      expect(html).toContain("Do not include names, recipient email addresses, payment details, QR codes or ticket screenshots");
    } else {
      expect(html).toContain("Active queue sample");
      expect(html).toContain("Recent send states");
      expect(html).not.toMatch(/event name|ticket reference|QR codes|ticket screenshots/i);
    }
    expect(html).not.toContain("private@example.com");
    expect(html).not.toMatch(/mailto:[^\"]*\?/);
  });

  it.each([AdminEventsWorkspace, AdminMessagingWorkspace])("does not duplicate parent headings on access failures", async (workspace) => {
    mocks.guard.mockRejectedValue(new Error("private reason"));
    const html = renderToStaticMarkup(await workspace());
    expect(html).toContain("Super-admin access required");
    expect(html).not.toContain("<h1");
    expect(html).not.toContain("<header");
  });
});

describe("GCP messaging selection parity", () => {
  it("matches the existing selector's staging, production and fallback decisions", () => {
    const production = { ...environment, ACCQUI_DEPLOYMENT_ENVIRONMENT: "production", ACCQUI_MESSAGING_PRODUCTION_AUTHORITY_APPROVED: "true", ACCQUI_PLATFORM_SQL_INSTANCE: "accqui-rewards-production:europe-west2:accqui-platform-production", ACCQUI_PLATFORM_SQL_USER: "accqui-platform-runtime-prod@accqui-rewards-production.iam" };
    for (const input of [environment, production, {}, { ...environment, ACCQUI_REWARDS_MESSAGING_STORE: "supabase" }, { ...environment, ACCQUI_REWARDS_MESSAGING_STORE: undefined, ACCQUI_MESSAGING_STORE: "cloud-sql" }]) {
      expect(adminMessagingStoreState(input)).toBe(resolveMessagingStore(input) === "cloud-sql" ? "ready" : "disabled");
    }
    for (const input of [
      { ...environment, ACCQUI_PRODUCT_SURFACE: "main", ACCQUI_MESSAGING_STORE: "cloud-sql" },
      { ...environment, ACCQUI_PRODUCT_SURFACE: "careers", ACCQUI_MESSAGING_STORE: "cloud-sql" },
      { ...environment, ACCQUI_MESSAGING_CLOUDSQL_ENABLED: "false" },
      { ...environment, ACCQUI_MESSAGING_CLOUDSQL_WRITES_ENABLED: "false" },
      { ...environment, GOOGLE_CLOUD_PROJECT: "wrong" },
      { ...environment, ACCQUI_PLATFORM_SQL_DATABASE: "wrong" },
      { ...environment, ACCQUI_PLATFORM_SQL_INSTANCE: "wrong" },
      { ...environment, ACCQUI_PLATFORM_SQL_USER: "wrong" },
      { ...production, ACCQUI_MESSAGING_PRODUCTION_AUTHORITY_APPROVED: "false" },
      { ...environment, ACCQUI_REWARDS_MESSAGING_STORE: "unknown" },
    ]) {
      expect(() => resolveMessagingStore(input)).toThrow();
      expect(adminMessagingStoreState(input)).toBe("unavailable");
    }
  });
});

describe("Messaging workspace boundary", () => {
  it("authorises before constructing an executor or reading messaging", async () => {
    mocks.guard.mockRejectedValue(new Error("private reason"));
    expect(renderToStaticMarkup(await AdminMessagingWorkspace())).toContain("Super-admin access required");
    expect(mocks.executor).not.toHaveBeenCalled();
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it.each(["supabase", "unknown"])("does not access any repository when %s is selected", async (store) => {
    vi.stubEnv("ACCQUI_REWARDS_MESSAGING_STORE", store);
    expect(renderToStaticMarkup(await AdminMessagingWorkspace())).toContain("Messaging unavailable");
    expect(mocks.executor).not.toHaveBeenCalled();
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it("reads only two bounded GCP read functions and projects away private fields", async () => {
    const snapshot = await getAdminMessagingSnapshot();
    expect(snapshot).toEqual({ state: "ready", dispatchEnabled: false, queue: { queued: 1, sending: 0, failed: 1 }, queueAtLimit: false, sends: [{ status: "sent", createdAt: "2026-09-30T12:30:00.000Z" }] });
    expect(mocks.guard.mock.invocationCallOrder[0]).toBeLessThan(mocks.executor.mock.invocationCallOrder[0]);
    expect(mocks.query).toHaveBeenCalledTimes(2);
    expect(mocks.query).toHaveBeenCalledWith("SELECT * FROM accqui_runtime.messaging_list_active_outbox($1::integer)", [200]);
    expect(mocks.query).toHaveBeenCalledWith("SELECT * FROM accqui_runtime.messaging_list_sends($1::text[],$2::text,$3::text,$4::uuid[],$5::integer)", [null, null, null, null, 20]);
    const html = renderToStaticMarkup(await AdminMessagingWorkspace());
    expect(html).toContain("Outbound dispatch disabled");
    expect(html).toContain("Recorded as sent");
    expect(html).toContain("30 Sept 2026, 12:30");
    expect(html).not.toContain("private");
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<button");
  });

  it("renders each recent state without treating configured dispatch as verified delivery", async () => {
    vi.stubEnv("OUTBOX_ENABLED", "true");
    mocks.query.mockImplementation(async (sql: string) => ({ rows: sql.includes("messaging_list_sends") ? ["sent", "failed", "skipped_disabled", "skipped_no_key"].map((status) => ({ ...send, status })) : [] }));
    const html = renderToStaticMarkup(await AdminMessagingWorkspace());
    for (const label of ["Recorded as sent", "Failed", "Skipped: sending disabled", "Skipped: sender key unavailable", "does not verify worker health or recipient delivery"]) expect(html).toContain(label);
  });

  it("shows empty results without inventing activity", async () => {
    mocks.query.mockResolvedValue({ rows: [] });
    const html = renderToStaticMarkup(await AdminMessagingWorkspace());
    expect(html).toContain("No send attempts were returned");
    expect(html).toMatch(/Queued<\/dt><dd[^>]*>0<\/dd>/);
  });

  it("labels capped queue samples", async () => {
    mocks.query.mockImplementation(async (sql: string) => ({ rows: sql.includes("messaging_list_sends") ? [] : Array(200).fill({ batch_id: "private-batch", status: "queued", created_at: send.created_at }) }));
    expect(renderToStaticMarkup(await AdminMessagingWorkspace())).toContain("Further active entries may exist");
  });

  it("does not replace query failures with zeros or expose raw errors", async () => {
    mocks.query.mockRejectedValue(new Error("private@example.com"));
    const html = renderToStaticMarkup(await AdminMessagingWorkspace());
    expect(html).toContain("Messaging unavailable");
    expect(html).not.toContain("Active queue sample counts");
    expect(html).not.toContain("private@example.com");
  });

  it.each([{ ...send, status: "unexpected" }, { ...send, created_at: "invalid" }])("refuses malformed send states", async (invalid) => {
    mocks.query.mockImplementation(async (sql: string) => ({ rows: sql.includes("messaging_list_sends") ? [invalid] : [] }));
    expect(await getAdminMessagingSnapshot()).toEqual({ state: "unavailable" });
  });

  it.each(["queue", "sends"])("refuses oversized %s responses instead of reporting a partial success", async (source) => {
    mocks.query.mockImplementation(async (sql: string) => ({ rows: sql.includes("messaging_list_sends")
      ? (source === "sends" ? Array(21).fill(send) : [])
      : (source === "queue" ? Array(201).fill({ batch_id: "private-batch", status: "queued", created_at: send.created_at }) : []) }));
    expect(await getAdminMessagingSnapshot()).toEqual({ state: "unavailable" });
  });

  it("refuses an unknown queue state", async () => {
    mocks.query.mockImplementation(async (sql: string) => ({ rows: sql.includes("messaging_list_sends") ? [] : [{ batch_id: "private-batch", status: "unexpected", created_at: send.created_at }] }));
    expect(await getAdminMessagingSnapshot()).toEqual({ state: "unavailable" });
  });
});
