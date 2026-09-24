import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/rewards/partner-logo/route";

describe("Rewards official partner logo proxy", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("rejects an unknown partner without making an outbound request", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const response = await GET(new NextRequest("https://rewards.accqui.test/api/rewards/partner-logo?brand=unknown"));
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("returns a bounded official image without shared edge caching", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3]), {
      status: 200,
      headers: { "content-type": "image/png", "content-length": "3" },
    })));
    const response = await GET(new NextRequest("https://rewards.accqui.test/api/rewards/partner-logo?brand=uyare"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });
});
