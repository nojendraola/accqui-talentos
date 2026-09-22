import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const migration = readFileSync(
  new URL("../../infra/gcp/sql/property/001_property_read_runtime.sql", import.meta.url),
  "utf8",
);
const acceptance = readFileSync(
  new URL("../../infra/gcp/sql/property/002_property_read_acceptance.sql", import.meta.url),
  "utf8",
);

test("property runtime migration is read-only and forces RLS", () => {
  for (const table of [
    "properties",
    "property_occupancies",
    "property_rooms",
    "property_inspections",
  ]) {
    assert.match(migration, new RegExp(`ALTER TABLE public\\.${table} FORCE ROW LEVEL SECURITY`, "u"));
  }
  assert.doesNotMatch(migration, /GRANT\s+(?:INSERT|UPDATE|DELETE|ALL)\b/iu);
  assert.doesNotMatch(migration, /property_address_anchors/iu);
  assert.match(migration, /app_identity\.current_user_id\(\)/u);
  assert.match(migration, /property_occupancies_actor_property_read_idx/u);
});

test("property acceptance is rollback-only and checks every policy", () => {
  assert.match(acceptance, /BEGIN;/u);
  assert.match(acceptance, /ROLLBACK;\s*$/u);
  for (const policy of [
    "accqui_runtime_reads_own_memberships",
    "accqui_runtime_reads_member_properties",
    "accqui_runtime_reads_member_rooms",
    "accqui_runtime_reads_active_property_inspections",
  ]) {
    assert.match(acceptance, new RegExp(policy, "u"));
  }
});
