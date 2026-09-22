#!/usr/bin/env node

/**
 * Fail-closed, streaming transformation for direct Supabase pg_dump output.
 *
 * Raw dumps can contain provider ownership, legacy role grants and platform
 * hooks that are not part of the application schema. This module removes only
 * explicitly classified provider statements, rewrites the auth.users foreign
 * key anchor, and rejects every unknown privileged or unsupported statement.
 * It never includes statement text, role names or object names in errors or
 * reports.
 */

import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { chmod, lstat, rename, rm, stat } from "node:fs/promises";
import { once } from "node:events";

export const SQL_TRANSFORM_POLICY_VERSION =
  "accqui-supabase-cloudsql-transform-v1";

const MAX_STATEMENT_BYTES = 64 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set(["pgcrypto", "uuid-ossp"]);
const REMOVABLE_PLATFORM_EXTENSIONS = new Set([
  "http",
  "hypopg",
  "pg_cron",
  "pg_graphql",
  "pg_net",
  "supabase_vault",
  "vault",
  "wrappers",
]);
const PLATFORM_EVENT_TRIGGERS = new Set([
  "issue_pg_cron_access",
  "issue_pg_net_access",
  "pgrst_ddl_watch",
  "pgrst_drop_watch",
]);
const SAFE_DUMP_SETTINGS = new Set([
  "backslash_quote",
  "check_function_bodies",
  "client_encoding",
  "client_min_messages",
  "default_table_access_method",
  "default_tablespace",
  "default_with_oids",
  "escape_string_warning",
  "idle_in_transaction_session_timeout",
  "lock_timeout",
  "quote_all_identifiers",
  "restrict_nonsystem_relation_kind",
  "search_path",
  "standard_conforming_strings",
  "statement_timeout",
  "transaction_timeout",
  "xmloption",
]);

const EXTENSION_DEPENDENCY_PATTERNS = new Map([
  ["http", /\b(?:extensions\s*\.\s*)?http(?:_[a-z0-9_]+)?\s*\(/i],
  ["hypopg", /\bhypopg(?:_[a-z0-9_]+)?\s*\(/i],
  ["pg_cron", /\bcron\s*\./i],
  ["pg_graphql", /\bgraphql\s*\./i],
  ["pg_net", /\bnet\s*\./i],
  ["supabase_vault", /\bvault\s*\./i],
  ["vault", /\bvault\s*\./i],
  ["wrappers", /\bwrappers\s*\.|\bCREATE\s+FOREIGN\s+TABLE\b/i],
]);

function privateMode(mode) {
  return (mode & 0o077) === 0;
}

async function assertPrivateRegularFile(path, code) {
  const details = await lstat(path);
  if (!details.isFile() || details.isSymbolicLink() || !privateMode(details.mode)) {
    throw new Error(code);
  }
}

async function writeChunk(stream, value) {
  if (!stream.write(value)) await once(stream, "drain");
}

async function closeWriter(stream) {
  stream.end();
  await once(stream, "close");
}

async function abortWriter(stream) {
  if (!stream || stream.closed) return;
  await new Promise((resolve) => {
    const finish = () => resolve();
    stream.once("close", finish);
    stream.once("error", finish);
    stream.destroy();
  });
}

function createDigestTracker() {
  return { bytes: 0, hash: createHash("sha256") };
}

function updateDigest(tracker, value) {
  const bytes = Buffer.byteLength(value);
  tracker.bytes += bytes;
  tracker.hash.update(value);
}

function finishDigest(tracker) {
  return { bytes: tracker.bytes, sha256: tracker.hash.digest("hex") };
}

function skipLeadingTrivia(value) {
  let index = 0;
  while (index < value.length) {
    while (/\s/.test(value[index] ?? "")) index += 1;
    if (value.startsWith("--", index)) {
      const newline = value.indexOf("\n", index + 2);
      index = newline === -1 ? value.length : newline + 1;
      continue;
    }
    if (value.startsWith("/*", index)) {
      let depth = 1;
      let cursor = index + 2;
      while (cursor < value.length && depth > 0) {
        if (value.startsWith("/*", cursor)) {
          depth += 1;
          cursor += 2;
        } else if (value.startsWith("*/", cursor)) {
          depth -= 1;
          cursor += 2;
        } else {
          cursor += 1;
        }
      }
      if (depth !== 0) throw new Error("sql_comment_incomplete");
      index = cursor;
      continue;
    }
    break;
  }
  return value.slice(index);
}

function statementPrefix(value) {
  return skipLeadingTrivia(value)
    .slice(0, 65_536)
    .replace(/\s+/g, " ")
    .trim();
}

function isTriviaOnly(value) {
  return skipLeadingTrivia(value).trim().length === 0;
}

function unquoteIdentifier(value) {
  const trimmed = value.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replaceAll('""', '"');
  }
  return trimmed.toLowerCase();
}

function eventTriggerName(code) {
  const match = code.match(
    /^(?:CREATE|ALTER|DROP)\s+EVENT\s+TRIGGER\s+("(?:[^"]|"")+"|[a-z_][a-z0-9_$]*)/i,
  );
  return match ? unquoteIdentifier(match[1]) : null;
}

function extensionName(code) {
  const match = code.match(
    /^CREATE\s+EXTENSION(?:\s+IF\s+NOT\s+EXISTS)?\s+("(?:[^"]|"")+"|[a-z_][a-z0-9_$-]*)/i,
  );
  return match ? unquoteIdentifier(match[1]) : null;
}

function rewriteApplicationIdentity(value) {
  return value
    .replaceAll('"auth"."users"', '"app_identity"."users"')
    .replace(/\bauth\s*\.\s*users\b/gi, "app_identity.users");
}

function isKnownSchemaStatement(code) {
  return /^(?:SET\b|SELECT\s+pg_catalog\.set_config\b|CREATE\s+(?:OR\s+REPLACE\s+)?(?:SCHEMA|TABLE|SEQUENCE|TYPE|DOMAIN|FUNCTION|PROCEDURE|VIEW|MATERIALIZED\s+VIEW|INDEX|UNIQUE\s+INDEX|TRIGGER|CONSTRAINT\s+TRIGGER|POLICY|AGGREGATE|OPERATOR|COLLATION|CAST|RULE|STATISTICS|FOREIGN\s+TABLE|TEXT\s+SEARCH\s+(?:CONFIGURATION|DICTIONARY|PARSER|TEMPLATE))\b|ALTER\s+(?:SCHEMA|TABLE|SEQUENCE|TYPE|DOMAIN|FUNCTION|PROCEDURE|VIEW|MATERIALIZED\s+VIEW|INDEX|POLICY|AGGREGATE|OPERATOR|COLLATION|RULE|STATISTICS|FOREIGN\s+TABLE|TEXT\s+SEARCH\s+(?:CONFIGURATION|DICTIONARY|PARSER|TEMPLATE))\b|COMMENT\s+ON\b)/i.test(code);
}

function isRoleMembership(code) {
  if (/^GRANT\b/i.test(code)) return !/\bON\b/i.test(code) && /\bTO\b/i.test(code);
  if (/^REVOKE\b/i.test(code)) {
    return !/\bON\b/i.test(code) && /\bFROM\b/i.test(code);
  }
  return false;
}

function privilegedStatement(code) {
  return /^(?:ALTER\s+SYSTEM\b|CREATE\s+(?:DATABASE|TABLESPACE|SERVER|SUBSCRIPTION|USER\s+MAPPING)\b|ALTER\s+(?:DATABASE|TABLESPACE|SERVER|SUBSCRIPTION|USER\s+MAPPING)\b|DROP\s+(?:DATABASE|TABLESPACE|SERVER|SUBSCRIPTION|USER\s+MAPPING)\b|REASSIGN\s+OWNED\b|DROP\s+OWNED\b|SECURITY\s+LABEL\b|COPY\b[\s\S]*\bPROGRAM\b|LOAD\b|DO\b)/i.test(code);
}

function classifySessionSetting(code) {
  if (!/^SET\b/i.test(code)) return null;
  const match = code.match(
    /^SET\s+(?:(?:LOCAL|SESSION)\s+)?("(?:[^"]|"")+"|[a-z_][a-z0-9_$]*)\s*(?:=|\bTO\b)/i,
  );
  if (!match) throw new Error("unsupported_session_setting");
  const name = unquoteIdentifier(match[1]);
  if (name === "session_replication_role") {
    return { action: "strip", category: "replicationRole" };
  }
  if (name === "row_security" && /(?:=|TO)\s*off\b/i.test(code)) {
    return { action: "strip", category: "rowSecurityBypass" };
  }
  if (!SAFE_DUMP_SETTINGS.has(name)) {
    throw new Error("unsupported_session_setting");
  }
  return { action: "keep", category: "sessionSetting" };
}

function classifySchemaStatement(statement, state) {
  const code = statementPrefix(statement);
  if (!code) return { action: "keep", value: statement, category: "trivia" };

  if (/^ALTER\s+DEFAULT\s+PRIVILEGES\b/i.test(code)) {
    return { action: "strip", category: "defaultPrivileges" };
  }
  if (/^(?:CREATE|ALTER|DROP)\s+(?:ROLE|USER|GROUP)\b/i.test(code)) {
    return { action: "strip", category: "roleDdl" };
  }
  if (/^(?:SET\s+(?:LOCAL\s+|SESSION\s+)?ROLE|RESET\s+ROLE|SET\s+SESSION\s+AUTHORIZATION|RESET\s+SESSION\s+AUTHORIZATION)\b/i.test(code)) {
    return { action: "strip", category: "roleContext" };
  }
  const sessionSetting = classifySessionSetting(code);
  if (sessionSetting) {
    return sessionSetting.action === "keep"
      ? { ...sessionSetting, value: statement }
      : sessionSetting;
  }
  if (
    /^SELECT\s+pg_catalog\.set_config\b/i.test(code) &&
    !/^SELECT\s+pg_catalog\.set_config\s*\(\s*'search_path'\s*,/i.test(code)
  ) {
    throw new Error("unsupported_session_setting");
  }
  if (/^COMMENT\s+ON\s+ROLE\b/i.test(code)) {
    return { action: "strip", category: "roleMetadata" };
  }
  if (/\bOWNER\s+TO\b/i.test(code) && /^ALTER\b/i.test(code)) {
    return { action: "strip", category: "ownership" };
  }
  if (isRoleMembership(code)) {
    return { action: "strip", category: "roleMembership" };
  }
  if (/^(?:GRANT|REVOKE)\b/i.test(code)) {
    throw new Error("unsupported_privileged_statement");
  }

  if (/^CREATE\s+EXTENSION\b/i.test(code)) {
    const name = extensionName(code);
    if (!name) throw new Error("unsupported_extension_statement");
    if (ALLOWED_EXTENSIONS.has(name)) {
      const requestedSchema = code.match(
        /\bWITH\s+SCHEMA\s+("(?:[^"]|"")+"|[a-z_][a-z0-9_$]*)/i,
      );
      if (
        /\bVERSION\b/i.test(code) ||
        (requestedSchema && unquoteIdentifier(requestedSchema[1]) !== "extensions")
      ) {
        throw new Error("unsupported_extension_statement");
      }
      return {
        action: "rewrite",
        category: "portableExtension",
        value:
          'CREATE SCHEMA IF NOT EXISTS "extensions";\n' +
          `CREATE EXTENSION IF NOT EXISTS "${name}" WITH SCHEMA "extensions";\n`,
      };
    }
    if (REMOVABLE_PLATFORM_EXTENSIONS.has(name)) {
      state.removedExtensions.add(name);
      return { action: "strip", category: "platformExtension" };
    }
    throw new Error("unsupported_extension_statement");
  }
  if (/^(?:ALTER|DROP)\s+EXTENSION\b/i.test(code)) {
    throw new Error("unsupported_extension_statement");
  }
  if (/^COMMENT\s+ON\s+EXTENSION\b/i.test(code)) {
    return { action: "strip", category: "extensionMetadata" };
  }
  if (/^COMMENT\s+ON\b/i.test(code)) {
    return { action: "strip", category: "objectMetadata" };
  }

  if (/^(?:CREATE|ALTER|DROP)\s+EVENT\s+TRIGGER\b/i.test(code)) {
    const name = eventTriggerName(code);
    if (!name || !PLATFORM_EVENT_TRIGGERS.has(name)) {
      throw new Error("unsupported_privileged_statement");
    }
    return { action: "strip", category: "platformHook" };
  }
  if (/^(?:CREATE|ALTER|DROP)\s+PUBLICATION\b/i.test(code)) {
    return { action: "strip", category: "providerReplication" };
  }
  if (/^NOTIFY\s+pgrst\b/i.test(code) || /^SELECT\s+pg_notify\s*\(\s*'pgrst'/i.test(code)) {
    return { action: "strip", category: "platformHook" };
  }
  if (privilegedStatement(code)) {
    throw new Error("unsupported_privileged_statement");
  }

  const rewritten = rewriteApplicationIdentity(statement);
  const rewrittenCode = statementPrefix(rewritten);
  for (const [name, pattern] of EXTENSION_DEPENDENCY_PATTERNS) {
    if (pattern.test(rewritten)) state.extensionDependencies.add(name);
  }

  if (
    /^CREATE\s+(?:OR\s+REPLACE\s+)?(?:CONSTRAINT\s+)?TRIGGER\b/i.test(
      rewrittenCode,
    ) ||
    (/^ALTER\s+TABLE\b/i.test(rewrittenCode) &&
      (/\bADD\s+CONSTRAINT\b[\s\S]*\bFOREIGN\s+KEY\b/i.test(rewrittenCode) ||
        /\bVALIDATE\s+CONSTRAINT\b/i.test(rewrittenCode)))
  ) {
    return {
      action: "defer",
      category: "applicationConstraint",
      value: rewritten,
      rewritten: rewritten !== statement,
    };
  }

  if (!isKnownSchemaStatement(rewrittenCode)) {
    throw new Error("source_schema_statement_unsupported");
  }
  return {
    action: rewritten === statement ? "keep" : "rewrite",
    category: rewritten === statement ? "applicationSchema" : "identityAnchor",
    value: rewritten,
  };
}

function classifyDataStatement(statement) {
  const code = statementPrefix(statement);
  if (!code) return { action: "keep", value: statement, category: "trivia" };
  if (/^(?:SET\s+(?:LOCAL\s+|SESSION\s+)?ROLE|RESET\s+ROLE|SET\s+SESSION\s+AUTHORIZATION|RESET\s+SESSION\s+AUTHORIZATION)\b/i.test(code)) {
    return { action: "strip", category: "roleContext" };
  }
  const sessionSetting = classifySessionSetting(code);
  if (sessionSetting) {
    return sessionSetting.action === "keep"
      ? { ...sessionSetting, value: statement }
      : sessionSetting;
  }
  if (/^INSERT\s+INTO\s+(?:ONLY\s+)?(?:"public"|public)\s*\./i.test(code)) {
    return { action: "keep", value: statement, category: "applicationData" };
  }
  if (/^SELECT\s+(?:pg_catalog\s*\.\s*)?setval\s*\(/i.test(code)) {
    return { action: "keep", value: statement, category: "sequenceState" };
  }
  if (privilegedStatement(code) || /^(?:GRANT|REVOKE|ALTER|CREATE|DROP|UPDATE|DELETE|COPY|TRUNCATE)\b/i.test(code)) {
    throw new Error("unsupported_privileged_statement");
  }
  throw new Error("source_data_statement_unsupported");
}

async function* sqlUnits(path) {
  const input = createReadStream(path, { encoding: "utf8" });
  let buffer = "";
  let bufferBytes = 0;
  let state = "neutral";
  let hasCode = false;
  let startOfLine = true;
  let blockDepth = 0;
  let blockPrevious = "";
  let dollarDelimiter = "";
  let dollarCandidate = "";
  let dollarMatch = 0;
  let backslashes = 0;

  const resetUnit = () => {
    buffer = "";
    bufferBytes = 0;
    hasCode = false;
  };

  for await (const chunk of input) {
    for (let index = 0; index < chunk.length; index += 1) {
      const character = chunk[index];
      buffer += character;
      const characterBytes = Buffer.byteLength(character);
      bufferBytes += characterBytes;
      if (bufferBytes > MAX_STATEMENT_BYTES) {
        throw new Error("sql_statement_too_large");
      }

      if (state === "meta") {
        if (character === "\n") {
          yield { type: "meta", value: buffer };
          resetUnit();
          state = "neutral";
          startOfLine = true;
        }
        continue;
      }
      if (state === "lineComment") {
        if (character === "\n") {
          state = "neutral";
          startOfLine = true;
        }
        continue;
      }
      if (state === "dashCandidate") {
        if (character === "-") {
          state = "lineComment";
          continue;
        }
        state = "neutral";
        hasCode = true;
        index -= 1;
        buffer = buffer.slice(0, -1);
        bufferBytes -= characterBytes;
        continue;
      }
      if (state === "slashCandidate") {
        if (character === "*") {
          state = "blockComment";
          blockDepth = 1;
          blockPrevious = "";
          continue;
        }
        state = "neutral";
        hasCode = true;
        index -= 1;
        buffer = buffer.slice(0, -1);
        bufferBytes -= characterBytes;
        continue;
      }
      if (state === "blockComment") {
        if (blockPrevious === "/" && character === "*") blockDepth += 1;
        if (blockPrevious === "*" && character === "/") {
          blockDepth -= 1;
          if (blockDepth === 0) state = "neutral";
        }
        blockPrevious = character;
        startOfLine = character === "\n";
        continue;
      }
      if (state === "singleQuote") {
        if (character === "\\") {
          backslashes += 1;
        } else {
          if (character === "'" && backslashes % 2 === 0) state = "singleQuoteEnd";
          backslashes = 0;
        }
        startOfLine = character === "\n";
        continue;
      }
      if (state === "singleQuoteEnd") {
        if (character === "'") {
          state = "singleQuote";
          startOfLine = false;
          continue;
        }
        state = "neutral";
        index -= 1;
        buffer = buffer.slice(0, -1);
        bufferBytes -= characterBytes;
        continue;
      }
      if (state === "doubleQuote") {
        if (character === '"') state = "doubleQuoteEnd";
        startOfLine = character === "\n";
        continue;
      }
      if (state === "doubleQuoteEnd") {
        if (character === '"') {
          state = "doubleQuote";
          startOfLine = false;
          continue;
        }
        state = "neutral";
        index -= 1;
        buffer = buffer.slice(0, -1);
        bufferBytes -= characterBytes;
        continue;
      }
      if (state === "dollarCandidate") {
        if (character === "$") {
          dollarDelimiter = `${dollarCandidate}$`;
          dollarCandidate = "";
          dollarMatch = 0;
          state = "dollarQuote";
          startOfLine = false;
          continue;
        }
        if (/[A-Za-z0-9_]/.test(character)) {
          dollarCandidate += character;
          continue;
        }
        state = "neutral";
        dollarCandidate = "";
        index -= 1;
        buffer = buffer.slice(0, -1);
        bufferBytes -= characterBytes;
        continue;
      }
      if (state === "dollarQuote") {
        if (character === dollarDelimiter[dollarMatch]) {
          dollarMatch += 1;
          if (dollarMatch === dollarDelimiter.length) {
            state = "neutral";
            dollarMatch = 0;
          }
        } else {
          dollarMatch = character === "$" ? 1 : 0;
        }
        startOfLine = character === "\n";
        continue;
      }

      if (startOfLine && character === "\\" && !hasCode) {
        const trivia = buffer.slice(0, -1);
        if (trivia) yield { type: "trivia", value: trivia };
        buffer = "\\";
        bufferBytes = 1;
        state = "meta";
        startOfLine = false;
        continue;
      }
      if (character === "-") {
        state = "dashCandidate";
        continue;
      }
      if (character === "/") {
        state = "slashCandidate";
        continue;
      }
      if (character === "'") {
        state = "singleQuote";
        backslashes = 0;
        hasCode = true;
        startOfLine = false;
        continue;
      }
      if (character === '"') {
        state = "doubleQuote";
        hasCode = true;
        startOfLine = false;
        continue;
      }
      if (character === "$") {
        state = "dollarCandidate";
        dollarCandidate = "$";
        hasCode = true;
        startOfLine = false;
        continue;
      }
      if (character === ";") {
        yield { type: "sql", value: buffer };
        resetUnit();
        startOfLine = false;
        continue;
      }
      if (!/\s/.test(character)) hasCode = true;
      startOfLine = character === "\n";
    }
  }

  if (state === "meta") {
    yield { type: "meta", value: buffer };
    return;
  }
  if (state === "lineComment" && !hasCode) {
    yield { type: "trivia", value: buffer };
    return;
  }
  if (state !== "neutral" && state !== "singleQuoteEnd" && state !== "doubleQuoteEnd") {
    throw new Error("sql_statement_incomplete");
  }
  if (buffer) {
    if (!hasCode && isTriviaOnly(buffer)) yield { type: "trivia", value: buffer };
    else throw new Error("sql_statement_incomplete");
  }
}

function classifyMeta(value) {
  const command = value.trim();
  if (/^\\(?:un)?restrict(?:\s+\S+)?$/i.test(command)) {
    return { action: "strip", category: "pgDumpGuard" };
  }
  throw new Error("psql_meta_command_unsupported");
}

function increment(target, key) {
  target[key] = (target[key] ?? 0) + 1;
}

async function transformFile({ inputPath, outputPath, deferredPath, kind }) {
  await assertPrivateRegularFile(inputPath, "unsafe_sql_input");
  const inputDetails = await stat(inputPath);
  const inputDigest = createHash("sha256");
  for await (const chunk of createReadStream(inputPath)) inputDigest.update(chunk);

  const partialOutput = `${outputPath}.partial`;
  const partialDeferred = deferredPath ? `${deferredPath}.partial` : null;
  const output = createWriteStream(partialOutput, { mode: 0o600, flags: "wx" });
  const deferred = partialDeferred
    ? createWriteStream(partialDeferred, { mode: 0o600, flags: "wx" })
    : null;
  const outputDigest = createDigestTracker();
  const deferredDigest = createDigestTracker();
  const report = {
    statements: { kept: 0, rewritten: 0, deferred: 0, stripped: 0 },
    stripped: {},
  };
  const state = { removedExtensions: new Set(), extensionDependencies: new Set() };

  try {
    for await (const unit of sqlUnits(inputPath)) {
      let result;
      if (unit.type === "trivia") {
        result = { action: "keep", value: unit.value, category: "trivia" };
      } else if (unit.type === "meta") {
        result = classifyMeta(unit.value);
      } else {
        result =
          kind === "schema"
            ? classifySchemaStatement(unit.value, state)
            : classifyDataStatement(unit.value);
      }

      if (result.action === "strip") {
        report.statements.stripped += 1;
        increment(report.stripped, result.category);
        continue;
      }
      const value = result.value.endsWith("\n") ? result.value : `${result.value}\n`;
      if (result.action === "defer") {
        if (!deferred) throw new Error("deferred_output_required");
        await writeChunk(deferred, value);
        updateDigest(deferredDigest, value);
        report.statements.deferred += 1;
        if (result.rewritten) report.statements.rewritten += 1;
        continue;
      }
      await writeChunk(output, value);
      updateDigest(outputDigest, value);
      if (result.action === "rewrite") report.statements.rewritten += 1;
      else report.statements.kept += 1;
    }

    for (const name of state.removedExtensions) {
      if (state.extensionDependencies.has(name)) {
        throw new Error("unsupported_extension_dependency");
      }
    }

    await closeWriter(output);
    if (deferred) await closeWriter(deferred);
    await Promise.all([
      chmod(partialOutput, 0o600),
      partialDeferred ? chmod(partialDeferred, 0o600) : Promise.resolve(),
    ]);
    await rename(partialOutput, outputPath);
    if (partialDeferred) await rename(partialDeferred, deferredPath);
  } catch (error) {
    await Promise.all([abortWriter(output), abortWriter(deferred)]);
    await Promise.all([
      rm(partialOutput, { force: true }),
      partialDeferred ? rm(partialDeferred, { force: true }) : Promise.resolve(),
    ]);
    throw error;
  }

  return {
    input: {
      bytes: inputDetails.size,
      sha256: inputDigest.digest("hex"),
    },
    output: finishDigest(outputDigest),
    ...(deferred ? { deferred: finishDigest(deferredDigest) } : {}),
    ...report,
  };
}

export async function transformSupabaseSchemaDump({
  inputPath,
  outputPath,
  deferredPath,
}) {
  if (!deferredPath) throw new Error("deferred_output_required");
  return transformFile({ inputPath, outputPath, deferredPath, kind: "schema" });
}

export async function transformSupabaseDataDump({ inputPath, outputPath }) {
  return transformFile({ inputPath, outputPath, kind: "data" });
}
