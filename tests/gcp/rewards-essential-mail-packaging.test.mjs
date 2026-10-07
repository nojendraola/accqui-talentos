// Static, credential-free packaging checks only. No Docker, SDK import, runner
// execution, network, database or mail provider. JSON is a YAML subset, so the
// dedicated Cloud Build document can be inspected without adding a dependency.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const paths = {
  docker: "infra/gcp/rewards-essential-mail-migration.Dockerfile",
  build: "infra/gcp/cloudbuild-rewards-essential-mail-migration.yaml",
  runner: "scripts/gcp/rewards-essential-mail-migration.mjs",
  migration: "infra/gcp/sql/messaging/008_rewards_essential_mail.sql",
  acceptance: "infra/gcp/sql/messaging/009_rewards_essential_mail_acceptance.sql",
};
const pins = {
  runner: "369a14fcf190e476225f556dd4bf6598b72b1b63d49a7dbf1cc672e2bfb42840",
  migration: "dc1219dbcdf6aa02287ae6286daf138eb04fb77e84c2a61df0e92cad55e8dab3",
  acceptance: "a4a678a63d3a007304ca5ca28d5156aee350c4edf0576cc52c402415060b7bfb",
};
const image = "${_AR_HOST}/${PROJECT_ID}/${_REPO}/${_IMAGE_NAME}:${BUILD_ID}";
const docker = await readFile(resolve(root, paths.docker), "utf8");
const build = JSON.parse(await readFile(resolve(root, paths.build), "utf8"));
// During isolated worktree development, supply explicit read-only paths to the
// concurrently owned runner/SQL sources. There is no implicit local fallback.
const runnerPath = process.env.ACCQUI_REWARDS_MAIL_PACKAGING_RUNNER ?? resolve(root, paths.runner);
const sqlRoot = process.env.ACCQUI_REWARDS_MAIL_PACKAGING_SQL_DIRECTORY
  ?? resolve(root, "infra/gcp/sql/messaging");
assert.ok(isAbsolute(runnerPath) && isAbsolute(sqlRoot));
const [runnerBytes, migrationBytes, acceptanceBytes] = await Promise.all([
  readFile(runnerPath),
  readFile(resolve(sqlRoot, "008_rewards_essential_mail.sql")),
  readFile(resolve(sqlRoot, "009_rewards_essential_mail_acceptance.sql")),
]);
const runner = runnerBytes.toString("utf8");
const instructions = docker.replace(/\\\r?\n\s*/gu, " ").split(/\r?\n/u)
  .map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
const matching = (prefix) => instructions.filter((line) => line.startsWith(`${prefix} `));

test("all reviewed source artifacts match their raw-byte pins", () => {
  for (const [key, bytes] of Object.entries({ runner: runnerBytes, migration: migrationBytes, acceptance: acceptanceBytes })) {
    assert.equal(createHash("sha256").update(bytes).digest("hex"), pins[key], key);
    assert.ok(docker.includes(`'${pins[key]}'`), key);
  }
  assert.ok(runner.includes(`export const MIGRATION_SHA256 = "${pins.migration}";`));
  assert.ok(runner.includes(`export const ACCEPTANCE_SHA256 = "${pins.acceptance}";`));
});

test("both build stages require the same mandatory digest-pinned Node runtime", () => {
  assert.deepEqual(matching("FROM"), ["FROM ${NODE_IMAGE} AS dependencies", "FROM ${NODE_IMAGE} AS runtime"]);
  assert.deepEqual(matching("ARG"), ["ARG NODE_IMAGE", "ARG NODE_IMAGE"]);
  assert.ok(docker.includes("PINNED_NODE_IMAGE_REQUIRED"));
  assert.ok(docker.includes("process.versions.node.split('.')[0] !== '22'"));
  assert.ok(docker.includes("-bookworm-slim@sha256:[0-9a-f]{64}"));
  assert.equal(build.substitutions._NODE_IMAGE, "");
});

test("build copies only lock files, the dedicated runner, two SQL files and pruned drivers", () => {
  assert.deepEqual(matching("COPY"), [
    "COPY package.json package-lock.json ./",
    "COPY --from=dependencies --chown=accqui:accqui /app/node_modules ./node_modules",
    `COPY --chown=accqui:accqui ${paths.runner} ./${paths.runner}`,
    `COPY --chown=accqui:accqui ${paths.migration} ./${paths.migration}`,
    `COPY --chown=accqui:accqui ${paths.acceptance} ./${paths.acceptance}`,
  ]);
  assert.equal(matching("ADD").length, 0);
  assert.equal(matching("COPY").some((line) => /(?:^|\s)(?:\.|src|services|public|infra\/gcp\/sql\/messaging)\s/u.test(line)), false);
});

test("SQL destinations preserve the runner default resolution", () => {
  assert.ok(runner.includes('new URL("../../infra/gcp/sql/messaging/", import.meta.url)'));
  const scriptDirectory = dirname(resolve("/app", paths.runner));
  assert.equal(resolve(scriptDirectory, "../../infra/gcp/sql/messaging"), "/app/infra/gcp/sql/messaging");
  for (const file of [paths.migration, paths.acceptance]) {
    assert.ok(matching("COPY").includes(`COPY --chown=accqui:accqui ${file} ./${file}`));
  }
});

test("driver installation is locked, scripts-disabled and pruned offline", async () => {
  assert.ok(docker.includes("npm ci --omit=dev --ignore-scripts --no-audit --no-fund"));
  assert.ok(docker.includes("npm prune --offline --omit=dev --ignore-scripts --no-audit --no-fund"));
  assert.ok(docker.includes("dependencies = { '@google-cloud/cloud-sql-connector': '1.10.0', pg: '8.16.3' }"));
  assert.ok(docker.includes("DRIVER_VERSION_MISMATCH"));
  const manifest = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
  const lock = JSON.parse(await readFile(resolve(root, "package-lock.json"), "utf8"));
  for (const [name, version] of Object.entries({ "@google-cloud/cloud-sql-connector": "1.10.0", pg: "8.16.3" })) {
    assert.equal(manifest.dependencies[name], version);
    assert.equal(lock.packages[`node_modules/${name}`].version, version);
    assert.ok(/^sha512-/u.test(lock.packages[`node_modules/${name}`].integrity));
  }
});

test("runtime is non-root and contains no execution approval or credentials", () => {
  assert.deepEqual(matching("ENV"), ["ENV NODE_ENV=production"]);
  assert.deepEqual(matching("USER"), ["USER accqui"]);
  assert.ok(docker.includes("--uid 1001 --gid accqui accqui"));
  assert.equal(matching("EXPOSE").length, 0);
  assert.equal(matching("VOLUME").length, 0);
  assert.equal(matching("HEALTHCHECK").length, 0);
  assert.equal(matching("ONBUILD").length, 0);
  assert.doesNotMatch(instructions.join("\n"), /(?:secret|password|token|api[_-]?key|DATABASE_URL|GOOGLE_APPLICATION_CREDENTIALS|MIGRATION_APPROVED|RECEIPT_JSON)/iu);
});

test("checksum construction reads bytes and never imports or executes the runner", () => {
  const runs = matching("RUN");
  assert.equal(runs.length, 4);
  assert.ok(runs.at(-1).includes("createHash('sha256').update(readFileSync(path))"));
  assert.ok(runs.at(-1).includes("ARTIFACT_CHECKSUM_MISMATCH"));
  assert.doesNotMatch(runs.join("\n"), /(?:node\s+scripts\/|import\s*\(|require\([^)]*migration|\.main\(|runMigration\(|gcloud|curl|wget|psql|resend)/iu);
  assert.deepEqual(matching("CMD"), [`CMD ["node", "${paths.runner}"]`]);
  assert.equal(matching("ENTRYPOINT").length, 0);
});

test("Cloud Build is guard, image build and push only, not deploy or execution", () => {
  assert.deepEqual(Object.keys(build).sort(), ["images", "options", "serviceAccount", "steps", "substitutions", "timeout"]);
  assert.deepEqual(build.steps.map((step) => step.id), [
    "assert-rewards-essential-mail-build-boundary",
    "build-rewards-essential-mail-migration",
    "push-rewards-essential-mail-migration",
  ]);
  assert.equal(build.steps[0].name, "gcr.io/cloud-builders/gcloud");
  assert.equal(build.steps[0].entrypoint, "bash");
  assert.equal(build.steps[0].args[0], "-ceu");
  assert.deepEqual(build.steps[1], {
    id: "build-rewards-essential-mail-migration",
    name: "gcr.io/cloud-builders/docker",
    args: ["build", "--platform", "linux/amd64", "--file", paths.docker,
      "--build-arg", "NODE_IMAGE=${_NODE_IMAGE}", "--tag", image, "."],
  });
  assert.deepEqual(build.steps[2], {
    id: "push-rewards-essential-mail-migration", name: "gcr.io/cloud-builders/docker", args: ["push", image],
  });
  assert.doesNotMatch(JSON.stringify(build), /(?:availableSecrets|secretEnv|--secret|--set-env-vars|--update-env-vars|jobs execute|run deploy|docker run|psql|(?:add|set)-iam-policy|allUsers|resend)/iu);
});

test("Cloud Build requires the existing exact project and dedicated image path", () => {
  assert.deepEqual(build.substitutions, {
    _AR_HOST: "europe-west2-docker.pkg.dev", _REPO: "accqui-rewards",
    _IMAGE_NAME: "accqui-rewards-essential-mail-migration", _NODE_IMAGE: "",
  });
  const guard = build.steps[0].args[1];
  for (const contract of [
    'test "${PROJECT_ID}" = "accqui-rewards-production"',
    'test "${_AR_HOST}" = "europe-west2-docker.pkg.dev"',
    'test "${_REPO}" = "accqui-rewards"',
    'test "${_IMAGE_NAME}" = "accqui-rewards-essential-mail-migration"',
    '[[ "${_NODE_IMAGE}" =~ ^node:22([.][0-9]+[.][0-9]+)?-bookworm-slim@sha256:[0-9a-f]{64}$$ ]]',
  ]) assert.ok(guard.includes(contract));
  assert.deepEqual(build.images, [image]);
  assert.equal(build.serviceAccount, "projects/${PROJECT_ID}/serviceAccounts/accqui-rw-build-production@${PROJECT_ID}.iam.gserviceaccount.com");
  assert.deepEqual(build.options, { logging: "CLOUD_LOGGING_ONLY" });
  assert.equal(build.timeout, "1200s");
});

test("a pin is required rather than silently defaulting to a mutable Node tag", () => {
  const pinned = /^node:22(?:[.][0-9]+[.][0-9]+)?-bookworm-slim@sha256:[0-9a-f]{64}$/u;
  assert.equal(pinned.test(`node:22-bookworm-slim@sha256:${"a".repeat(64)}`), true);
  assert.equal(pinned.test(`node:22.20.0-bookworm-slim@sha256:${"a".repeat(64)}`), true);
  for (const value of ["", "node:22-bookworm-slim", "node:latest", "node:20-bookworm-slim",
    `node:24-bookworm-slim@sha256:${"a".repeat(64)}`, `node:22-bookworm-slim@sha256:${"A".repeat(64)}`,
    `node:22-bookworm-slim@sha256:${"a".repeat(63)}`, "node:22-bookworm-slim@sha256:unverified"]) {
    assert.equal(pinned.test(value), false, value);
  }
});

// Evaluate only the checked-in test/regex guard, never the Docker build/push
// commands. Use fixed synthetic strings and a clean environment: no inherited
// startup scripts, provider configuration, ADC or subprocess credentials.
function guardExit(overrides = {}) {
  const values = { PROJECT_ID: "accqui-rewards-production", ...build.substitutions,
    _NODE_IMAGE: `node:22-bookworm-slim@sha256:${"a".repeat(64)}`, ...overrides };
  const script = build.steps[0].args[1]
    .replace(/\$\{([A-Z_]+)\}/gu, (_, key) => {
      assert.ok(Object.hasOwn(values, key));
      assert.match(values[key], /^[a-zA-Z0-9./:@_-]*$/u);
      return values[key];
    }).replaceAll("$$", "$");
  const result = spawnSync("/bin/bash", ["-ceu", script], {
    env: { PATH: "/usr/bin:/bin", BASH_ENV: "/dev/null", ENV: "/dev/null" },
    timeout: 2_000, maxBuffer: 1_024, encoding: "utf8",
  });
  assert.equal(result.error, undefined);
  return result.status;
}

test("actual preflight shell accepts a syntactically pinned runtime", () => {
  assert.equal(guardExit(), 0);
});
for (const [name, overrides] of Object.entries({
  "empty runtime": { _NODE_IMAGE: "" },
  "mutable runtime": { _NODE_IMAGE: "node:22-bookworm-slim" },
  "different Node major": { _NODE_IMAGE: `node:24-bookworm-slim@sha256:${"a".repeat(64)}` },
  "short digest": { _NODE_IMAGE: `node:22-bookworm-slim@sha256:${"a".repeat(63)}` },
  "wrong project": { PROJECT_ID: "accqui-rewards-staging" },
  "wrong registry": { _AR_HOST: "us-docker.pkg.dev" },
  "wrong repository": { _REPO: "other-repository" },
  "shared image": { _IMAGE_NAME: "accqui-messaging-migration" },
})) {
  test(`actual preflight shell refuses ${name}`, () => {
    assert.notEqual(guardExit(overrides), 0);
  });
}

test("packaging does not include other products, generic migrations or customer data", () => {
  const sources = matching("COPY").join("\n");
  assert.doesNotMatch(sources, /(?:events|careers|supabase|resend|messaging-staging|\/sql\/production|\.env|\.pem|\.key|backups?|exports?|fixtures?|recipients?|outbox|notifications|customer)/iu);
  assert.doesNotMatch(JSON.stringify(build.substitutions), /(?:APPROVED|SQL_|IDENTITY|AUTH|FINANCIAL|OUTBOX|MAIL_ENABLED|PROVIDER|TOKEN|SECRET|EMAIL)/u);
});
