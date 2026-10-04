import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(new URL("../../package.json", import.meta.url));
const { load } = require("js-yaml"); // Existing ESLint dependency; no installation.
const KEY = "NEXT_SERVER_ACTIONS_ENCRYPTION_KEY";
const SECRET = `id=next_server_actions_key,env=${KEY}`;
const MOUNT = `--mount=type=secret,${SECRET},required=true`;
const CANARY = "synthetic-private-transport-canary-not-a-credential";
const read = path => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const dockerfile = read("Dockerfile");

// Reviewed non-transport meaning at 9acd23b. Only the private ARG/ENV,
// secret CLI transport, empty-secret guard and BuildKit opt-in are excluded.
// This pins all remaining products, flags, numeric version gates, secret
// references, service accounts, assertion steps and image destinations.
const baselines = {
  "infra/gcp/cloudbuild-web.yaml": "b6dd1e3bebd1e15f220fb6193705ee13dfdad1b0dcc0b4c3d031caf123b6addd",
  "infra/gcp/cloudbuild-careers-web-staging.yaml": "78b869c89c2a1838f043caaee3bb77c63729789e43eda3cc770a268cea5d4266",
  "infra/gcp/cloudbuild-rewards-web-staging.yaml": "58994ac2f16174c04d0dd0cba55af4bb1272c5256d20a505c854deb2adc830c5",
  "infra/gcp/cloudbuild-rewards-web-production.yaml": "0567ed1e0321eb2bfa373d37fc4c55fa83b9d3d887d20e45292cb9e1492173e6",
  "infra/gcp/cloudbuild-club-isolated-web.yaml": "2df48f3a6f552902cfd3f49a2c1737c1ba4c5f3e5701d0135276aea6839ff491",
};
const guard = /^\s*test -n "\$\$\{NEXT_SERVER_ACTIONS_ENCRYPTION_KEY(?::-)?\}"\s*$/;
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  }
  return value;
}
function digest(value) {
  return createHash("sha256").update(JSON.stringify(stable(value))).digest("hex");
}
function instructions(source) {
  return source.split("\n").filter(line => !/^\s*#/.test(line)).join("\n")
    .replace(/\\\s*\n\s*/g, " ").split("\n").map(line => line.trim()).filter(Boolean);
}
function dockerMeaning(source) {
  return instructions(source).filter(line => !/^ARG NEXT_SERVER_ACTIONS_ENCRYPTION_KEY(?:\s|=|$)/.test(line))
    .map(line => line.replace(/NEXT_SERVER_ACTIONS_ENCRYPTION_KEY=\$\{NEXT_SERVER_ACTIONS_ENCRYPTION_KEY\}\s*/g, "")
      .replace(`${MOUNT} `, "").replace(`test -n "$${KEY}" && `, "")
      .replace(/\s+/g, " ").trim());
}
function configMeaning(source) {
  const config = load(source);
  for (const step of config.steps) {
    if (step.env) {
      step.env = step.env.filter(value => value !== "DOCKER_BUILDKIT=1");
      if (!step.env.length) delete step.env;
    }
    if (step.entrypoint === "bash") {
      step.args = step.args.map(arg => typeof arg === "string" ? arg.split("\n")
        .filter(line => !line.includes(`--build-arg ${KEY}=`)
          && !line.includes(`--secret ${SECRET}`) && !guard.test(line))
        .map(line => line.trim()).filter(Boolean).join("\n") : arg);
    }
  }
  return config;
}
function buildStep(config) {
  const builds = config.steps.filter(step => step.entrypoint === "bash"
    && step.args?.some(arg => typeof arg === "string" && /\bdocker build\b/.test(arg)));
  assert.equal(builds.length, 1, "exactly one Docker build step is expected");
  return builds[0];
}
function verifyDocker(source) {
  assert.equal(source.split("\n")[0].trim(), "# syntax=docker/dockerfile:1.10");
  const lines = instructions(source);
  assert.equal(lines.some(line => /^(ARG|ENV)\s/i.test(line) && line.includes(KEY)), false,
    "the private key must not be Docker ARG or persistent ENV");
  const privateInstructions = lines.filter(line => line.includes(KEY));
  assert.equal(privateInstructions.length, 1, "the private key belongs to only one build RUN");
  assert.equal(privateInstructions[0].replace(/\s+/g, " "),
    `RUN ${MOUNT} test -n "$${KEY}" && npm run build -- --webpack`);
  let stage;
  for (const line of lines) {
    if (/^FROM\s/i.test(line)) stage = line.match(/\bAS\s+(\S+)$/i)?.[1];
    if (line.includes(KEY)) assert.equal(stage, "builder", "the secret is available only in the builder stage");
  }
}
function verifyTransport(config) {
  const build = buildStep(config);
  assert.deepEqual(build.env, ["DOCKER_BUILDKIT=1"], "BuildKit must be explicitly enabled only for the build");
  assert.equal(config.steps.filter(step => step.env?.includes("DOCKER_BUILDKIT=1")).length, 1);
  assert.equal(build.secretEnv.filter(name => name === KEY).length, 1);
  assert.equal(config.steps.filter(step => step.secretEnv?.includes(KEY)).length, 1);
  const script = build.args.at(-1);
  assert.equal(script.split("\n").filter(line => guard.test(line)).length, 1, "require a silent non-empty secret check");
  assert.equal(script.search(/test -n /) < script.search(/docker build/), true, "the secret check precedes Docker");
  assert.equal(script.includes(`--secret ${SECRET}`), true);
  assert.equal(/--build-arg\s+NEXT_SERVER_ACTIONS_ENCRYPTION_KEY\b/.test(script), false);
  assert.equal(script.includes(`\$\$${KEY}`), false, "private values must not be interpolated into CLI arguments");
  assert.equal(/\b(?:echo|printf|printenv|tee)\b|set\s+[^\n]*[+-]x\b/.test(script), false, "no raw output or xtrace");
  assert.equal(build.args[0], "-ceu", "strict shell without xtrace");
  const keyRefs = config.availableSecrets.secretManager.filter(secret => secret.env === KEY);
  assert.equal(keyRefs.length, 1, "retain the existing Secret Manager injection");
}
function captureDocker(config, privateValue) {
  const build = buildStep(config);
  const substitutions = { ...config.substitutions, PROJECT_ID: "synthetic-project", BUILD_ID: "synthetic-build" };
  const script = build.args.at(-1).replace(/\$\$|\$\{([A-Z_][A-Z0-9_]*)\}/g, (match, name) => {
    if (match === "$$") return "$"; // Model Cloud Build escaping exactly once.
    assert.equal(Object.hasOwn(substitutions, name), true, "every build substitution must be known");
    return String(substitutions[name]);
  });
  const env = { PATH: "/usr/bin:/bin" };
  for (const entry of build.env ?? []) {
    const separator = entry.indexOf("=");
    env[entry.slice(0, separator)] = entry.slice(separator + 1);
  }
  for (const name of build.secretEnv) if (name !== KEY) env[name] = "synthetic-public-build-input";
  if (privateValue !== undefined) env[KEY] = privateValue;
  // A shell function shadows Docker: no real Docker, cloud, credentials, files
  // or build ever execute. NUL framing captures actual shell-expanded argv.
  const mock = 'docker() { builtin printf "%s\\0" "mock-docker-called" "${DOCKER_BUILDKIT-}" "$@"; }\n';
  const result = spawnSync("/bin/bash", ["-ceu", mock + script], {
    encoding: "utf8", timeout: 1000, env,
  });
  assert.equal(Boolean(result.error), false, "synthetic shell must complete without transport errors");
  assert.equal(result.signal, null);
  return { ...result, captured: result.stdout.split("\0").slice(0, -1) };
}
function syntheticShellFailure(result) {
  // captureDocker supplies only synthetic inputs, never inherited credentials.
  // Keep the failing shell useful to CI without exposing canaries or host paths.
  const stderr = String(result.stderr ?? "")
    .replaceAll(CANARY, "[redacted-canary]")
    .replaceAll("synthetic-public-build-input", "[redacted-input]")
    .replace(/https?:\/\/[^\s"'<>]+/g, "[redacted-url]")
    .replace(/\b[^\s@]+@[^\s@]+\b/g, "[redacted-email]")
    .replace(/\/[^\s"'<>]+/g, "[redacted-path]")
    .replace(/[A-Za-z0-9+_-]{64,}={0,2}/g, "[redacted-value]")
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "?")
    .slice(0, 512);
  return JSON.stringify({ status: result.status, errorCode: result.error?.code ?? null, stderr });
}
function verifyCaptured(config) {
  const result = captureDocker(config, CANARY);
  assert.equal(result.status, 0, `the synthetic configured build must reach mock Docker; ${syntheticShellFailure(result)}`);
  assert.equal(result.stderr.length, 0, "no shell diagnostics or xtrace");
  assert.equal(result.stdout.includes(CANARY), false, "private canary must not occur in argv or output");
  assert.equal(result.captured[0], "mock-docker-called");
  assert.equal(result.captured[1], "1", "actual Docker invocation receives BuildKit opt-in");
  const argv = result.captured.slice(2);
  assert.equal(argv[0], "build");
  assert.equal(argv.filter(arg => arg === "--secret").length, 1);
  assert.equal(argv[argv.indexOf("--secret") + 1], SECRET);
  assert.equal(argv.filter(arg => arg.includes(KEY)).length, 1, "only the environment variable NAME is in argv");
  assert.equal(argv.some(arg => arg.startsWith(`${KEY}=`)), false);
}

// Transport protection is not whole-image key absence: Next intentionally
// embeds the key in private server build artifacts. This suite makes no claim
// about those artifacts, Docker history, runtime key alignment or hosted builds.
test("synthetic shell failure diagnostics redact inputs and host details and stay bounded", () => {
  const privateMarker = "x".repeat(80);
  const diagnostic = syntheticShellFailure({ status: 48, error: { code: "ENOENT" },
    stderr: `/synthetic/runner/bash: ${CANARY} synthetic-public-build-input https://synthetic.invalid identity@synthetic.invalid ${privateMarker}\n${"failure ".repeat(100)}` });
  const decoded = JSON.parse(diagnostic);
  assert.equal(decoded.status, 48);
  assert.equal(decoded.errorCode, "ENOENT");
  assert.equal(decoded.stderr.length, 512);
  for (const value of [CANARY, "synthetic-public-build-input", "/synthetic/runner/bash", "https://synthetic.invalid", "identity@synthetic.invalid", privateMarker]) {
    assert.equal(diagnostic.includes(value), false);
  }
  assert.equal(decoded.stderr.includes("failure"), true, "retain synthetic failure context");
});
test("shared Dockerfile pins the reviewed required build-only secret mount", () => verifyDocker(dockerfile));
test("shared Dockerfile has no private-key ARG or persistent ENV in any stage", () => {
  assert.equal(instructions(dockerfile).some(line => /^(ARG|ENV)\s/i.test(line) && line.includes(KEY)), false);
});
test("shared Dockerfile preserves all non-transport build/runtime meaning", () => {
  assert.equal(digest(dockerMeaning(dockerfile)), "2ebc8be52ee3d48735025b53c2c462530810bea8527d683389398c3f2cc65053");
});
for (const [path, baseline] of Object.entries(baselines)) {
  const source = read(path);
  const config = load(source);
  test(`${path}: explicit BuildKit, build-scoped secretEnv and no private CLI value`, () => verifyTransport(config));
  test(`${path}: actual script gives mock Docker the env NAME, never its canary value`, () => verifyCaptured(config));
  for (const [label, value] of [["missing", undefined], ["empty", ""]]) {
    test(`${path}: ${label} secret refuses before Docker invocation or raw secret output`, () => {
      const result = captureDocker(config, value);
      assert.notEqual(result.status, 0);
      assert.equal(result.stdout.length, 0, "no Docker invocation or raw output");
      // Under -u, a genuinely absent injected variable may name the variable
      // in Bash's diagnostic, but must never invoke Docker or print a value.
      // Empty injection (or a :- guard) fails entirely silently.
      assert.equal(result.stderr.length === 0 || (value === undefined
        && /^\/bin\/bash: line \d+: NEXT_SERVER_ACTIONS_ENCRYPTION_KEY: unbound variable\n$/.test(result.stderr)), true,
      `only the value-free nounset diagnostic is permitted; ${syntheticShellFailure(result)}`);
    });
  }
  test(`${path}: product/flags/version pins/secret references/IAM meaning is unchanged`, () => {
    assert.equal(digest(configMeaning(source)), baseline);
  });
}
