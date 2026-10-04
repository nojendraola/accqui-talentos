#!/usr/bin/env node
// SOURCE-ONLY operator adapter. CLI/default API is PLAN ONLY. No SDK auth,
// credential/file reads, provisioning, direct API writes or browser launch.
// Execution requires independently reviewed, in-memory owner dependencies.
// Never use a Playwright test reporter/trace/HAR/video/screenshot/storageState
// around this runner. No console/request/response handlers or fixture routing.
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { createPrivateBrowserIngress, validateServiceMetadata, WEB_ORIGIN, SERVICE_NAME } from "./club-private-browser-ingress.mjs";

export const PHASES = Object.freeze(["login-access", "club-refusal", "proof", "priced-spend", "club-honour", "spend-feedback"]);
export const TARGET = Object.freeze({ projectId: "accqui-rewards-staging", tenantId: "Accqui-Club-E2E-mcr54",
  origin: WEB_ORIGIN, service: SERVICE_NAME, sqlInstance: "accqui-club-e2e-20261001", database: "accqui",
  bucket: "accqui-rewards-staging-club-e2e-20261001", ceilingPoints: 1450, awardPoints: 200, spendPoints: 200 });
const API_SERVICE = "accqui-club-e2e-20261001";
const WEB_SOURCE = "882fdaa961fc5c2e57f4873e418b62de253f8283";
const GUARD_SOURCE = "a1cb971fa4a7764ee3e20072bba7523201319ac8";
const API_SOURCE = "f189a1e993c04c9f7630e7ef601f76997f6c6a8b";
const API_DIGEST = "9309059ec5f27c4cd46f58b916fbce50627608c02cc99b503eca8b4f032a4372";
const REGISTRY = "europe-west2-docker.pkg.dev/accqui-rewards-staging/accqui-rewards/";
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const SHA = /^[a-f0-9]{64}$/;
const SUBJECT = /^[A-Za-z0-9_-]{1,128}$/;
const ACTORS = ["renter", "otherMember", "business", "otherBusiness"];
const COUNTERS = ["awarded", "spent", "held", "balance", "evidence", "reservations", "activations", "honours", "reports"];
const BASELINES = {
  "login-access": [0, 0, 0, 0, 0, 0, 0, 0, 0],
  "club-refusal": [0, 0, 0, 0, 0, 0, 0, 0, 0],
  proof: [0, 0, 0, 0, 0, 0, 0, 0, 0],
  "priced-spend": [200, 0, 0, 200, 1, 0, 0, 0, 0],
  "club-honour": [200, 200, 0, 0, 1, 1, 0, 0, 0],
  "spend-feedback": [200, 200, 0, 0, 1, 1, 1, 1, 0],
};
const attempts = new Set(); // Process-local only; owner audit guards cross-process resumes.
const CODES = ["input_refused", "preflight_refused", "already_attempted", "operation_failed", "expectation_failed", "timeout", "cleanup_failed"];
export class HostedBrowserAcceptanceError extends Error {
  constructor(code = "operation_failed", phase = null) {
    super("Isolated hosted browser acceptance stopped.");
    this.name = "HostedBrowserAcceptanceError";
    this.code = CODES.includes(code) ? code : "operation_failed";
    this.phase = PHASES.includes(phase) ? phase : null;
    this.requiresReconciliation = true;
    this.cleanupFailed = false;
  }
}
const requireThat = (condition, code = "input_refused") => { if (!condition) throw new HostedBrowserAcceptanceError(code); };
function shape(value, required, optional = []) {
  requireThat(value && Object.getPrototypeOf(value) === Object.prototype
    && required.every((key) => Object.hasOwn(value, key))
    && Object.keys(value).every((key) => required.includes(key) || optional.includes(key)));
}
function uuid(value) { requireThat(typeof value === "string" && value.length === 36 && UUID.test(value)); }
function hash(value) { requireThat(typeof value === "string" && value.length === 64 && SHA.test(value)); }
function integer(value) { requireThat(Number.isSafeInteger(value) && value >= 0); }
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
const sha = (value) => createHash("sha256").update(value).digest("hex");
export const manifestDigest = (manifest) => sha(canonical(manifest));

/** Local contract checks, NOT independent provenance/approval verification. */
export function validateManifest(input, phase = "club-honour") {
  try {
    requireThat(PHASES.includes(phase));
    const accessOnly = ["login-access", "club-refusal"].includes(phase);
    const m = structuredClone(input);
    const positive = ["pool", "evidence", "summaryBefore"];
    shape(m, ["version", "runId", "target", "web", "api", "actors", "erasedSubjects", "fixtures", "approval", ...(accessOnly ? [] : positive)], accessOnly ? positive : []);
    requireThat(m.version === 1 && canonical(m.target) === canonical(TARGET)); uuid(m.runId);
    shape(m.web, ["name", "uri", "image", "sourceCommit", "ciSourceCommit", "ciPassed"]);
    validateServiceMetadata({ name: m.web.name, uri: m.web.uri });
    requireThat(m.web.sourceCommit === WEB_SOURCE && m.web.sourceCommit === m.web.ciSourceCommit && m.web.ciPassed === true
      && typeof m.web.image === "string" && m.web.image.startsWith(`${REGISTRY}accqui-club-web-e2e@sha256:`));
    hash(m.web.image.split("@sha256:")[1]);
    shape(m.api, ["name", "uri", "image", "sourceCommit"]);
    requireThat(m.api.name === `projects/${TARGET.projectId}/locations/europe-west2/services/${API_SERVICE}`
      && m.api.sourceCommit === API_SOURCE && m.api.image === `${REGISTRY}launch-lite-backend@sha256:${API_DIGEST}`);
    const api = new URL(m.api.uri);
    requireThat(api.origin === m.api.uri && api.protocol === "https:" && !api.port && !api.username && !api.password
      && (m.api.uri === `https://${API_SERVICE}-872601241637.europe-west2.run.app`
        || new RegExp(`^${API_SERVICE}-[a-z0-9]{6,32}-nw\\.a\\.run\\.app$`).test(api.hostname)));
    requireThat(Array.isArray(m.erasedSubjects) && m.erasedSubjects.length > 0 && m.erasedSubjects.length <= 10
      && m.erasedSubjects.every((subject) => typeof subject === "string" && SUBJECT.test(subject) && !/\s/.test(subject)));
    shape(m.actors, ACTORS);
    const subjects = [], members = [];
    for (const label of ACTORS) {
      const actor = m.actors[label];
      shape(actor, ["subject", "memberId", "retained", "active", "emailVerified", "partnerId", "role"]);
      requireThat(typeof actor.subject === "string" && SUBJECT.test(actor.subject) && !/\s/.test(actor.subject) && !m.erasedSubjects.includes(actor.subject)
        && actor.retained === true && actor.active === true && actor.emailVerified === true);
      subjects.push(actor.subject);
      if (label.endsWith("Business") || label === "business") {
        // Staff need no consumer account. Never bootstrap one as a test side effect.
        requireThat(actor.memberId === null); uuid(actor.partnerId); requireThat(["owner", "manager", "staff"].includes(actor.role));
      } else { uuid(actor.memberId); members.push(actor.memberId); requireThat(actor.partnerId === null && actor.role === "member"); }
    }
    requireThat(new Set(subjects).size === subjects.length && new Set(members).size === members.length);
    const fixtureIds = ["partnerId", "otherPartnerId", "locationId", "clubOfferId", "pricedOfferId"];
    const approvals = ["termsSha256", "fundingApprovalSha256"];
    shape(m.fixtures, [...fixtureIds, ...(accessOnly ? [] : approvals)], accessOnly ? approvals : []);
    for (const key of fixtureIds) uuid(m.fixtures[key]);
    requireThat(new Set(fixtureIds.map((key) => m.fixtures[key])).size === 5
      && m.actors.business.partnerId === m.fixtures.partnerId && m.actors.otherBusiness.partnerId === m.fixtures.otherPartnerId);
    for (const key of approvals) if (!accessOnly || Object.hasOwn(m.fixtures, key)) hash(m.fixtures[key]);
    shape(m.approval, ["runId", "renterSubject", "artifactSha256", "loginThenPositive", "maxNewAward", "maxSpend", "noTopUp", "restorePaused"]);
    requireThat(m.approval.runId === m.runId && m.approval.renterSubject === m.actors.renter.subject
      && m.approval.loginThenPositive === true && m.approval.maxNewAward === 200 && m.approval.maxSpend === 200
      && m.approval.noTopUp === true && m.approval.restorePaused === true); hash(m.approval.artifactSha256);
    // Login/refusal is independently executable before proof bytes, funding
    // manifest or metrics baseline are ready; it cannot enter a positive phase.
    if (accessOnly) return m;
    shape(m.pool, ["fundId", "allocatedPoints", "previouslyConsumedPoints", "availablePoints", "ceilingPoints"]); uuid(m.pool.fundId);
    for (const key of ["allocatedPoints", "previouslyConsumedPoints", "availablePoints", "ceilingPoints"]) integer(m.pool[key]);
    requireThat(m.pool.ceilingPoints === 1450 && m.pool.allocatedPoints <= 1450 && m.pool.availablePoints >= 200
      && m.pool.availablePoints <= m.pool.allocatedPoints && m.pool.previouslyConsumedPoints + 200 <= 1450);
    shape(m.evidence, ["sha256", "tenancyMonth", "paymentDate", "recipientName", "amountPence", "syntheticOnly", "notPreviouslySubmitted"]);
    hash(m.evidence.sha256);
    requireThat(/^\d{4}-(0[1-9]|1[0-2])$/.test(m.evidence.tenancyMonth) && /^\d{4}-\d{2}-\d{2}$/.test(m.evidence.paymentDate)
      && new Date(`${m.evidence.paymentDate}T12:00:00Z`).toISOString().slice(0, 10) === m.evidence.paymentDate
      && m.evidence.paymentDate.slice(0, 7) === m.evidence.tenancyMonth && m.evidence.amountPence === 20000
      && m.evidence.syntheticOnly === true && m.evidence.notPreviouslySubmitted === true
      && typeof m.evidence.recipientName === "string" && /^[A-Za-z0-9 .,'&()\-/]{2,160}$/.test(m.evidence.recipientName));
    shape(m.summaryBefore, ["activationCount", "honouredCount", "uniqueMembers", "repeatMembers", "declaredSpendCount", "spendBands", "renterAlreadyInPeriod"]);
    for (const key of ["activationCount", "honouredCount", "uniqueMembers", "repeatMembers", "declaredSpendCount"]) integer(m.summaryBefore[key]);
    requireThat(m.summaryBefore.renterAlreadyInPeriod === false);
    shape(m.summaryBefore.spendBands, ["under_10", "10_24", "25_49", "50_99", "100_plus"]);
    Object.values(m.summaryBefore.spendBands).forEach(integer);
    requireThat([m.summaryBefore.activationCount, m.summaryBefore.honouredCount, m.summaryBefore.uniqueMembers,
      m.summaryBefore.declaredSpendCount, m.summaryBefore.spendBands["10_24"]].every((count) => count < Number.MAX_SAFE_INTEGER));
    return m;
  } catch { throw new HostedBrowserAcceptanceError("input_refused"); }
}

export function plan() {
  return { version: 1, mode: "plan", target: TARGET, phases: PHASES, automaticExecution: false,
    browserLaunched: false, credentialReads: 0, networkCalls: 0, hostedAcceptance: false,
    missing: ["owner_provenance_and_state_audit", "same_key_activation_replay_not_exposed_by_ui",
      "wrong_partner_http_denial_not_exposed_by_ui", "expiry_capacity_referral_and_legacy_voucher_browser_cases",
      "account_closure_and_cloud_pause_restoration"], executionGate: { webSource: WEB_SOURCE, apiSource: API_SOURCE, guardSource: GUARD_SOURCE, guardCiRequired: true } };
}

async function bounded(operation, ms = 5_000) {
  const controller = new AbortController();
  let timer;
  try {
    return await Promise.race([Promise.resolve().then(() => operation(controller.signal)),
      new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new HostedBrowserAcceptanceError("timeout")); }, ms); })]);
  } finally { clearTimeout(timer); }
}

/** One phase per call. Owner independently audits before choosing the next.
 * preflightProvider is READ-ONLY and must independently bind the manifest to
 * observed images, CI receipts, exact retained actors (including the untouched,
 * unverified second consumer), approved pool/attestations and SQL counters for
 * THIS run/renter. Zero counters must include absence of historical writes that
 * could authorize a repeat; do not subtract unknown existing records. Login
 * needs no ready positive funding/proof manifest, but requires read-only fixtures.
 * These assertions are not invented/verified by this module.
 * Never rerun a failed committing phase: reconcile unknown outcomes first.
 */
export async function runHostedBrowserAcceptance(options = {}) {
  let phase = null;
  const sessions = [];
  let failed = null;
  let result;
  try {
    shape(options, [], ["mode", "phase", "manifest", "preflightProvider", "credentialProvider", "evidenceProvider",
      "createContext", "createCDPSession", "keylessTokenProvider", "now"]);
    if (options.mode === undefined || options.mode === "plan") return plan();
    requireThat(options.mode === "execute" && PHASES.includes(options.phase)); phase = options.phase;
    const m = validateManifest(options.manifest, phase);
    for (const key of ["preflightProvider", "credentialProvider", "createContext", "createCDPSession", "keylessTokenProvider"]) requireThat(typeof options[key] === "function");
    if (phase === "proof") requireThat(typeof options.evidenceProvider === "function");
    const now = options.now ?? Date.now; requireThat(typeof now === "function");
    const digest = manifestDigest(m);
    const attempt = `${m.runId}:${phase}`;
    requireThat(!attempts.has(attempt), "already_attempted"); attempts.add(attempt);
    const started = now(); integer(started);
    let checks = 0;
    const check = (condition) => { requireThat(condition, "expectation_failed"); checks++; };
    const operation = async (fn, timeout = 20_000) => {
      const timestamp = now();
      requireThat(Number.isSafeInteger(timestamp) && timestamp >= started && timestamp - started < 360_000, "timeout");
      const value = await bounded(fn, timeout);
      for (const session of sessions) session.assertHealthy();
      return value;
    };
    const audit = async (stage, counters) => {
      const proof = await operation((signal) => options.preflightProvider({ phase, stage, manifestSha256: digest, signal }), 5_000);
      shape(proof, ["phase", "stage", "manifestSha256", "checkedAt", "images", "actorBindingsVerified", "erasedActorsAbsent",
        "tenantEnabled", "privateIam", "isolatedSchemaOnly", "grantsPassed", "grantsFailed", "forceRlsVerified", "fundingAndFullTermsVerified",
        "noTopUp", "priorPhaseAccepted", "evidenceFreshApproved", "verifiedRent", "counters", "guardSourceCommit", "guardCiPassed", "declaredSpendBand", "runtimeFlags"]);
      shape(proof.images, ["web", "api"]); shape(proof.counters, COUNTERS);
      const flags = proof.runtimeFlags;
      shape(flags, ["apiWriteCapabilities", "partnerReadsEnabled", "manualRentEvidenceEnabled", "webRenterClubEnabled", "webRedemptionsEnabled", "webRentEvidenceEnabled"]);
      const caps = flags.apiWriteCapabilities;
      requireThat(Array.isArray(caps) && new Set(caps).size === caps.length
        && caps.every((cap) => ["rent", "renter-club", "redemptions", "partner-operations", "referral-attribution"].includes(cap))
        && flags.partnerReadsEnabled === true
        && ["manualRentEvidenceEnabled", "webRenterClubEnabled", "webRedemptionsEnabled", "webRentEvidenceEnabled"].every((key) => typeof flags[key] === "boolean"), "preflight_refused");
      // Approved policy parity keeps the manual processor feature enabled even
      // while paused. Authority is gated by rent capability + the web evidence
      // flag, not by changing that policy/feature pair for a login-only test.
      if (phase === "login-access") requireThat(caps.length === 0 && flags.manualRentEvidenceEnabled && !flags.webRenterClubEnabled
        && !flags.webRedemptionsEnabled && !flags.webRentEvidenceEnabled, "preflight_refused");
      else if (phase === "club-refusal") requireThat(caps.length === 1 && caps[0] === "renter-club" && flags.webRenterClubEnabled
        && flags.manualRentEvidenceEnabled && !flags.webRedemptionsEnabled && !flags.webRentEvidenceEnabled, "preflight_refused");
      else requireThat(caps.includes("renter-club") && flags.webRenterClubEnabled
        && (phase !== "proof" || (caps.includes("rent") && flags.manualRentEvidenceEnabled && flags.webRentEvidenceEnabled))
        && (phase !== "priced-spend" || (caps.includes("redemptions") && flags.webRedemptionsEnabled)), "preflight_refused");
      const age = now() - Date.parse(proof.checkedAt);
      requireThat(proof.phase === phase && proof.stage === stage && proof.manifestSha256 === digest
        && age >= 0 && age <= 60_000 && proof.images.web === m.web.image && proof.images.api === m.api.image
        && ["actorBindingsVerified", "erasedActorsAbsent", "tenantEnabled", "privateIam", "isolatedSchemaOnly", "forceRlsVerified",
          "noTopUp", "priorPhaseAccepted"].every((key) => proof[key] === true)
        && proof.fundingAndFullTermsVerified === (phase !== "login-access")
        && proof.guardSourceCommit === GUARD_SOURCE && proof.guardCiPassed === true
        && proof.declaredSpendBand === (counters[8] === 1 ? "10_24" : null)
        && proof.grantsPassed === 212 && proof.grantsFailed === 0 && proof.evidenceFreshApproved === (phase === "proof")
        && proof.verifiedRent === (!["login-access", "club-refusal"].includes(phase) && !(phase === "proof" && stage !== "after")), "preflight_refused");
      COUNTERS.forEach((key, index) => requireThat(proof.counters[key] === counters[index] && Number.isSafeInteger(proof.counters[key]), "preflight_refused"));
      checks++;
    };
    await audit("before", BASELINES[phase]);
    const role = (page, name, kind = "button") => page.getByRole(kind, { name, exact: true });
    const visible = (locator, timeout) => operation(() => locator.waitFor({ state: "visible", timeout: timeout ?? 20_000 }), timeout ?? 20_000);
    const click = (locator) => operation(() => locator.click({ timeout: 20_000 }));
    const submitAction = (page, locator) => operation(async () => {
      // Observe native completion, not a mocked response. RSC can return HTTP
      // 200 for a refused action: the actual UI state is checked separately.
      const path = new URL(page.url()).pathname;
      const pending = page.waitForResponse((r) => {
        const u = new URL(r.url());
        return u.origin === WEB_ORIGIN && u.pathname === path && r.request().method() === "POST";
      }, { timeout: 20_000 });
      const [response] = await Promise.all([pending, locator.click({ timeout: 20_000 })]);
      check([200, 303].includes(response.status()));
      const error = await response.finished(); check(error === null);
    });
    const goto = async (page, path, status = 200) => {
      requireThat(/^\/(?:app|partners\/portal|auth\/signin)(?:[/?]|$)/.test(path) && !path.includes("\\") && !path.includes("#"));
      const response = await operation(() => page.goto(`${WEB_ORIGIN}${path}`, { waitUntil: "domcontentloaded", timeout: 20_000 }));
      check(response && response.status() === status && new URL(page.url()).origin === WEB_ORIGIN);
      if (status === 200) check(new URL(page.url()).pathname === new URL(`${WEB_ORIGIN}${path}`).pathname);
    };
    const login = async (label, destination) => {
      const credentials = await operation((signal) => options.credentialProvider({ actor: label, subject: m.actors[label].subject, signal }), 5_000);
      shape(credentials, ["subject", "email", "password"]);
      requireThat(credentials.subject === m.actors[label].subject && typeof credentials.email === "string"
        && /^[A-Za-z0-9+_.-]+@example\.invalid$/.test(credentials.email)
        && typeof credentials.password === "string" && credentials.password.length >= 12 && credentials.password.length <= 200);
      const ingress = await createPrivateBrowserIngress({ mode: "bind", serviceMetadata: { name: m.web.name, uri: m.web.uri },
        createContext: options.createContext, createCDPSession: options.createCDPSession, keylessTokenProvider: options.keylessTokenProvider, now });
      sessions.push(ingress);
      const page = ingress.page;
      page.setDefaultTimeout(20_000); page.setDefaultNavigationTimeout(20_000);
      await goto(page, `/auth/signin?next=${encodeURIComponent(destination)}`);
      await operation(() => page.getByLabel("Email", { exact: true }).fill(credentials.email));
      await operation(() => page.getByLabel("Password", { exact: true }).fill(credentials.password));
      // Read the native response only in memory to bind genuine password login
      // to the exact approved UID/project/tenant. Never log response/token/body.
      const response = await operation(async () => {
        const pending = page.waitForResponse((r) => {
          const u = new URL(r.url());
          return u.origin === "https://identitytoolkit.googleapis.com" && u.pathname === "/v1/accounts:signInWithPassword" && r.request().method() === "POST";
        }, { timeout: 20_000 });
        const [native] = await Promise.all([pending, role(page, "Sign in").click({ timeout: 20_000 })]);
        return native;
      });
      check(response.status() === 200);
      const payload = await operation(() => response.json());
      requireThat(typeof payload.idToken === "string" && payload.idToken.length <= 16384
        && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(payload.idToken), "expectation_failed");
      const claims = JSON.parse(Buffer.from(payload.idToken.split(".")[1], "base64url").toString("utf8"));
      check(payload.localId === m.actors[label].subject && claims.sub === payload.localId && claims.aud === TARGET.projectId
        && claims.iss === `https://securetoken.google.com/${TARGET.projectId}` && claims.firebase?.tenant === TARGET.tenantId
        && claims.email_verified === true && Number.isSafeInteger(claims.exp) && claims.exp > now() / 1000 + 30);
      await operation(() => page.waitForURL((u) => u.origin === WEB_ORIGIN && u.pathname === destination.split("?")[0], { timeout: 20_000 }));
      const cookies = await operation(() => page.context().cookies(WEB_ORIGIN));
      check(cookies.some((cookie) => cookie.name === "__Host-accqui_rewards_identity_session" && cookie.secure && cookie.httpOnly && cookie.path === "/"));
      return page;
    };
    const membership = async (page, actor, points) => {
      await goto(page, "/app/account");
      await click(page.locator(".renter-club__card-details summary"));
      await visible(page.getByText(`AQ-${m.actors[actor].memberId}`, { exact: true }));
      check((await operation(() => page.locator(".renter-club__card-bottom strong").textContent()))?.trim() === String(points));
    };
    const businessScope = async (page, own, requested) => {
      await goto(page, `/partners/portal/validate?partner=${requested}`);
      await visible(role(page, "Validate reward", "heading"));
      const ids = await operation(() => page.locator('input[name="partnerId"]').evaluateAll((elements) => elements.map((element) => element.value)));
      check(ids.length > 0 && ids.every((id) => id === own));
      check(await operation(() => page.locator('input[type="file"]').count()) === 0);
    };
    const metrics = async (page, reported) => {
      await goto(page, `/partners/portal?partner=${m.fixtures.partnerId}`);
      const panel = page.locator('section[aria-labelledby="club-partner-title"]'); await visible(panel);
      const expected = [m.summaryBefore.activationCount + 1, m.summaryBefore.honouredCount + 1, m.summaryBefore.uniqueMembers + 1, m.summaryBefore.repeatMembers];
      const counts = await operation(() => panel.locator(".partner-metrics strong").allTextContents());
      check(canonical(counts.map((v) => v.trim())) === canonical(expected.map(String)));
      const bands = { under_10: "Under £10", "10_24": "£10–£24.99", "25_49": "£25–£49.99", "50_99": "£50–£99.99", "100_plus": "£100 or more" };
      const expectedBands = Object.entries(bands).map(([band, label]) => `${label}: ${m.summaryBefore.spendBands[band] + (band === "10_24" ? reported : 0)}`).join(" · ");
      await visible(panel.getByText(`${m.summaryBefore.declaredSpendCount + reported} optional spending reports · not verified sales. ${expectedBands}`, { exact: true }));
    };

    if (phase === "login-access" || phase === "club-refusal") {
      for (const actor of ["renter", "otherMember"]) {
        const page = await login(actor, "/app");
        if (phase === "club-refusal") await membership(page, actor, 0);
        else {
          await goto(page, "/app/account"); await visible(role(page, "Your Accqui Rewards account.", "heading"));
          check(await operation(() => page.locator(".renter-club__card-details summary").count()) === 0);
          await goto(page, "/app/activity");
          check((await operation(() => page.locator(".rewards-mini-balance strong").textContent()))?.trim() === "0 pts");
          await goto(page, "/app/rent"); check(await operation(() => role(page, "Submit rent evidence").count()) === 0);
          await goto(page, "/app/local-offers"); await visible(role(page, "Local offers are not open yet", "heading"));
        }
        await goto(page, "/partners/portal");
        await visible(page.getByText("No partner access has been assigned to this account.", { exact: false }));
        check(await operation(() => role(page, "Confirm benefit honoured").count()) === 0);
        if (phase === "club-refusal") {
          await goto(page, `/app/offer/${m.fixtures.clubOfferId}`);
          await visible(page.getByText("Verify your rent before redeeming any offer. Membership alone does not grant redemption access.", { exact: true }));
          check(await operation(() => role(page, "Redeem").count()) === 0);
          await goto(page, `/app/offer/${m.fixtures.pricedOfferId}`);
          // With priced web actions off, the actual page is paused BEFORE the
          // rent check. Test the rent gate on the untouched consumer only when
          // priced actions are enabled in the separately approved spend phase.
          await visible(page.getByText("Using points on rewards opens soon. Nothing is reserved yet.", { exact: true }));
          check(await operation(() => role(page, "Use 200 points").count()) === 0);
        }
      }
      for (const actor of ["business", "otherBusiness"]) {
        const page = await login(actor, "/partners/portal");
        await businessScope(page, m.actors[actor].partnerId, actor === "business" ? m.fixtures.otherPartnerId : m.fixtures.partnerId);
      }
      await audit("after", BASELINES[phase]);
    } else if (phase === "proof") {
      const page = await login("renter", "/app/rent");
      await visible(role(page, "Submit rent evidence", "heading"));
      const document = await operation((signal) => options.evidenceProvider({ sha256: m.evidence.sha256, signal }), 5_000);
      requireThat(Buffer.isBuffer(document) && document.length >= 5 && document.length <= 8 * 1024 * 1024
        && document.subarray(0, 5).toString() === "%PDF-" && sha(document) === m.evidence.sha256);
      const current = new Date(now());
      const previous = new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
      requireThat([previous, current.toISOString().slice(0, 7)].includes(m.evidence.tenancyMonth) && m.evidence.paymentDate <= current.toISOString().slice(0, 10));
      await click(page.getByText("Landlord", { exact: true })); await click(page.getByText("I paid it", { exact: true }));
      for (const [name, value] of [["Rent month", m.evidence.tenancyMonth], ["Payment date", m.evidence.paymentDate], ["Amount paid", "200.00"], ["Recipient name", m.evidence.recipientName]]) {
        await operation(() => page.getByLabel(name, { exact: true }).fill(value));
      }
      await operation(() => page.locator('input[type="file"]').setInputFiles({ name: "isolated-approved-rent.pdf", mimeType: "application/pdf", buffer: document }));
      await audit("before-submit", BASELINES[phase]);
      await click(role(page, "Submit rent evidence")); // ONE submission, never Try again.
      await visible(role(page, "200 points confirmed", "heading"), 110_000);
      await membership(page, "renter", 200);
      await audit("after", BASELINES["priced-spend"]);
    } else if (phase === "priced-spend") {
      const member = await login("renter", "/app/rewards");
      const business = await login("business", "/partners/portal");
      const unverified = await login("otherMember", "/app");
      await goto(unverified, `/app/offer/${m.fixtures.pricedOfferId}`);
      await visible(role(unverified, "Verify rent before redeeming", "heading"));
      check(await operation(() => role(unverified, "Use 200 points").count()) === 0);
      await goto(member, `/app/offer/${m.fixtures.pricedOfferId}`);
      await visible(role(member, "200 points", "heading"));
      await click(role(member, "Use 200 points")); await audit("before-reserve", BASELINES[phase]);
      await click(role(member, "Confirm and reserve"));
      await operation(() => member.waitForURL((u) => u.origin === WEB_ORIGIN && /^\/app\/vouchers\/[a-f0-9-]{36}$/.test(u.pathname), { timeout: 20_000 }));
      await audit("before-reveal", [200, 0, 200, 0, 1, 1, 0, 0, 0]);
      await click(role(member, "Show my code")); await visible(member.locator(".voucher-code strong"));
      const code = await operation(() => member.locator(".voucher-code strong").textContent());
      requireThat(typeof code === "string" && /^[A-Z0-9-]{8,64}$/.test(code), "expectation_failed");
      await businessScope(business, m.fixtures.partnerId, m.fixtures.partnerId);
      await operation(() => business.getByLabel("Business location", { exact: true }).selectOption(m.fixtures.locationId));
      await operation(() => business.getByLabel("Reward code", { exact: true }).fill(code));
      await audit("before-validate", [200, 0, 200, 0, 1, 1, 0, 0, 0]);
      await click(role(business, "Validate")); await visible(role(business, "Reward accepted", "heading"));
      await membership(member, "renter", 0);
      await audit("after", BASELINES["club-honour"]);
    } else if (phase === "club-honour") {
      const member = await login("renter", "/app/rewards");
      const business = await login("business", "/partners/portal");
      const other = await login("otherMember", "/app");
      const foreign = await login("otherBusiness", "/partners/portal");
      await membership(member, "renter", 0); await goto(member, "/app/rewards");
      const offer = member.locator(`a[href="/app/offer/${m.fixtures.clubOfferId}"]`); await visible(offer);
      // Three taps from the catalogue: open, Redeem, confirm. No QR/reveal.
      await click(offer); await visible(role(member, "Redeem"));
      const terms = await operation(() => member.locator(".renter-club__terms").textContent());
      check(typeof terms === "string" && sha(terms) === m.fixtures.termsSha256);
      await click(role(member, "Redeem")); await audit("before-activate", BASELINES[phase]);
      await click(role(member, "Staff are ready — confirm"));
      await operation(() => member.waitForURL((u) => u.origin === WEB_ORIGIN && /^\/app\/local-offers\/[a-f0-9-]{36}$/.test(u.pathname), { timeout: 20_000 }));
      await visible(member.locator(".renter-club__state"));
      check((await operation(() => member.locator(".renter-club__state").textContent()))?.trim() === "Live confirmation");
      const id = new URL(member.url()).pathname.split("/").at(-1); uuid(id);
      await businessScope(foreign, m.fixtures.otherPartnerId, m.fixtures.partnerId);
      check(await operation(() => foreign.locator(`input[name="redemptionId"][value="${id}"]`).count()) === 0);
      await goto(other, `/app/local-offers/${id}`, 404);
      check(await operation(() => other.locator(".renter-club__confirmation").count()) === 0);
      await businessScope(business, m.fixtures.partnerId, m.fixtures.partnerId);
      const form = business.locator("form").filter({ has: business.locator(`input[name="redemptionId"][value="${id}"]`) });
      await visible(form); await audit("before-honour", [200, 200, 0, 0, 1, 1, 1, 0, 0]);
      await click(form.getByRole("button", { name: "Confirm benefit honoured", exact: true }));
      await visible(business.getByText("Benefit recorded as honoured by your business. No payment was verified.", { exact: true }));
      await goto(member, `/app/local-offers/${id}`); await visible(member.getByText("Benefit honoured", { exact: true }));
      await goto(member, "/app/local-offers");
      check(await operation(() => member.locator(`a[href="/app/local-offers/${id}"]`).count()) === 1);
      await metrics(business, 0); await audit("after", BASELINES["spend-feedback"]);
    } else {
      const member = await login("renter", "/app/local-offers");
      const business = await login("business", "/partners/portal");
      // Owner asserts exactly one new activation for this retained actor. Match
      // the one honoured record through the genuine history, never arbitrary ID.
      const link = member.locator('section[aria-label="Local offer history"] a').filter({ hasText: "Honoured by business" });
      check(await operation(() => link.count()) === 1); await click(link);
      await visible(member.getByText("Benefit honoured", { exact: true }));
      await operation(() => member.getByLabel("Spending range", { exact: true }).selectOption("10_24"));
      await audit("before-report", BASELINES[phase]); await submitAction(member, role(member, "Save optional range"));
      await visible(member.getByText("Your declared range is saved.", { exact: true }));
      await audit("before-replay", [200, 200, 0, 0, 1, 1, 1, 1, 1]);
      await submitAction(member, role(member, "Save optional range")); // Explicit same-band replay, not a failure retry.
      await visible(member.getByText("Your declared range is saved.", { exact: true }));
      await operation(() => member.getByLabel("Spending range", { exact: true }).selectOption("25_49"));
      await audit("before-conflict", [200, 200, 0, 0, 1, 1, 1, 1, 1]);
      await submitAction(member, role(member, "Save optional range"));
      await visible(member.getByRole("alert").getByText("Your feedback wasn’t confirmed. Your offer activation is unchanged; you can try again later.", { exact: true }));
      // A failed action can clear client-local success state. Reload genuine
      // persisted feedback before checking its immutable, self-reported band.
      await goto(member, new URL(member.url()).pathname);
      check((await operation(() => member.locator(".renter-club__spend strong").textContent()))?.trim() === "£10–24");
      await metrics(business, 1); await membership(member, "renter", 0);
      await audit("after", [200, 200, 0, 0, 1, 1, 1, 1, 1]);
    }
    result = { version: 1, mode: "execute", phase, status: "passed", checks,
      newAwardPoints: phase === "proof" ? 200 : 0, spentPoints: phase === "priced-spend" ? 200 : 0,
      ownerAuditRequired: true, restorationVerified: false, missing: plan().missing };
  } catch (error) {
    failed = new HostedBrowserAcceptanceError(error instanceof HostedBrowserAcceptanceError ? error.code : "operation_failed", phase);
  } finally {
    const cleanup = await Promise.allSettled(sessions.map((session) => Promise.resolve().then(() => session.close())));
    // A cleanup refusal must not replace the original allowlisted phase code.
    // Unknown raw browser/SQL/auth failures have already been sanitized above.
    if (cleanup.some((entry) => entry.status === "rejected")) {
      failed ??= new HostedBrowserAcceptanceError("cleanup_failed", phase);
      failed.cleanupFailed = true; // Safe lifecycle signal; no raw cleanup detail.
    }
  }
  if (failed) throw failed;
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.slice(2).some((value) => value !== "--plan")) {
    process.stderr.write("Isolated hosted browser acceptance stopped.\n"); process.exitCode = 1;
  } else process.stdout.write(`${JSON.stringify(plan())}\n`);
}
