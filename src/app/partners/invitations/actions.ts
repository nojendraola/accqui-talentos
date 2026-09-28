"use server";

type ActionState = { ok: boolean; code: string; message: string };

/**
 * Legacy invitation links are intentionally retired. V1 business access is
 * created directly by a Rewards super admin against an existing Identity
 * Platform UID and stored solely in Cloud SQL.
 */
export async function acceptPartnerInvitation(
  _previous: ActionState,
  _formData: FormData,
): Promise<ActionState> {
  return {
    ok: false,
    code: "retired",
    message: "Invitation links are no longer used. Ask Accqui to activate your business account, then sign in normally.",
  };
}
