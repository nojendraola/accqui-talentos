// The OPTIONAL, typed `error.details` elaboration on the /v1 failure envelope.
//
// Like `v1-response.test.ts`, this guards a WIRE CONTRACT a shipped mobile
// build parses forever — so the assertions are about exact bytes: that `details`
// is ABSENT (not null) when unset, that it carries the domain kind VERBATIM when
// set, and that adding it never disturbs the closed `code`.
//
// `details` was added so a native client can branch on the five England-only /
// address refusals that all share the closed wire code `BAD_REQUEST`, without
// parsing the human `message`. The code set stays closed; this is additive.

import { describe, expect, it } from "vitest";
import { fail } from "@/lib/api/v1/response";
import { ApiError } from "@/lib/api/v1/route";
import { toApiError } from "@/app/api/v1/properties/route";

/** The parsed `error` object a client actually receives. */
async function wireError(res: Response) {
  const body = (await res.json()) as { ok: false; error: Record<string, unknown> };
  return body.error;
}

describe("fail() with no details — backward compatibility", () => {
  it("emits an error object whose keys are exactly code and message", async () => {
    // The teeth: an existing client (and every existing test) sees `details`
    // as ABSENT, not `null`. `"details" in error` must be false.
    const error = await wireError(fail("BAD_REQUEST", 400, "Send a JSON body."));
    expect(Object.keys(error).sort()).toEqual(["code", "message"]);
    expect("details" in error).toBe(false);
    expect(error).toEqual({ code: "BAD_REQUEST", message: "Send a JSON body." });
  });
});

describe("fail() with details", () => {
  it("carries error.details.reason verbatim and leaves code unchanged", async () => {
    const error = await wireError(
      fail("BAD_REQUEST", 400, "This address is in Scotland.", {
        reason: "UNSUPPORTED_JURISDICTION",
      }),
    );
    expect(error.code).toBe("BAD_REQUEST");
    expect(error.details).toEqual({ reason: "UNSUPPORTED_JURISDICTION" });
  });

  it("adds no other keys — details is exactly reason", async () => {
    const error = await wireError(
      fail("BAD_REQUEST", 400, "msg", { reason: "JURISDICTION_UNRESOLVED" }),
    );
    expect(Object.keys(error).sort()).toEqual(["code", "details", "message"]);
    expect(Object.keys(error.details as object)).toEqual(["reason"]);
  });
});

describe("properties route toApiError — reason threading", () => {
  // The route's own refusal shape: `{ ok:false, reason, message, code? }`.
  // `reason` is the domain kind the mapper surfaces verbatim into details.
  function refusal(reason: string, message: string) {
    return { ok: false as const, reason, message } as Parameters<typeof toApiError>[0];
  }

  it("maps UNSUPPORTED_JURISDICTION to BAD_REQUEST + details.reason", async () => {
    const err = toApiError(
      refusal(
        "UNSUPPORTED_JURISDICTION",
        "Accqui Move-In is currently available for properties in England. This address is in Scotland.",
      ),
    );
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe("BAD_REQUEST");
    expect(err.status).toBe(400);
    expect(err.details).toEqual({ reason: "UNSUPPORTED_JURISDICTION" });
    // And end to end on the wire:
    const error = await wireError(err.toResponse());
    expect(error.code).toBe("BAD_REQUEST");
    expect(error.details).toEqual({ reason: "UNSUPPORTED_JURISDICTION" });
  });

  it("maps JURISDICTION_UNRESOLVED to BAD_REQUEST + details.reason", async () => {
    const err = toApiError(
      refusal(
        "JURISDICTION_UNRESOLVED",
        "We couldn't confirm where this property sits. Accqui Move-In is currently available for properties in England.",
      ),
    );
    expect(err.code).toBe("BAD_REQUEST");
    expect(err.details).toEqual({ reason: "JURISDICTION_UNRESOLVED" });
    const error = await wireError(err.toResponse());
    expect(error.details).toEqual({ reason: "JURISDICTION_UNRESOLVED" });
  });

  it("threads the remaining three address refusals verbatim too", () => {
    for (const reason of ["ADDRESS_NOT_FOUND", "NO_ADDRESS_CHOSEN", "INVALID_START_DATE"]) {
      const err = toApiError(refusal(reason, "some message"));
      expect(err.code).toBe("BAD_REQUEST");
      expect(err.details).toEqual({ reason });
    }
  });

  it("leaves non-BAD_REQUEST refusals untouched and detail-free", () => {
    // A spend/provider refusal is UNAVAILABLE with no details; the closed set
    // and the bare shape are unchanged for everything outside the five.
    const provider = toApiError(refusal("PROVIDER_ERROR", "We couldn't reach the address service."));
    expect(provider.code).toBe("UNAVAILABLE");
    expect(provider.details).toBeUndefined();
  });

  it("a plain zod BAD_REQUEST (badRequest with one arg) has no details", async () => {
    // The malformed-body branch calls `ApiError.badRequest(message)` with a
    // single argument — verbatim its call shape in the route. No details.
    const err = ApiError.badRequest('Check the "postcode" you sent and try again.');
    expect(err.code).toBe("BAD_REQUEST");
    expect(err.details).toBeUndefined();
    const error = await wireError(err.toResponse());
    expect(Object.keys(error).sort()).toEqual(["code", "message"]);
    expect("details" in error).toBe(false);
  });
});
