// Untracked probe (excluded from commits): exercises Cal webhook signature
// verification + payload parsing. Run: npx tsx scripts/verify-cal-webhook.ts
import { createHmac } from "node:crypto";
import { verifyCalSignature, parseCalBooking } from "@/lib/cal/webhook";

let bad = false;
const ok = (c: boolean, m: string) => { console.log((c ? "ok  : " : "FAIL: ") + m); if (!c) bad = true; };

// ---- Signature ----
const secret = "cal-test-secret-0123456789";
const body = JSON.stringify({ triggerEvent: "BOOKING_CREATED", payload: { uid: "abc" } });
const sig = createHmac("sha256", secret).update(body, "utf8").digest("hex");
ok(verifyCalSignature(secret, sig, body) === true, "valid signature accepted");
ok(verifyCalSignature(secret, sig, body + "tamper") === false, "tampered body rejected");
ok(verifyCalSignature("wrong-secret", sig, body) === false, "wrong secret rejected");
ok(verifyCalSignature(secret, "deadbeef", body) === false, "wrong signature rejected");
ok(verifyCalSignature(secret, "", body) === false, "empty signature rejected");
ok(verifyCalSignature("", sig, body) === false, "empty secret rejected");

// ---- Payload parsing (Cal v2-ish shape) ----
const parsed = parseCalBooking({
  uid: "bk_abc123",
  startTime: "2026-07-01T10:00:00.000Z",
  attendees: [{ email: "candidate@example.com", name: "Aisha" }],
  metadata: { interviewId: "11111111-1111-1111-1111-111111111111", videoCallUrl: "https://meet.example/x" },
  responses: {},
  location: "integrations:daily",
});
ok(parsed.uid === "bk_abc123", "uid extracted");
ok(parsed.startTime === "2026-07-01T10:00:00.000Z", "startTime extracted");
ok(parsed.attendeeEmail === "candidate@example.com", "attendee email extracted");
ok(parsed.interviewId === "11111111-1111-1111-1111-111111111111", "interviewId from metadata extracted");
ok(parsed.meetingUrl === "https://meet.example/x", "meeting URL extracted");

// Numeric bookingId + responses-based interviewId + missing fields degrade to null.
const parsed2 = parseCalBooking({ bookingId: 4321, responses: { interviewId: { value: "22222222-2222-2222-2222-222222222222" } } });
ok(parsed2.uid === "4321", "numeric bookingId coerced to string");
ok(parsed2.interviewId === "22222222-2222-2222-2222-222222222222", "interviewId from responses.value extracted");
ok(parsed2.startTime === null && parsed2.attendeeEmail === null, "missing fields are null (no throw)");

if (bad) { console.error("\nCAL WEBHOOK PROBE FAILED"); process.exit(1); }
console.log("\nALL CAL WEBHOOK ASSERTIONS PASSED");
