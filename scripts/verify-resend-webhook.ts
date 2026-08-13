// Untracked probe (excluded from commits): exercises the Svix signature
// verification used by the Resend bounce/complaint webhook.
// Run: npx tsx scripts/verify-resend-webhook.ts
import { createHmac } from "node:crypto";
import { verifySvixSignature } from "@/lib/email/svix";

let bad = false;
const ok = (c: boolean, m: string) => { console.log((c ? "ok  : " : "FAIL: ") + m); if (!c) bad = true; };

const secret = "whsec_" + Buffer.from("a-test-signing-secret-0123456789").toString("base64");
const id = "msg_2abc";
const ts = "1700000000";
const body = JSON.stringify({ type: "email.bounced", data: { to: ["x@example.com"] } });

const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
const sig = createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest("base64");

ok(verifySvixSignature(secret, id, ts, body, "v1," + sig) === true, "valid signature accepted");
ok(verifySvixSignature(secret, id, ts, body, "v2,foo v1," + sig) === true, "accepts when one of several entries matches");
ok(verifySvixSignature(secret, id, ts, body + "tampered", "v1," + sig) === false, "tampered body rejected");
ok(verifySvixSignature(secret, id, ts, body, "v1,AAAAAAAAAAAAAAAAAAAAAA==") === false, "wrong signature rejected");
ok(verifySvixSignature(secret, "other-id", ts, body, "v1," + sig) === false, "wrong svix-id rejected");
ok(verifySvixSignature(secret, id, ts, body, "") === false, "empty signature header rejected");
ok(verifySvixSignature("", id, ts, body, "v1," + sig) === false, "empty secret rejected");

if (bad) { console.error("\nWEBHOOK PROBE FAILED"); process.exit(1); }
console.log("\nALL WEBHOOK ASSERTIONS PASSED");
