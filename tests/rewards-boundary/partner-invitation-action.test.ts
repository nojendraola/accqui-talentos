import { describe, expect, it } from "vitest";
import { acceptPartnerInvitation } from "@/app/partners/invitations/actions";

describe("retired partner invitation action", () => {
  it("always fails closed and directs the business to normal GCP account activation", async () => {
    const form = new FormData();
    form.set("token", "legacy-token-must-not-be-consumed");
    await expect(acceptPartnerInvitation({ ok: false, code: "idle", message: "" }, form)).resolves.toEqual({
      ok: false,
      code: "retired",
      message: "Invitation links are no longer used. Ask Accqui to activate your business account, then sign in normally.",
    });
  });
});
