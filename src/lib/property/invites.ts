// Invitation view types.
//
// Pure, and separate from `invite-actions.ts` because that is a "use server"
// module where every export becomes a callable action — a type exported there
// compiles to a runtime identifier that does not exist, which is a 500 on any
// page importing it.

export interface PendingInvite {
  id: string;
  invitedEmail: string;
  /** The occupancy start the inviter proposed. Server-validated at mint time. */
  startsOn: string;
  expiresAt: string;
}

/**
 * What an UNAUTHENTICATED holder of an invite link may be told.
 *
 * Only whether the link is live. No address, no household, no inviter — the
 * person holding a forwarded link is not necessarily the person it was sent to,
 * and nothing here should confirm that a particular property exists.
 */
export type InviteeView =
  | { valid: false }
  | { valid: true; expiresAt: string };

/** "This link works until 27 August." */
export function formatInviteExpiry(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
  });
}

/**
 * The share message. Deliberately says what the link DOES and never names the
 * address — invites travel through WhatsApp and group chats, and the address is
 * the one thing that turns a stray forward into a disclosure.
 */
export function inviteShareText(url: string): string {
  return (
    "I'm documenting the condition of our place on Accqui so we've got proof " +
    "of how we found it. Join our household here: " + url
  );
}
