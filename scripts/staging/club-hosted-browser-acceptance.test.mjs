// Pure dependency contracts ONLY: these fakes never launch a browser, contact
// Google, read credentials or establish hosted/RLS/award acceptance.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { TARGET, PHASES, plan, validateManifest, manifestDigest, HostedBrowserAcceptanceError, runHostedBrowserAcceptance } from "./club-hosted-browser-acceptance.mjs";

const NOW = Date.UTC(2026, 9, 1, 12);
const WEB_SOURCE = "882fdaa961fc5c2e57f4873e418b62de253f8283";
const GUARD_SOURCE = "a1cb971fa4a7764ee3e20072bba7523201319ac8";
const API_SOURCE = "f189a1e993c04c9f7630e7ef601f76997f6c6a8b";
const API_DIGEST = "9309059ec5f27c4cd46f58b916fbce50627608c02cc99b503eca8b4f032a4372";
const REGISTRY = "europe-west2-docker.pkg.dev/accqui-rewards-staging/accqui-rewards/";
const TERMS = "TEST ONLY. One isolated synthetic benefit; staff check published conditions.";
const PDF = Buffer.from("%PDF-TEST_ONLY_SYNTHETIC_UNIT_BYTES_NOT_AN_ACTUAL_RENT_DOCUMENT");
const digest = (value) => createHash("sha256").update(value).digest("hex");
const COUNTERS = ["awarded", "spent", "held", "balance", "evidence", "reservations", "activations", "honours", "reports"];
const BASE = { "login-access": [0,0,0,0,0,0,0,0,0], proof: [0,0,0,0,0,0,0,0,0],
  "club-refusal": [0,0,0,0,0,0,0,0,0],
  "priced-spend": [200,0,0,200,1,0,0,0,0], "club-honour": [200,200,0,0,1,1,0,0,0], "spend-feedback": [200,200,0,0,1,1,1,1,0] };
function fixture(accessOnly = false) {
  const runId = randomUUID();
  const partnerId = randomUUID(), otherPartnerId = randomUUID();
  const actor = (subject, partnerId = null) => ({ subject, memberId: partnerId ? null : randomUUID(),
    retained: true, active: true, emailVerified: true, partnerId, role: partnerId ? "owner" : "member" });
  const m = { version: 1, runId, target: { ...TARGET },
    web: { name: `projects/${TARGET.projectId}/locations/europe-west2/services/${TARGET.service}`,
      uri: `https://${TARGET.service}-examplehash12-nw.a.run.app`, // EXAMPLE, not observed metadata.
      image: `${REGISTRY}accqui-club-web-e2e@sha256:${"b".repeat(64)}`, sourceCommit: WEB_SOURCE, ciSourceCommit: WEB_SOURCE, ciPassed: true },
    api: { name: `projects/${TARGET.projectId}/locations/europe-west2/services/accqui-club-e2e-20261001`,
      uri: "https://accqui-club-e2e-20261001-examplehash12-nw.a.run.app", image: `${REGISTRY}launch-lite-backend@sha256:${API_DIGEST}`, sourceCommit: API_SOURCE },
    actors: { renter: actor("TEST_ONLY_RENTER"), otherMember: actor("TEST_ONLY_OTHER_MEMBER"),
      business: actor("TEST_ONLY_BUSINESS", partnerId), otherBusiness: actor("TEST_ONLY_OTHER_BUSINESS", otherPartnerId) },
    erasedSubjects: ["TEST_ONLY_ERASED_NEVER_RECREATE"],
    fixtures: { partnerId, otherPartnerId, locationId: randomUUID(), clubOfferId: randomUUID(), pricedOfferId: randomUUID(), termsSha256: digest(TERMS), fundingApprovalSha256: "c".repeat(64) },
    approval: { runId, renterSubject: "TEST_ONLY_RENTER", artifactSha256: "d".repeat(64), loginThenPositive: true,
      maxNewAward: 200, maxSpend: 200, noTopUp: true, restorePaused: true },
    pool: { fundId: randomUUID(), allocatedPoints: 400, previouslyConsumedPoints: 200, availablePoints: 200, ceilingPoints: 1450 },
    evidence: { sha256: digest(PDF), tenancyMonth: "2026-09", paymentDate: "2026-09-30", recipientName: "TEST ONLY Synthetic Landlord",
      amountPence: 20000, syntheticOnly: true, notPreviouslySubmitted: true },
    summaryBefore: { activationCount: 1, honouredCount: 1, uniqueMembers: 1, repeatMembers: 0, declaredSpendCount: 1,
      spendBands: { under_10: 0, "10_24": 1, "25_49": 0, "50_99": 0, "100_plus": 0 }, renterAlreadyInPeriod: false } };
  if (accessOnly) {
    delete m.pool; delete m.evidence; delete m.summaryBefore;
    delete m.fixtures.termsSha256; delete m.fixtures.fundingApprovalSha256;
  }
  return m;
}
function safeError(code, cleanupFailed = false) {
  return (error) => {
    assert.ok(error instanceof HostedBrowserAcceptanceError);
    assert.equal(error.message, "Isolated hosted browser acceptance stopped.");
    if (code) assert.equal(error.code, code);
    assert.equal(error.cause, undefined);
    assert.equal(error.requiresReconciliation, true);
    assert.equal(error.cleanupFailed, cleanupFailed);
    assert.equal(JSON.stringify(error).includes("TEST_ONLY"), false);
    return true;
  };
}
const jwt = (claims, header = { alg: "RS256" }) => `${Buffer.from(JSON.stringify(header)).toString("base64url")}.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.TEST_ONLY_NO_REAL_SIGNATURE`;

// Stateful UI and SQL-audit doubles: assertions depend on actual clicked paths,
// not canned success receipts. Production imports no test dependency/mock.
function harness(phase = "login-access", patch = {}) {
  const m = fixture(["login-access", "club-refusal"].includes(phase));
  const counters = [...BASE[phase]], contexts = [], calls = [], audits = [], buttons = [];
  const state = { band: null, reserve: false, code: null, reportFailed: false, redemptionId: randomUUID(), voucherId: randomUUID() };
  const response = (url, payload, status = 200) => ({ url: () => url, status: () => status,
    request: () => ({ method: () => "POST" }), json: async () => payload, finished: async () => null });
  function loc(page, kind, selector, parent = null) {
    const q = { kind, selector, parent };
    const pathname = () => new URL(page.url()).pathname;
    const isPartner = () => page.actor === "business" || page.actor === "otherBusiness";
    const club = () => pathname().includes("/local-offers/");
    const offer = () => pathname().startsWith("/app/offer/");
    const visible = () => {
      if (kind === "role") {
        if (selector === "Sign in") return pathname() === "/auth/signin";
        if (selector === "Redeem") return offer() && counters[4] === 1;
        if (selector === "Use 200 points") return offer() && counters[4] === 1 && page.actor === "renter" && phase === "priced-spend";
        if (selector === "Confirm benefit honoured") return isPartner() && page.actor === "business" && counters[6] === 1 && counters[7] === 0;
        if (selector === "Submit rent evidence") return pathname() === "/app/rent" && phase === "proof";
        if (selector === "200 points confirmed") return counters[0] === 200 && counters[4] === 1;
        if (selector === "Verify rent before redeeming") return offer() && page.actor === "otherMember" && phase === "priced-spend";
        if (selector === "Validate reward") return isPartner() && pathname() === "/partners/portal/validate";
        if (selector === "200 points") return offer() && counters[0] === 200;
        if (selector === "Reward accepted") return counters[1] === 200;
        if (selector === "Save optional range") return club();
        if (selector === "alert") return state.reportFailed;
        return true;
      }
      if (kind === "text") {
        if (typeof selector === "string" && selector.startsWith("AQ-")) return selector === `AQ-${m.actors[page.actor]?.memberId}`;
        if (selector === "No partner access has been assigned to this account.") return !isPartner() && pathname() === "/partners/portal";
        if (selector === "Verify your rent before redeeming any offer. Membership alone does not grant redemption access.") return offer() && counters[4] === 0;
        if (selector === "Using points on rewards opens soon. Nothing is reserved yet.") return offer() && phase === "club-refusal";
        if (selector === "Benefit honoured") return club() && counters[7] === 1;
        if (selector === "Benefit recorded as honoured by your business. No payment was verified.") return isPartner() && counters[7] === 1;
        if (selector === "Your declared range is saved.") return state.band === "10_24" && !state.reportFailed;
        if (selector === "Your feedback wasn’t confirmed. Your offer activation is unchanged; you can try again later.") return state.reportFailed;
        if (typeof selector === "string" && selector.includes("optional spending reports")) {
          const b = m.summaryBefore;
          return selector === `${b.declaredSpendCount + counters[8]} optional spending reports · not verified sales. Under £10: 0 · £10–£24.99: ${b.spendBands["10_24"] + counters[8]} · £25–£49.99: 0 · £50–£99.99: 0 · £100 or more: 0`;
        }
        return true;
      }
      if (selector === 'input[type="file"]') return !isPartner() && pathname() === "/app/rent";
      if (selector === ".renter-club__card-details summary") return phase !== "login-access";
      if (selector === ".renter-club__confirmation") return club() && page.actor === "renter";
      if (selector.includes('input[name="redemptionId"]')) return page.actor === "business" && counters[6] === 1;
      if (selector.includes('a[href="/app/local-offers/')) return pathname() === "/app/local-offers" && counters[6] === 1;
      if (selector === 'section[aria-label="Local offer history"] a') return counters[7] === 1;
      if (selector === ".voucher-code strong") return state.code !== null;
      if (selector === ".renter-club__spend strong") return state.band !== null;
      return true;
    };
    return { q,
      locator: (s) => loc(page, "css", s, q), getByRole: (_r, o = {}) => loc(page, "role", o.name ?? _r, q), getByText: (s) => loc(page, "text", s, q),
      filter: () => loc(page, kind, selector, q),
      count: async () => Number(visible()), waitFor: async () => { assert.ok(visible(), `missing fake UI ${selector}`); },
      fill: async (value) => { page.fields[selector] = value; }, selectOption: async (value) => { page.fields[selector] = value; },
      setInputFiles: async (file) => { assert.equal(file.mimeType, "application/pdf"); assert.equal(digest(file.buffer), m.evidence.sha256); calls.push("upload-ui"); },
      evaluateAll: async (fn) => fn([{ value: m.actors[page.actor].partnerId }]),
      allTextContents: async () => { const b = m.summaryBefore; return [b.activationCount + counters[6], b.honouredCount + counters[7], b.uniqueMembers + counters[6], b.repeatMembers].map(String); },
      textContent: async () => {
        if (selector === ".renter-club__card-bottom strong") return String(page.actor === "renter" ? counters[3] : 0);
        if (selector === ".rewards-mini-balance strong") return "0 pts";
        if (selector === ".renter-club__terms") return TERMS;
        if (selector === ".renter-club__state") return counters[7] ? "Benefit honoured" : "Live confirmation";
        if (selector === ".voucher-code strong") return state.code;
        if (selector === ".renter-club__spend strong") return state.band === "10_24" ? "£10–24" : null;
        throw new Error("unexpected test text selector");
      },
      click: async () => {
        assert.ok(visible(), `unavailable fake button ${selector}`); buttons.push(selector);
        if (patch.clickFailure === selector) throw new Error("TEST_ONLY_PRIVATE_SQL_TOKEN_EMAIL");
        if (selector === "Sign in") {
          page.actor = Object.keys(m.actors).find((key) => page.fields.Email === `${key}@example.invalid`);
          const actor = m.actors[page.actor];
          const claims = { sub: actor.subject, aud: TARGET.projectId, iss: `https://securetoken.google.com/${TARGET.projectId}`,
            firebase: { tenant: TARGET.tenantId }, email_verified: true, exp: NOW / 1000 + 3600, ...patch.loginClaims };
          page.respond(response("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=TEST_ONLY_PUBLIC_KEY",
            { localId: actor.subject, idToken: jwt(claims) }));
          page.current = `${TARGET.origin}${decodeURIComponent(new URL(page.url()).searchParams.get("next"))}`;
        }
        if (selector === "Submit rent evidence") { counters[0] = 200; counters[3] = 200; counters[4] = 1; }
        if (selector === "Confirm and reserve") { counters[2] = 200; counters[3] = 0; counters[5] = 1; page.current = `${TARGET.origin}/app/vouchers/${state.voucherId}`; }
        if (selector === "Show my code") state.code = "ACQ-TEST-ONLY";
        if (selector === "Validate") { counters[1] = 200; counters[2] = 0; }
        if (selector.startsWith('a[href="/app/offer/')) page.current = `${TARGET.origin}/app/offer/${m.fixtures.clubOfferId}`;
        if (selector === "Staff are ready — confirm") { counters[6] = 1; page.current = `${TARGET.origin}/app/local-offers/${state.redemptionId}`; }
        if (selector === "Confirm benefit honoured") counters[7] = 1;
        if (selector === 'section[aria-label="Local offer history"] a') page.current = `${TARGET.origin}/app/local-offers/${state.redemptionId}`;
        if (selector === "Save optional range") {
          const band = page.fields["Spending range"];
          state.reportFailed = state.band !== null && state.band !== band;
          if (!state.reportFailed) { state.band = band; counters[8] = 1; }
          const native = response(page.url(), null);
          if (patch.actionFinished) native.finished = patch.actionFinished;
          page.respond(native);
        }
      } };
  }
  const options = { mode: "execute", phase, manifest: m, now: () => NOW,
    preflightProvider: async ({ stage, manifestSha256, signal }) => {
      assert.ok(signal instanceof AbortSignal); audits.push(stage);
      const proof = { phase, stage, manifestSha256, checkedAt: new Date(NOW).toISOString(), images: { web: m.web.image, api: m.api.image },
        actorBindingsVerified: true, erasedActorsAbsent: true, tenantEnabled: true, privateIam: true, isolatedSchemaOnly: true,
        grantsPassed: 212, grantsFailed: 0, forceRlsVerified: true, fundingAndFullTermsVerified: phase !== "login-access", noTopUp: true, priorPhaseAccepted: true,
        evidenceFreshApproved: phase === "proof", verifiedRent: !["login-access", "club-refusal"].includes(phase) && !(phase === "proof" && stage !== "after"),
        counters: Object.fromEntries(COUNTERS.map((key, i) => [key, counters[i]])),
        guardSourceCommit: GUARD_SOURCE, guardCiPassed: true, declaredSpendBand: state.band,
        runtimeFlags: { apiWriteCapabilities: phase === "login-access" ? [] : phase === "club-refusal" ? ["renter-club"] : ["renter-club", "rent", "redemptions"],
          partnerReadsEnabled: true, manualRentEvidenceEnabled: ["proof", "login-access", "club-refusal"].includes(phase), webRenterClubEnabled: phase !== "login-access",
          webRedemptionsEnabled: phase === "priced-spend", webRentEvidenceEnabled: phase === "proof" } };
      if (patch.audit) patch.audit(proof, stage);
      return proof;
    },
    credentialProvider: async ({ actor, subject, signal }) => { calls.push(`credentials:${actor}`); assert.ok(signal instanceof AbortSignal);
      return { subject, email: `${actor}@example.invalid`, password: "TEST_ONLY_NOT_A_REAL_PASSWORD", ...patch.credentials }; },
    evidenceProvider: async () => { calls.push("evidence-provider"); return patch.document ?? PDF; },
    keylessTokenProvider: async (audience) => { assert.equal(audience, m.web.uri); calls.push("keyless-provider");
      return jwt({ aud: audience, iss: "https://accounts.google.com", exp: NOW / 1000 + 3600 }); },
    createContext: async (config) => {
      assert.deepEqual(config, { baseURL: TARGET.origin, serviceWorkers: "block", acceptDownloads: false, viewport: { width: 390, height: 844 } });
      const context = new EventEmitter(), page = new EventEmitter(), cdp = new EventEmitter();
      context.closed = 0; context.pages = () => []; context.newPage = async () => page;
      context.close = async () => { context.closed++; if (patch.cleanupFailure) throw new Error("TEST_ONLY_PRIVATE_CLEANUP"); context.emit("close"); };
      context.cookies = async () => [{ name: "__Host-accqui_rewards_identity_session", secure: true, httpOnly: true, path: "/", ...patch.cookie }];
      page.fields = {}; page.current = `${TARGET.origin}/`; page.actor = null; page.context = () => context; page.url = () => page.current;
      page.setDefaultTimeout = page.setDefaultNavigationTimeout = () => {};
      page.getByLabel = (s) => loc(page, "label", s); page.getByRole = (r, o = {}) => loc(page, "role", o.name ?? r);
      page.getByText = (s) => loc(page, "text", s); page.locator = (s) => loc(page, "css", s);
      page.waitForURL = async (predicate) => { assert.ok(predicate(new URL(page.url()))); };
      let waiter;
      page.waitForResponse = (predicate) => new Promise((resolve) => { assert.equal(waiter, undefined); waiter = { predicate, resolve }; });
      page.respond = (r) => { assert.ok(waiter?.predicate(r)); waiter.resolve(r); waiter = undefined; };
      page.goto = async (url) => {
        // Exercise the real injected-CDP ingress wrapper on each fake hop.
        const requestId = randomUUID();
        await new Promise((resolve) => {
          page.continued = resolve;
          cdp.emit("Fetch.requestPaused", { requestId, request: { url, headers: { Cookie: "TEST_ONLY_NATIVE_COOKIE" } } });
        });
        page.current = url; calls.push(`navigate:${new URL(url).pathname}`);
        if (page.actor === "otherMember" && new URL(url).pathname.includes("/app/local-offers/")) return { status: () => 404 };
        return { status: () => 200 };
      };
      cdp.send = async (method, params) => {
        if (method === "Fetch.continueRequest") {
          assert.deepEqual(params.headers.map((entry) => entry.name), ["Cookie", "X-Serverless-Authorization"]);
          page.continued();
        }
        calls.push(method);
      };
      cdp.detach = async () => { calls.push("detach"); };
      page.cdp = cdp; contexts.push(context); return context;
    }, createCDPSession: async (page) => page.cdp };
  return { options, m, counters, contexts, calls, audits, buttons, state };
}

test("API and CLI default plan perform zero dependency/credential/browser work", async () => {
  const h = harness();
  assert.deepEqual(await runHostedBrowserAcceptance({ ...h.options, mode: undefined }), plan());
  assert.deepEqual(await runHostedBrowserAcceptance(), plan());
  assert.deepEqual(h.calls, []); assert.deepEqual(h.audits, []);
  assert.equal(h.contexts.length, 0); assert.equal(plan().hostedAcceptance, false);
  const filename = fileURLToPath(new URL("./club-hosted-browser-acceptance.mjs", import.meta.url));
  assert.deepEqual(JSON.parse(execFileSync(process.execPath, [filename, "--plan"], { encoding: "utf8" })), plan());
  const rejected = spawnSync(process.execPath, [filename, "--execute", "TEST_ONLY_PRIVATE"], { encoding: "utf8" });
  assert.equal(rejected.status, 1); assert.equal(rejected.stdout, "");
  assert.equal(rejected.stderr, "Isolated hosted browser acceptance stopped.\n");
});
test("login manifest needs no proof document/provider, funding manifest or summary baseline", () => {
  const m = fixture(true);
  assert.deepEqual(validateManifest(m, "login-access"), m);
  assert.throws(() => validateManifest(m, "proof"), safeError("input_refused"));
});
test("immutable manifest is snapshotted and digest canonicalizes object key order", () => {
  const m = fixture(); const copy = validateManifest(m); m.actors.renter.subject = "changed";
  assert.notEqual(m.actors.renter.subject, copy.actors.renter.subject);
  const reordered = Object.fromEntries(Object.entries(copy).reverse());
  assert.equal(manifestDigest(reordered), manifestDigest(copy));
  assert.notEqual(manifestDigest(m), manifestDigest(copy));
});
for (const [name, change] of [
  ["target project", m => { m.target.projectId = "production"; }], ["target port", m => { m.target.origin += ":8443"; }],
  ["tenant", m => { m.target.tenantId = "shared"; }], ["API instance", m => { m.target.sqlInstance = "shared"; }],
  ["web source", m => { m.web.sourceCommit = "a".repeat(40); m.web.ciSourceCommit = m.web.sourceCommit; }],
  ["web CI", m => { m.web.ciPassed = false; }], ["web mutable image", m => { m.web.image = `${REGISTRY}accqui-club-web-e2e:latest`; }],
  ["web metadata lookalike", m => { m.web.uri += ".evil.test"; }], ["web tag", m => { m.web.uri = m.web.uri.replace("https://", "https://tag---"); }],
  ["API source/digest drift", m => { m.api.sourceCommit = "a".repeat(40); }], ["API mutable image", m => { m.api.image = `${REGISTRY}launch-lite-backend:latest`; }],
  ["API port", m => { m.api.uri += ":8443"; }], ["API shared origin", m => { m.api.uri = "https://accqui-rewards-api-staging.example.run.app"; }],
  ["erased actor", m => { m.erasedSubjects.push(m.actors.renter.subject); }], ["inactive actor", m => { m.actors.renter.active = false; }],
  ["unverified email", m => { m.actors.renter.emailVerified = false; }], ["duplicate actor", m => { m.actors.otherMember.subject = m.actors.renter.subject; }],
  ["business consumer bootstrap", m => { m.actors.business.memberId = randomUUID(); }], ["business role drift", m => { m.actors.business.role = "business"; }],
  ["wrong partner fixture", m => { m.fixtures.partnerId = m.fixtures.otherPartnerId; }], ["duplicate offer IDs", m => { m.fixtures.clubOfferId = m.fixtures.pricedOfferId; }],
  ["award exceeds approval", m => { m.approval.maxNewAward = 201; }], ["top-up", m => { m.approval.noTopUp = false; }],
  ["wrong approved renter", m => { m.approval.renterSubject = m.actors.otherMember.subject; }], ["restore omitted", m => { m.approval.restorePaused = false; }],
  ["insufficient pool", m => { m.pool.availablePoints = 199; }], ["aggregate exceeds ceiling", m => { m.pool.previouslyConsumedPoints = 1251; }],
  ["unsafe count", m => { m.pool.allocatedPoints = Number.MAX_SAFE_INTEGER + 1; }], ["amount changes", m => { m.evidence.amountPence = 20100; }],
  ["reused evidence", m => { m.evidence.notPreviouslySubmitted = false; }], ["impossible date", m => { m.evidence.paymentDate = "2026-09-31"; }],
  ["wrong month", m => { m.evidence.paymentDate = "2026-10-01"; }], ["real evidence", m => { m.evidence.syntheticOnly = false; }],
  ["already in period", m => { m.summaryBefore.renterAlreadyInPeriod = true; }], ["count increment overflow", m => { m.summaryBefore.activationCount = Number.MAX_SAFE_INTEGER; }],
  ["unknown override", m => { m.force = true; }],
  ["newline hash", m => { m.approval.artifactSha256 += "\n"; }],
  ["newline UID", m => { m.actors.renter.subject += "\n"; }],
]) test(`manifest refuses ${name} before any browser or credential I/O`, async () => {
  const h = harness("proof"); change(h.m);
  await assert.rejects(runHostedBrowserAcceptance(h.options), safeError("input_refused"));
  assert.equal(h.contexts.length, 0); assert.deepEqual(h.calls, []);
});
for (const [name, change] of [
  ["guard CI pending", p => { p.guardCiPassed = false; }], ["wrong guard source", p => { p.guardSourceCommit = "a".repeat(40); }],
  ["disabled tenant", p => { p.tenantEnabled = false; }], ["public IAM", p => { p.privateIam = false; }],
  ["erased actor reappears", p => { p.erasedActorsAbsent = false; }], ["wrong image", p => { p.images.api = "latest"; }],
  ["stale audit", p => { p.checkedAt = new Date(NOW - 60001).toISOString(); }], ["future audit", p => { p.checkedAt = new Date(NOW + 1).toISOString(); }],
  ["unbound manifest", p => { p.manifestSha256 = "a".repeat(64); }], ["partial grants", p => { p.grantsPassed = 211; }],
  ["RLS unverified", p => { p.forceRlsVerified = false; }], ["prior phase missing", p => { p.priorPhaseAccepted = false; }],
  ["prior evidence", p => { p.counters.evidence = 1; }], ["prior award", p => { p.counters.awarded = 200; }],
  ["raw extra detail", p => { p.raw = "TEST_ONLY_PRIVATE_TOKEN"; }],
]) test(`preflight refuses ${name} before credentials/context`, async () => {
  const h = harness("login-access", { audit: change });
  await assert.rejects(runHostedBrowserAcceptance(h.options), safeError());
  assert.equal(h.contexts.length, 0); assert.deepEqual(h.calls, []);
});

test("dark login/access binds four retained actors and own-business fallback with every write off", async () => {
  const h = harness(); delete h.options.evidenceProvider;
  const receipt = await runHostedBrowserAcceptance(h.options);
  assert.equal(receipt.status, "passed"); assert.deepEqual(h.audits, ["before", "after"]);
  assert.deepEqual(h.counters, BASE["login-access"]); assert.equal(h.contexts.length, 4);
  assert.ok(h.contexts.every(c => c.closed === 1));
  assert.equal(h.buttons.filter(v => v === "Sign in").length, 4);
  assert.equal(h.buttons.some(v => /Submit|confirm|reserve|Validate|Save/.test(v)), false);
  assert.equal(receipt.newAwardPoints, 0); assert.equal(receipt.spentPoints, 0);
  assert.equal(receipt.restorationVerified, false);
  for (const value of [h.m.actors.renter.subject, "TEST_ONLY", h.m.web.uri]) assert.equal(JSON.stringify(receipt).includes(value), false);
});
test("club-refusal independently gates unverified standard/priced offers without proof or full capabilities", async () => {
  const h = harness("club-refusal"); delete h.options.evidenceProvider;
  const result = await runHostedBrowserAcceptance(h.options);
  assert.equal(result.status, "passed"); assert.deepEqual(h.counters, BASE["club-refusal"]);
  assert.equal(h.contexts.length, 4); assert.ok(h.contexts.every(c => c.closed === 1));
  assert.equal(h.buttons.includes("Redeem"), false); assert.equal(h.buttons.includes("Use 200 points"), false);
});
test("dark login refuses club capability or writes, club-refusal refuses rent/priced capability", async () => {
  for (const [phase, change] of [
    ["login-access", f => { f.apiWriteCapabilities = ["renter-club"]; }],
    ["login-access", f => { f.webRenterClubEnabled = true; }],
    ["login-access", f => { f.manualRentEvidenceEnabled = false; }],
    ["login-access", f => { f.partnerReadsEnabled = false; }],
    ["club-refusal", f => { f.apiWriteCapabilities.push("rent"); }],
    ["club-refusal", f => { f.manualRentEvidenceEnabled = false; }],
    ["club-refusal", f => { f.webRedemptionsEnabled = true; }],
    ["login-access", f => { f.webRentEvidenceEnabled = true; }],
    ["club-refusal", f => { f.webRentEvidenceEnabled = true; }],
  ]) {
    const h = harness(phase, { audit: p => change(p.runtimeFlags) });
    await assert.rejects(runHostedBrowserAcceptance(h.options), safeError("preflight_refused"));
    assert.equal(h.contexts.length, 0); assert.deepEqual(h.calls, []);
  }
});
for (const claims of [{ aud: "production" }, { firebase: { tenant: "shared" } }, { sub: "TEST_ONLY_OTHER_MEMBER" }, { exp: NOW / 1000 }, { email_verified: false }]) {
  test("native login claims mismatch is sanitized, closes context and makes no test writes", async () => {
    const h = harness("login-access", { loginClaims: claims });
    await assert.rejects(runHostedBrowserAcceptance(h.options), safeError("expectation_failed"));
    assert.equal(h.contexts.length, 1); assert.equal(h.contexts[0].closed, 1); assert.deepEqual(h.counters, BASE["login-access"]);
  });
}
test("login fails closed on missing secure session cookie", async () => {
  const h = harness("login-access", { cookie: { secure: false } });
  await assert.rejects(runHostedBrowserAcceptance(h.options), safeError("expectation_failed"));
  assert.equal(h.contexts[0].closed, 1);
});
test("credentials are exact retained subject/synthetic domain, unknown provider errors never escape", async () => {
  for (const credentials of [{ subject: "TEST_ONLY_ERASED_NEVER_RECREATE" }, { email: "real@example.com" }, { password: "short" }, { token: "TEST_ONLY" }]) {
    const h = harness("login-access", { credentials });
    await assert.rejects(runHostedBrowserAcceptance(h.options), safeError("input_refused")); assert.equal(h.contexts.length, 0);
  }
  const h = harness(); h.options.credentialProvider = async () => { throw new Error("TEST_ONLY_EMAIL_SQL_TOKEN"); };
  await assert.rejects(runHostedBrowserAcceptance(h.options), safeError("operation_failed"));
});
test("proof submits one hash-approved UI PDF for £200, awards exactly 200, no blind retry", async () => {
  const h = harness("proof"); const receipt = await runHostedBrowserAcceptance(h.options);
  assert.equal(receipt.newAwardPoints, 200); assert.deepEqual(h.counters, BASE["priced-spend"]);
  assert.deepEqual(h.audits, ["before", "before-submit", "after"]);
  assert.equal(h.buttons.filter(b => b === "Submit rent evidence").length, 1);
  assert.ok(h.contexts.every(c => c.closed === 1));
  await assert.rejects(runHostedBrowserAcceptance(h.options), safeError("already_attempted"));
  assert.equal(h.buttons.filter(b => b === "Submit rent evidence").length, 1);
});
test("document hash mismatch, stale month and failed pre-submit audit never click Submit", async () => {
  for (const patch of [{ document: Buffer.from("%PDF-OTHER_TEST") }, { audit: (p, s) => { if (s === "before-submit") p.evidenceFreshApproved = false; } }, {}]) {
    const h = harness("proof", patch);
    if (Object.keys(patch).length === 0) { h.m.evidence.tenancyMonth = "2026-08"; h.m.evidence.paymentDate = "2026-08-31"; }
    await assert.rejects(runHostedBrowserAcceptance(h.options), safeError());
    assert.equal(h.buttons.includes("Submit rent evidence"), false); assert.deepEqual(h.counters, BASE.proof);
    assert.ok(h.contexts.every(c => c.closed === 1));
  }
});
test("priced UI reserves once, reveals once and own-business validates 200; balance/held end zero", async () => {
  const h = harness("priced-spend"); const receipt = await runHostedBrowserAcceptance(h.options);
  assert.equal(receipt.spentPoints, 200); assert.deepEqual(h.counters, BASE["club-honour"]);
  for (const button of ["Confirm and reserve", "Show my code", "Validate"]) assert.equal(h.buttons.filter(b => b === button).length, 1);
  assert.deepEqual(h.audits, ["before", "before-reserve", "before-reveal", "before-validate", "after"]);
  assert.equal(JSON.stringify(receipt).includes(h.state.code), false);
});
test("unknown outcome after reserve is not retried/revealed; stop and reconcile retained hold", async () => {
  const h = harness("priced-spend", { audit: (p, s) => { if (s === "before-reveal") p.counters.held = 0; } });
  await assert.rejects(runHostedBrowserAcceptance(h.options), safeError("preflight_refused"));
  assert.equal(h.buttons.filter(b => b === "Confirm and reserve").length, 1); assert.equal(h.buttons.includes("Show my code"), false);
  assert.deepEqual(h.counters, [200,0,200,0,1,1,0,0,0]);
  await assert.rejects(runHostedBrowserAcceptance(h.options), safeError("already_attempted"));
});
test("standard offer is exactly three taps, at zero balance; cross-member/partner isolation then single honour", async () => {
  const h = harness("club-honour"); const receipt = await runHostedBrowserAcceptance(h.options);
  assert.equal(receipt.newAwardPoints, 0); assert.equal(receipt.spentPoints, 0);
  assert.deepEqual(h.counters, BASE["spend-feedback"]);
  const buttons = h.buttons.filter(b => b.startsWith('a[href="/app/offer/') || ["Redeem", "Staff are ready — confirm"].includes(b));
  assert.equal(buttons.length, 3);
  assert.equal(h.buttons.filter(b => b === "Confirm benefit honoured").length, 1);
  assert.equal(h.buttons.includes("Show my code"), false);
  assert.ok(h.calls.includes(`navigate:/app/local-offers/${h.state.redemptionId}`));
  assert.deepEqual(h.audits, ["before", "before-activate", "before-honour", "after"]);
  assert.ok(h.contexts.every(c => c.closed === 1));
});
test("terms drift prevents activation; audit refusal prevents honour without another activation", async () => {
  const h = harness("club-honour"); h.m.fixtures.termsSha256 = "e".repeat(64);
  await assert.rejects(runHostedBrowserAcceptance(h.options), safeError("expectation_failed"));
  assert.equal(h.buttons.includes("Staff are ready — confirm"), false);
  const h2 = harness("club-honour", { audit: (p, s) => { if (s === "before-honour") p.verifiedRent = false; } });
  await assert.rejects(runHostedBrowserAcceptance(h2.options), safeError("preflight_refused"));
  assert.equal(h2.counters[6], 1); assert.equal(h2.counters[7], 0); assert.equal(h2.buttons.includes("Confirm benefit honoured"), false);
});
test("optional self-reported band replay/conflict uses three native actions, metrics count one and ledger invariant", async () => {
  const h = harness("spend-feedback"); const receipt = await runHostedBrowserAcceptance(h.options);
  assert.equal(receipt.status, "passed"); assert.deepEqual(h.counters, [200,200,0,0,1,1,1,1,1]);
  assert.equal(h.state.band, "10_24"); assert.equal(h.buttons.filter(b => b === "Save optional range").length, 3);
  assert.deepEqual(h.audits, ["before", "before-report", "before-replay", "before-conflict", "after"]);
});
test("native failed action response completion stops replay even when previous success text is visible", async () => {
  const h = harness("spend-feedback", { actionFinished: async () => new Error("TEST_ONLY_PRIVATE_NETWORK") });
  await assert.rejects(runHostedBrowserAcceptance(h.options), safeError("expectation_failed"));
  assert.equal(h.buttons.filter(b => b === "Save optional range").length, 1);
  assert.equal(h.state.band, "10_24");
});
test("post-phase audit failure is unknown outcome: one submit, never auto resume", async () => {
  const h = harness("proof", { audit: (p, s) => { if (s === "after") p.counters.awarded = 201; } });
  await assert.rejects(runHostedBrowserAcceptance(h.options), safeError("preflight_refused"));
  assert.equal(h.buttons.filter(b => b === "Submit rent evidence").length, 1);
  await assert.rejects(runHostedBrowserAcceptance(h.options), safeError("already_attempted"));
});
test("unknown browser/cleanup failures are sanitized and all created contexts closed", async () => {
  for (const patch of [{ clickFailure: "Sign in" }, { cleanupFailure: true }]) {
    const h = harness("login-access", patch);
    await assert.rejects(runHostedBrowserAcceptance(h.options), safeError(patch.cleanupFailure ? "cleanup_failed" : "operation_failed", Boolean(patch.cleanupFailure)));
    assert.ok(h.contexts.every(c => c.closed === 1));
  }
});
test("phase failure retains its allowlisted code when cleanup also fails", async () => {
  for (const patch of [
    { loginClaims: { email_verified: false }, cleanupFailure: true },
    { clickFailure: "Sign in", cleanupFailure: true },
    { audit: (p, stage) => { if (stage === "after") p.counters.balance = 1; }, cleanupFailure: true },
  ]) {
    const h = harness("login-access", patch);
    const code = patch.loginClaims ? "expectation_failed" : patch.clickFailure ? "operation_failed" : "preflight_refused";
    await assert.rejects(runHostedBrowserAcceptance(h.options), (error) => {
      safeError(code, true)(error);
      assert.deepEqual(JSON.parse(JSON.stringify(error)), { name: "HostedBrowserAcceptanceError", code,
        phase: "login-access", requiresReconciliation: true, cleanupFailed: true });
      return true;
    });
    assert.ok(h.contexts.every(c => c.closed === 1));
    await assert.rejects(runHostedBrowserAcceptance(h.options), safeError("already_attempted"));
  }
});
test("unknown browser recording/bypass options and missing real factories refused", async () => {
  for (const patch of [{ screenshot: false }, { storageState: {} }, { skipAudit: true }, { retries: 1 }, { phase: "all" }, { createContext: null }, { mode: "live" }]) {
    const h = harness(); await assert.rejects(runHostedBrowserAcceptance({ ...h.options, ...patch }), safeError("input_refused"));
    assert.equal(h.contexts.length, 0);
  }
});
test("five-second preflight timeout refuses before credentials or context, without retry", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = harness(); let calls = 0, signal;
  h.options.preflightProvider = async (input) => { calls++; signal = input.signal; return new Promise(() => {}); };
  const pending = assert.rejects(runHostedBrowserAcceptance(h.options), safeError("timeout"));
  await Promise.resolve(); await Promise.resolve();
  t.mock.timers.tick(5001); await pending;
  assert.equal(calls, 1); assert.equal(signal.aborted, true); assert.equal(h.contexts.length, 0);
  assert.deepEqual(h.calls, []);
});
test("concurrent same-phase call refuses while first awaits credentials; one actual UI submission", async () => {
  const h = harness("proof");
  let release, announce;
  const entered = new Promise(resolve => { announce = resolve; });
  const credentials = h.options.credentialProvider;
  h.options.credentialProvider = async input => { announce(); await new Promise(resolve => { release = resolve; }); return credentials(input); };
  const first = runHostedBrowserAcceptance(h.options); await entered;
  await assert.rejects(runHostedBrowserAcceptance(h.options), safeError("already_attempted"));
  release(); assert.equal((await first).status, "passed");
  assert.equal(h.buttons.filter(b => b === "Submit rent evidence").length, 1);
});
test("runtime imports only accepted ingress + pure Node; no direct transport/write/logging/artifact escape", () => {
  const source = readFileSync(new URL("./club-hosted-browser-acceptance.mjs", import.meta.url), "utf8");
  for (const forbidden of [/\bfetch\s*\(/, /\bconsole\./, /\.(?:route|fulfill|screenshot|storageState|addInitScript|evaluate)\s*\(/,
    /\b(?:readFile|writeFile|execFile|spawn|chromium)\b/, /page\.request/, /\.tracing\./, /\b(?:require|import)\s*\(/]) assert.equal(forbidden.test(source), false);
  // Parse module specifiers, not the word firebase in a genuine JWT claim.
  assert.deepEqual([...source.matchAll(/\bfrom\s+"([^"]+)"/g)].map(match => match[1]), ["node:crypto", "node:url", "./club-private-browser-ingress.mjs"]);
  assert.deepEqual(PHASES, ["login-access", "club-refusal", "proof", "priced-spend", "club-honour", "spend-feedback"]);
  assert.ok(plan().missing.includes("same_key_activation_replay_not_exposed_by_ui"));
  assert.ok(plan().missing.includes("account_closure_and_cloud_pause_restoration"));
});
