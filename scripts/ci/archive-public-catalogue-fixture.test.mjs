import assert from "node:assert/strict";
import { test } from "node:test";
import { publicCatalogueFixtureHandler, closeCatalogueFixture, startPublicCatalogueFixture } from "./archive-public-catalogue-fixture.mjs";

function request(url, { method = "GET", headers = {} } = {}, audit = { requests: [], unexpected: [] }) {
  const result = {};
  publicCatalogueFixtureHandler(audit)({ method, url, headers }, {
    writeHead(status, values) { result.status = status; result.headers = values; },
    end(body) { result.body = JSON.parse(body); },
  });
  return { result, audit };
}

test("exact public partners and offers GETs return a recorded, explicit empty DTO", () => {
  for (const endpoint of ["partners", "offers"]) {
    const { result, audit } = request(`/v1/public/catalogue/${endpoint}?limit=50`);
    assert.equal(result.status, 200); assert.deepEqual(result.body, { items: [] });
    assert.equal(result.headers["cache-control"], "no-store");
    assert.deepEqual(audit.requests, [`GET /v1/public/catalogue/${endpoint}?limit=50`]);
    assert.deepEqual(audit.unexpected, []);
  }
});

test("credentials, writes, unknown paths and changed query shapes fail visibly", () => {
  for (const name of ["Authorization", "proxy-authorization", "X-Serverless-Authorization", "Cookie", "x-api-key"]) {
    const { result, audit } = request("/v1/public/catalogue/partners?limit=50", { headers: { [name]: "synthetic" } });
    assert.equal(result.status, 403); assert.equal(audit.unexpected.length, 1); assert.deepEqual(audit.requests, []);
  }
  for (const method of ["POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]) assert.equal(request("/v1/public/catalogue/partners?limit=50", { method }).result.status, 405);
  for (const url of ["/v1/public/catalogue/partners", "/v1/public/catalogue/partners?limit=1", "/v1/public/catalogue/partners?limit=50&after=private", "/v1/public/catalogue/partners?limit=50&limit=50", "/v1/private/catalogue/partners?limit=50", "/v1/public/catalogue/partners/../offers?limit=50", "/events"]) assert.equal(request(url).result.status, 404);
});

test("requests are bounded and own server shutdown closes active connections", async () => {
  const { result } = request("/v1/public/catalogue/partners?limit=50", {}, { requests: Array(200).fill("prior"), unexpected: [] });
  assert.equal(result.status, 429);
  const calls = [];
  await closeCatalogueFixture({ close(callback) { calls.push("stop accepting"); queueMicrotask(() => callback()); }, closeAllConnections() { calls.push("close active connections"); } });
  assert.deepEqual(calls, ["stop accepting", "close active connections"]);
});

test("fixture startup refuses outside CI scratch without starting TLS", async () => {
  const before = process.env.CI;
  try { process.env.CI = "false"; await assert.rejects(startPublicCatalogueFixture({ requests: [], unexpected: [] }), /requires runner scratch/); }
  finally { if (before === undefined) delete process.env.CI; else process.env.CI = before; }
});
