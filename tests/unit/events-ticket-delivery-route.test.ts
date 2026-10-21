import { afterEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ status: vi.fn(), send: vi.fn() }));
vi.mock("@/lib/email/suppression", () => ({ suppressionStatus: mocks.status }));
vi.mock("@/lib/email/resend", () => ({ sendTemplateWithResult: mocks.send }));
import { POST } from "@/app/api/internal/events-ticket-delivery/route";
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });
it.each([false, true])("returns404 before parsing, suppression or mail with token=%s", async token => {
  vi.stubEnv("EVENTS_SURFACE_ENABLED", "true"); vi.stubEnv("EVENTS_MAIL_ENABLED", "true"); vi.stubEnv("EVENTS_MAIL_INTERNAL_TOKEN", "synthetic-archive-check-token-00000");
  const request = new Request("http://localhost/api/internal/events-ticket-delivery", { method: "POST", headers: token ? { authorization: "Bearer synthetic-archive-check-token-00000" } : {} });
  const parse = vi.spyOn(request, "json"); const response = await POST(request);
  expect(response.status).toBe(404); expect(parse).not.toHaveBeenCalled(); expect(mocks.status).not.toHaveBeenCalled(); expect(mocks.send).not.toHaveBeenCalled();
});
