import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "vitest";

it("optional loyalty destinations reuse the current shell and remain default-off", () => {
  const shell=readFileSync("src/components/rewards/RewardsShell.tsx","utf8");
  const member=readFileSync("src/app/app/layout.tsx","utf8");
  const business=readFileSync("src/app/partners/portal/layout.tsx","utf8");
  assert.match(shell,/showLoyalty = false/);
  assert.match(shell,/showLoyalty \|\| item\.href !== "\/app\/loyalty"/);
  assert.equal(member.match(/showLoyalty=\{process\.env\.REWARDS_MERCHANT_LOYALTY_ENABLED === "true"\}/g)?.length,2);
  assert.match(business,/process\.env\.REWARDS_MERCHANT_LOYALTY_ENABLED === "true"/);
  assert.match(business,/\["\/partners\/portal\/loyalty", "Loyalty"\]/);
  assert.match(shell,/aria-current=\{isActive \? "page" : undefined\}/);
  // Loyalty is reachable in the menu without displacing the four stable
  // mobile destinations, including rent evidence submission.
  assert.match(shell,/\["\/app", "\/app\/discover", "\/app\/rewards", "\/app\/rent"\]/);
});
