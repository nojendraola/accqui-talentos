// OpenAPI request/response BODY contract for the Vertical-Slice-1 operations.
//
// `npm run check:openapi` / the drift test (`openapi-drift.test.ts`) guard the
// PATH surface: every /v1 route has an operation, the ApiErrorCode union matches,
// and every `$ref` resolves. What they deliberately do NOT do is check that the
// documented request/response BODIES are internally consistent, or that the
// shapes the app actually sends and returns validate against the schemas. This
// closes that gap for the 11 Slice-1 operations, with a compact validator for the
// exact JSON-Schema subset this spec uses ($ref, type, required, properties,
// additionalProperties:false, enum, const, items, minItems/maxItems, nullable,
// oneOf, format). It is intentionally spec-DRIVEN: samples are validated against
// whatever the committed openapi.yaml says, so a schema change that breaks the
// contract fails here.

import { describe, expect, it } from "vitest";
// Reuse the drift script's loader (it owns the transitive `js-yaml` import), the
// same module the drift test imports.
import { loadSpec } from "../../scripts/check-openapi-drift.mjs";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Spec = any;
const spec: Spec = loadSpec();

function resolveRef(ref: string): any {
  const node = ref
    .replace(/^#\//, "")
    .split("/")
    .reduce((acc: any, key: string) => acc?.[key], spec);
  if (node === undefined) throw new Error(`unresolvable $ref ${ref}`);
  return node;
}

/** Validate `value` against `schema`; return human-readable errors ([] === valid). */
function validate(schema: any, value: any, path = "$"): string[] {
  if (schema == null) return [];
  if (schema.$ref) return validate(resolveRef(schema.$ref), value, path);

  const errs: string[] = [];

  if (value === null) {
    return schema.nullable === true ? [] : [`${path}: null not allowed`];
  }

  if (schema.oneOf) {
    const matched = schema.oneOf.filter((s: any) => validate(s, value, path).length === 0).length;
    if (matched !== 1) {
      errs.push(`${path}: matched ${matched} of ${schema.oneOf.length} oneOf variants (want exactly 1)`);
    }
    return errs;
  }

  if (schema.const !== undefined && value !== schema.const) {
    errs.push(`${path}: expected const ${JSON.stringify(schema.const)}, got ${JSON.stringify(value)}`);
  }
  if (schema.enum && !schema.enum.includes(value)) {
    errs.push(`${path}: ${JSON.stringify(value)} not in enum [${schema.enum.join(", ")}]`);
  }

  switch (schema.type) {
    case "object": {
      if (typeof value !== "object" || Array.isArray(value)) return [`${path}: expected object`];
      for (const req of schema.required ?? []) {
        if (!(req in value)) errs.push(`${path}.${req}: required property missing`);
      }
      const props = schema.properties ?? {};
      for (const [k, v] of Object.entries(value)) {
        if (props[k]) errs.push(...validate(props[k], v, `${path}.${k}`));
        else if (schema.additionalProperties === false) errs.push(`${path}.${k}: additional property not allowed`);
      }
      break;
    }
    case "array": {
      if (!Array.isArray(value)) return [`${path}: expected array`];
      if (schema.minItems != null && value.length < schema.minItems) errs.push(`${path}: fewer than minItems ${schema.minItems}`);
      if (schema.maxItems != null && value.length > schema.maxItems) errs.push(`${path}: more than maxItems ${schema.maxItems}`);
      value.forEach((el, i) => errs.push(...validate(schema.items, el, `${path}[${i}]`)));
      break;
    }
    case "string": {
      if (typeof value !== "string") { errs.push(`${path}: expected string`); break; }
      if (schema.minLength != null && value.length < schema.minLength) errs.push(`${path}: shorter than minLength ${schema.minLength}`);
      if (schema.maxLength != null && value.length > schema.maxLength) errs.push(`${path}: longer than maxLength ${schema.maxLength}`);
      if (schema.format === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(value)) errs.push(`${path}: not a date`);
      if (schema.format === "date-time" && Number.isNaN(Date.parse(value))) errs.push(`${path}: not a date-time`);
      if (schema.format === "email" && !/^[^@\s]+@[^@\s]+$/.test(value)) errs.push(`${path}: not an email`);
      if (schema.format === "uuid" && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) errs.push(`${path}: not a uuid`);
      break;
    }
    case "integer":
      if (typeof value !== "number" || !Number.isInteger(value)) { errs.push(`${path}: expected integer`); break; }
      if (schema.minimum != null && value < schema.minimum) errs.push(`${path}: below minimum ${schema.minimum}`);
      if (schema.maximum != null && value > schema.maximum) errs.push(`${path}: above maximum ${schema.maximum}`);
      break;
    case "number":
      if (typeof value !== "number") errs.push(`${path}: expected number`);
      break;
    case "boolean":
      if (typeof value !== "boolean") errs.push(`${path}: expected boolean`);
      break;
  }
  return errs;
}

const schemaByName = (name: string) => spec.components.schemas[name];
const UUID = "11111111-1111-4111-8111-111111111111";

describe("OpenAPI Slice-1 body contract", () => {
  // ── Envelope invariant across every Slice-1 operation ─────────────────────
  // The 11 operations the iOS app calls, by operationId → the success schema
  // every one of them must wrap in `{ ok: true, data }`.
  const SLICE_OPERATION_IDS = [
    "getCapabilities", "getMe", "updateMe", "recordConsents", "getEntryState",
    "getAddresses", "createProperty", "getProperty", "addPropertyRooms",
    "createInspection", "getInspection",
  ];

  function operationsById(): Record<string, any> {
    const byId: Record<string, any> = {};
    for (const methods of Object.values<any>(spec.paths)) {
      for (const [method, op] of Object.entries<any>(methods)) {
        if (op && typeof op === "object" && op.operationId) byId[op.operationId] = { method, op };
      }
    }
    return byId;
  }

  it("documents all 11 Slice-1 operations", () => {
    const byId = operationsById();
    const missing = SLICE_OPERATION_IDS.filter((id) => !byId[id]);
    expect(missing, `missing operationIds: ${missing.join(", ")}`).toEqual([]);
  });

  it("every Slice-1 success response is the {ok:true,data} envelope with a resolvable data schema", () => {
    const byId = operationsById();
    for (const id of SLICE_OPERATION_IDS) {
      const { op } = byId[id];
      const successCode = Object.keys(op.responses).find((c) => c.startsWith("2"));
      expect(successCode, `${id} has no 2xx response`).toBeTruthy();
      const schema = op.responses[successCode!].content?.["application/json"]?.schema;
      expect(schema?.$ref, `${id} success is not an application/json $ref`).toBeTruthy();
      const resolved = resolveRef(schema.$ref);
      expect(resolved.required, `${id} envelope missing required ok/data`).toEqual(expect.arrayContaining(["ok", "data"]));
      expect(resolved.properties.ok.const, `${id} envelope ok is not const true`).toBe(true);
      // the data payload schema resolves (dangling would throw)
      expect(() => (resolved.properties.data.$ref ? resolveRef(resolved.properties.data.$ref) : resolved.properties.data)).not.toThrow();
    }
  });

  // ── Every documented example conforms to its own schema ───────────────────
  it("every example under components.schemas validates against its schema", () => {
    const failures: string[] = [];
    const walk = (node: any, at: string) => {
      if (!node || typeof node !== "object") return;
      const examples: any[] = Array.isArray(node.examples) ? node.examples : node.example !== undefined ? [node.example] : [];
      for (const [i, ex] of examples.entries()) {
        const errs = validate(node, ex, `${at}#example[${i}]`);
        if (errs.length) failures.push(...errs);
      }
      for (const [k, v] of Object.entries(node)) {
        if (k !== "examples" && k !== "example") walk(v, `${at}.${k}`);
      }
    };
    walk(spec.components.schemas, "components.schemas");
    expect(failures, failures.join("\n")).toEqual([]);
  });

  // ── Request bodies: the cross-platform (iOS + future Android) client contract ─
  describe("request bodies validate as documented", () => {
    it("CreatePropertyRequest — a real create is accepted, a missing date is rejected", () => {
      const s = schemaByName("CreatePropertyRequest");
      expect(validate(s, { postcode: "SE1 7PB", addressId: "prov-abc-123", startsOn: "2026-09-04" })).toEqual([]);
      expect(validate(s, { postcode: "SE1 7PB", addressId: "prov-abc-123" }).length).toBeGreaterThan(0);
    });

    it("AddRoomsRequest — scoped rooms accepted; an unclassified or mistyped room rejected", () => {
      const s = schemaByName("AddRoomsRequest");
      expect(validate(s, {
        rooms: [
          { roomType: "bedroom", displayName: "Sam's room", scope: "PRIVATE", sequence: 0 },
          { roomType: "kitchen", displayName: "Kitchen", scope: "SHARED" },
        ],
        assignPrivateToSelf: true,
      })).toEqual([]);
      // scope is required with no default — an unclassified room fails closed.
      expect(validate(s, { rooms: [{ roomType: "bedroom", displayName: "X" }], assignPrivateToSelf: true }).length).toBeGreaterThan(0);
      // roomType is a closed vocabulary.
      expect(validate(s, { rooms: [{ roomType: "dungeon", displayName: "X", scope: "SHARED" }], assignPrivateToSelf: true }).length).toBeGreaterThan(0);
      // assignPrivateToSelf is required (deliberately not defaulted).
      expect(validate(s, { rooms: [{ roomType: "bedroom", displayName: "X", scope: "SHARED" }] }).length).toBeGreaterThan(0);
    });

    it("UpdateMeRequest — only the name, strictly (additionalProperties:false)", () => {
      const s = schemaByName("UpdateMeRequest");
      expect(validate(s, { fullName: "Ada Lovelace" })).toEqual([]);
      expect(validate(s, {}).length).toBeGreaterThan(0);
      expect(validate(s, { fullName: "Ada", nickname: "Countess" }).length).toBeGreaterThan(0);
    });

    it("ConsentWriteRequest — one decision per type; empty batch and bad enum rejected", () => {
      const s = schemaByName("ConsentWriteRequest");
      expect(validate(s, {
        consents: [
          { type: "TERMS_OF_USE", decision: "GRANTED", documentVersion: "2026-08-16" },
          { type: "PRIVACY_NOTICE", decision: "GRANTED", documentVersion: "2026-08-16" },
          { type: "PRODUCT_UPDATES", decision: "WITHDRAWN" },
        ],
      })).toEqual([]);
      expect(validate(s, { consents: [] }).length).toBeGreaterThan(0); // minItems 1
      expect(validate(s, { consents: [{ type: "BOGUS", decision: "GRANTED" }] }).length).toBeGreaterThan(0); // enum
      expect(validate(s, { consents: [{ type: "TERMS_OF_USE", decision: "GRANTED" }], source: "ACCOUNT_CREATION" }).length).toBeGreaterThan(0); // additionalProperties:false
    });
  });

  // ── Response bodies: what the server returns validates as documented ───────
  describe("response bodies validate as documented", () => {
    it("CapabilitiesResponse — the dark-posture default validates; a wrong apiVersion is rejected", () => {
      const s = schemaByName("CapabilitiesResponse");
      expect(validate(s, {
        ok: true,
        data: {
          apiVersion: "v1",
          minimumClientBuild: 1,
          capabilities: { captureEnabled: false, videoEnabled: false, aiEnabled: false, documentsEnabled: false, betaCohort: false },
        },
      })).toEqual([]);
      expect(validate(s, {
        ok: true,
        data: { apiVersion: "v2", minimumClientBuild: 1, capabilities: { captureEnabled: false, videoEnabled: false, aiEnabled: false, documentsEnabled: false, betaCohort: false } },
      }).length).toBeGreaterThan(0);
    });

    it("MeResponse — a set-up account and an unnamed one (fullName:null) both validate", () => {
      const s = schemaByName("MeResponse");
      expect(validate(s, {
        ok: true,
        data: { fullName: "Ada Lovelace", email: "ada@example.com", consents: [], setup: { profileNameRequired: false, consentRequired: false, setupReady: true } },
      })).toEqual([]);
      expect(validate(s, {
        ok: true,
        data: { fullName: null, email: "ada@example.com", consents: [], setup: { profileNameRequired: true, consentRequired: true, setupReady: false } },
      })).toEqual([]);
      // setup is required
      expect(validate(s, { ok: true, data: { fullName: "Ada", email: "ada@example.com", consents: [] } }).length).toBeGreaterThan(0);
    });

    it("EntryStateResponse — the NO_INSPECTION variant validates; an unknown kind matches no variant", () => {
      const s = schemaByName("EntryStateResponse");
      expect(validate(s, {
        ok: true,
        data: { kind: "NO_INSPECTION", propertyId: UUID, propertyLabel: "12 Rosewood Ave", roomCount: 3 },
      })).toEqual([]);
      expect(validate(s, { ok: true, data: { kind: "SOMETHING_ELSE" } }).length).toBeGreaterThan(0);
    });

    it("ConsentsResponse — the post-write consent state validates; a consent missing decidedAt is rejected", () => {
      const s = schemaByName("ConsentsResponse");
      expect(validate(s, {
        ok: true,
        data: { consents: [{ type: "TERMS_OF_USE", decision: "GRANTED", documentVersion: "2026-08-16", decidedAt: "2026-09-04T17:00:00Z" }] },
      })).toEqual([]);
      expect(validate(s, {
        ok: true,
        data: { consents: [{ type: "TERMS_OF_USE", decision: "GRANTED", documentVersion: "2026-08-16" }] },
      }).length).toBeGreaterThan(0);
    });
  });
});
