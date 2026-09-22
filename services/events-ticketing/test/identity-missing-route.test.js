// A Rewards route that is MISSING is not a bad customer session.
//
// ── WHAT THIS CAUGHT ────────────────────────────────────────────────────────
// 21 September 2026: shared staging Rewards was redeployed from a line without
// the Events integration. `/v1/service/events/members/resolve` vanished, and
// Express answered with its default HTML 404. The adapter could not read a code
// from HTML, so it raised a generic refusal; every identity check here turned
// ANY refusal into 401 "Please sign in again". The website then did what a 401
// tells it to: sent the person to sign in, where their session was valid, which
// sent them straight back. The browser gave up with too many redirects.
//
// The real adapter talks to a real HTTP server here, so the HTML 404 is the one
// Express actually sends, not a hand-made RewardsRefusedError.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createServer } from "node:http";
import { createHttpRewardsAdapter } from "../src/rewards-adapter.js";
import {
  createRewardsEventStaffAuthorizer, createRewardsMemberAuthorizer, createRewardsStaffAuthorizer,
} from "../src/authorization.js";

const AUTHORIZERS = {
  member: createRewardsMemberAuthorizer,
  staff: createRewardsStaffAuthorizer,
  "event staff": createRewardsEventStaffAuthorizer,
};

describe("identity: a missing or misbehaving Rewards route is unavailability, never a sign-out", () => {
  let server; let origin; let reply;
  before(async () => {
    server = createServer((request, response) => { request.resume(); request.on("end", () => reply(response)); });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => new Promise((resolve) => server.close(resolve)));

  const authorize = (make) => make(createHttpRewardsAdapter({ baseUrl: origin, serviceToken: "service-token" }))
    .authorize({ authorization: "Bearer a-perfectly-valid-session" });

  const cases = {
    // Byte-for-byte what Express 5 sends for an unmatched route.
    "the route is missing (Express's default HTML 404)": (res) => {
      res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
      res.end('<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Error</title>\n</head>\n<body>\n<pre>Cannot POST /v1/service/events/members/resolve</pre>\n</body>\n</html>\n');
    },
    "a JSON 404 with a code this service does not know": (res) => {
      res.writeHead(404, { "content-type": "application/json" }); res.end(JSON.stringify({ code: "not_found" }));
    },
    "the method is not allowed": (res) => { res.writeHead(405); res.end(); },
    "Rewards rejects THIS SERVICE's credential": (res) => {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ code: "service_authentication_required", message: "Unknown caller" }));
    },
  };

  for (const [who, make] of Object.entries(AUTHORIZERS)) {
    for (const [what, respond] of Object.entries(cases)) {
      it(`${who}: ${what} → 503 identity_unavailable, not 401`, async () => {
        reply = respond;
        await assert.rejects(authorize(make), (error) => {
          assert.equal(error.name, "IdentityUnavailableError");
          assert.equal(error.httpStatus, 503);
          assert.equal(error.code, "identity_unavailable");
          return true;
        });
      });
    }
  }

  // The fix must not soften a REAL session verdict into "try again later".
  for (const [who, make] of Object.entries(AUTHORIZERS)) {
    for (const code of ["customer_session_invalid", "customer_session_required", "customer_session_expired"]) {
      it(`${who}: Rewards says ${code} → still 401, sign in again`, async () => {
        reply = (res) => {
          res.writeHead(401, { "content-type": "application/json" });
          res.end(JSON.stringify({ code, message: "session refused" }));
        };
        await assert.rejects(authorize(make), (error) => {
          assert.equal(error.name, "AuthenticationError");
          assert.equal(error.httpStatus, 401);
          return true;
        });
      });
    }
  }

  it("a successful lookup still resolves the member", async () => {
    reply = (res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ memberRef: "accqui:3235527a-7444-452c-a3d5-7ad6793fd2b1" }));
    };
    const principal = await authorize(createRewardsMemberAuthorizer);
    assert.equal(principal.ref ?? principal.memberRef, "accqui:3235527a-7444-452c-a3d5-7ad6793fd2b1");
  });
});
