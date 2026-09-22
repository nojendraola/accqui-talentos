import assert from "node:assert/strict";
import test from "node:test";

import {
  assessDisabledTenant,
  DESIRED_TENANTS,
  tenantId,
} from "../../scripts/gcp/ensure-product-staging-tenants.mjs";

test("tenant contract defines separate Careers and Rewards silos", () => {
  assert.deepEqual(DESIRED_TENANTS.map(({ product }) => product), ["careers", "rewards"]);
  assert.equal(new Set(DESIRED_TENANTS.map(({ displayName }) => displayName)).size, 2);
});

test("disabled staging tenant requires every fail-closed control", () => {
  const tenant = {
    name: "projects/example/tenants/example-tenant",
    disableAuth: true,
    allowPasswordSignup: false,
    enableEmailLinkSignin: false,
    client: {
      permissions: {
        disabledUserSignup: true,
        disabledUserDeletion: true,
      },
    },
  };
  assert.equal(tenantId(tenant), "example-tenant");
  assert.equal(assessDisabledTenant(tenant).ready, true);

  tenant.client.permissions.disabledUserSignup = false;
  assert.equal(assessDisabledTenant(tenant).ready, false);
});
