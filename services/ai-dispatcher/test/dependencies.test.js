import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);

// These Google clients use CommonJS uuid.v4() for request identifiers and
// multipart boundaries. Exercise resolution from each actual consumer so a
// nested vulnerable copy or an incompatible ESM-only override cannot hide.
for (const consumer of ["gaxios", "google-gax", "teeny-request"]) {
  const consumerRequire = createRequire(require.resolve(consumer));
  const uuid = consumerRequire("uuid");

  test(`${consumer}: UUID override preserves CommonJS v4`, () => {
    const value = uuid.v4();
    assert.equal(uuid.validate(value), true);
    assert.equal(uuid.version(value), 4);
    assert.notEqual(uuid.v4(), value);
  });

  test(`${consumer}: undersized buffers and invalid offsets are rejected`, () => {
    for (const generate of [uuid.v3, uuid.v5]) {
      assert.throws(() => generate("accqui", uuid.v5.DNS, new Uint8Array(15)), RangeError);
      assert.throws(() => generate("accqui", uuid.v5.DNS, new Uint8Array(16), -1), RangeError);
    }
    assert.throws(() => uuid.v6({}, new Uint8Array(15)), RangeError);
    assert.throws(() => uuid.v6({}, new Uint8Array(16), -1), RangeError);
  });
}
