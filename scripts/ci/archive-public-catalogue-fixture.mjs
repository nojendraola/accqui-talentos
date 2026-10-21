// CI-only known-empty public catalogue, never provider or financial acceptance.
import { createServer } from "node:https";
import { lstat, readFile, realpath } from "node:fs/promises";
import { resolve } from "node:path";

const endpoints = new Set([
  "/v1/public/catalogue/partners?limit=50",
  "/v1/public/catalogue/offers?limit=50",
]);
const credentialHeaders = new Set(["authorization", "proxy-authorization", "x-serverless-authorization", "cookie", "x-api-key"]);

/** @param {{requests: string[], unexpected: string[]}} audit */
export function publicCatalogueFixtureHandler(audit) {
  /** @param {import('node:http').IncomingMessage} request @param {import('node:http').ServerResponse} response */
  return (request, response) => {
    const label = `${request.method} ${request.url}`;
    const reject = (status, reason) => {
      if (audit.requests.length + audit.unexpected.length < 200) audit.unexpected.push(`${label}: ${reason}`);
      else if (!audit.unexpected.includes("request bound exceeded")) audit.unexpected.push("request bound exceeded");
      response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      response.end(JSON.stringify({ error: "CI public catalogue fixture refused request" }));
    };
    if (audit.requests.length + audit.unexpected.length >= 200) return reject(429, "request bound");
    if (Object.keys(request.headers).some(name => credentialHeaders.has(name.toLowerCase()))) return reject(403, "credentials");
    if (request.method !== "GET") return reject(405, "read-only");
    if (!endpoints.has(request.url ?? "")) return reject(404, "unexpected path or query");
    audit.requests.push(label);
    response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    response.end(JSON.stringify({ items: [] }));
  };
}

/** @param {import('node:https').Server} server */
export async function closeCatalogueFixture(server) {
  await new Promise((accept, reject) => {
    const timer = setTimeout(() => { server.closeAllConnections(); reject(new Error("CI catalogue fixture close timeout")); }, 5_000);
    server.close(error => { clearTimeout(timer); error ? reject(error) : accept(undefined); });
    server.closeAllConnections();
  });
}

/** @param {{requests: string[], unexpected: string[]}} audit */
export async function startPublicCatalogueFixture(audit) {
  if (process.env.CI !== "true" || !process.env.RUNNER_TEMP) throw new Error("CI catalogue fixture requires runner scratch");
  const scratch = await realpath(process.env.RUNNER_TEMP);
  const directory = resolve(scratch, "archive-catalogue-fixture");
  if (await realpath(directory) !== directory) throw new Error("CI catalogue fixture directory escaped scratch");
  const paths = [process.env.ARCHIVE_CATALOGUE_CERT_PATH, process.env.ARCHIVE_CATALOGUE_KEY_PATH];
  for (const [index, path] of paths.entries()) {
    const expected = resolve(directory, index === 0 ? "cert.pem" : "key.pem");
    if (!path || resolve(path) !== expected || await realpath(path) !== expected) throw new Error("CI catalogue certificate escaped scratch");
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 16_384) throw new Error("CI catalogue certificate is invalid");
  }
  const server = createServer({ cert: await readFile(paths[0]), key: await readFile(paths[1]) }, publicCatalogueFixtureHandler(audit));
  server.requestTimeout = 5_000; server.headersTimeout = 5_000; server.keepAliveTimeout = 1_000; server.maxConnections = 10;
  await new Promise((accept, reject) => {
    server.once("error", reject);
    server.listen(8182, "127.0.0.1", () => { server.off("error", reject); accept(undefined); });
  });
  return { close: () => closeCatalogueFixture(server) };
}
