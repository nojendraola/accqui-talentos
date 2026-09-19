#!/usr/bin/env node

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { spawnSync } from "node:child_process";

export const PRODUCTION_DATA_ACKNOWLEDGEMENT =
  "I_ACKNOWLEDGE_ACCQUI_PRODUCTION_DATA_COPY";

export const PRODUCTION_TARGET = Object.freeze({
  projectId: "accqui-rewards-production",
  projectNumber: "351995872901",
  region: "europe-west2",
  instance: "accqui-platform-production",
  database: "accqui_platform",
});

export function requireProductionDataAcknowledgement(env = process.env) {
  if (
    env.ACCQUI_PRODUCTION_DATA_ACK !== PRODUCTION_DATA_ACKNOWLEDGEMENT
  ) {
    throw new Error("production_data_acknowledgement_required");
  }
}

export function requireFrozenWrites(env = process.env) {
  if (env.ACCQUI_PLATFORM_WRITES_FROZEN?.trim() !== "true") {
    throw new Error("platform_write_freeze_required");
  }
}

export function createCommandRunner() {
  return (command, args, options = {}) =>
    spawnSync(command, args, {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
      stdio: [options.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
      ...options,
    });
}

export function runQuietly(runner, command, args, options, failureCode) {
  const result = runner(command, args, options);
  if (result?.error || result?.status !== 0) {
    // Command output is deliberately suppressed. Database errors can contain
    // row values and Storage errors can contain object names.
    throw new Error(failureCode);
  }
  return result.stdout ?? "";
}

export async function sha256File(path) {
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(path)) digest.update(chunk);
  return digest.digest("hex");
}

export function sha256Text(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function safeErrorCode(error) {
  const value = error instanceof Error ? error.message : "unexpected_error";
  return /^[a-z0-9_]+$/.test(value) ? value : "unexpected_error";
}

export function printSafeJson(value, stream = process.stdout) {
  stream.write(`${JSON.stringify(value, null, 2)}\n`);
}
