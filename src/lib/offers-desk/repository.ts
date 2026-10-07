import "server-only";

import type { DeskContext } from "./access";
import {
  OffersDeskApiError,
  offersDeskApi,
  type OffersDeskIssuedVoucher,
  type OffersDeskRecipient,
  type OffersDeskStaff,
  type OffersDeskVoucher,
  type OffersDeskVoucherInput,
} from "./api-client";
import { VOUCHER_VALID_UNTIL, findDeskOffer, type DeskOffer } from "./catalogue";
import { voucherCode } from "./codes";
import type { DeskStats } from "./stats";
import type { ContactInput, RecipientInput } from "./validation";

// Provider-neutral Offers Desk repository. Identity Platform authenticates the
// web session; the Rewards API authorises the actor and owns every Cloud SQL
// read/write. No database credential or provider-specific row shape enters the
// web process.

export type IssuedVoucher = OffersDeskIssuedVoucher;
export type VoucherRow = OffersDeskVoucher;
export type RecipientRow = OffersDeskRecipient;
export type DeskStaff = OffersDeskStaff;

export class DeskError extends Error {}

function voucherPayload(offers: readonly DeskOffer[]): OffersDeskVoucherInput[] {
  return offers.map((offer) => ({
    code: voucherCode(),
    partnerId: offer.partnerId,
    offerKey: offer.key,
    partnerName: offer.partnerName,
    offerTitle: offer.title,
    terms: offer.terms,
    validUntil: VOUCHER_VALID_UNTIL,
    offerLimit: offer.limit ?? null,
  }));
}

/** Turns a downstream refusal into words staff can act on, without echoing personal data. */
function explain(error: unknown): DeskError {
  if (error instanceof OffersDeskApiError) {
    if (error.code === "offer_limit_reached") {
      const offer = findDeskOffer(error.offerKey ?? "");
      return new DeskError(`${offer ? `${offer.partnerName}: ${offer.title}` : "That offer"} has reached its people limit.`);
    }
    if (error.code === "duplicate_offer") {
      return new DeskError("This person already has one of those offers.");
    }
    if (error.status === 401) return new DeskError("Please sign in again.");
    if (error.status === 403) return new DeskError("You do not have access to the offers desk.");
  }
  return new DeskError("The voucher result could not be confirmed. Check the existing record before trying again.");
}

const codeClash = (error: unknown) => error instanceof OffersDeskApiError && error.code === "voucher_code_conflict";

export async function createRecipientWithVouchers(
  _ctx: DeskContext,
  input: RecipientInput,
  offers: readonly DeskOffer[],
  submissionKey: string,
) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await offersDeskApi().createRecipient(input, voucherPayload(offers), submissionKey);
    } catch (error) {
      if (codeClash(error)) continue;
      throw explain(error);
    }
  }
  throw new DeskError("The vouchers could not be saved. Please try again.");
}

export async function addVouchers(
  _ctx: DeskContext,
  recipientId: string,
  offers: readonly DeskOffer[],
): Promise<IssuedVoucher[]> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return (await offersDeskApi().addVouchers(recipientId, voucherPayload(offers))).vouchers;
    } catch (error) {
      if (codeClash(error)) continue;
      throw explain(error);
    }
  }
  throw new DeskError("The vouchers could not be saved. Please try again.");
}

export async function setEmailStatus(
  voucherIds: readonly string[],
  status: "sent" | "failed" | "skipped",
): Promise<void> {
  if (voucherIds.length === 0) return;
  // Delivery has already happened (or failed) by this point. A status-write
  // outage must not falsely tell desk staff that a sent email failed.
  await offersDeskApi().setEmailStatus(voucherIds, status).catch(() => undefined);
}

export async function getRecipient(id: string): Promise<RecipientRow | undefined> {
  return (await offersDeskApi().recipient(id)).item ?? undefined;
}

export async function listRecipients(limit = 500): Promise<RecipientRow[]> {
  try {
    return (await offersDeskApi().recipients(limit)).items;
  } catch {
    throw new DeskError("The desk list could not be loaded.");
  }
}

export async function deskOverview(): Promise<{ counts: Map<string, number>; stats: DeskStats }> {
  try {
    const result = await offersDeskApi().overview();
    return { counts: new Map(Object.entries(result.counts)), stats: result.stats };
  } catch {
    throw new DeskError("The desk totals could not be loaded.");
  }
}

/** Ids of people already on the desk with this email or phone (a replay of the same save is not a duplicate). */
export async function findDuplicateRecipients(
  contact: { email?: string; phone?: string },
  submissionKey: string,
): Promise<string[]> {
  if (!contact.email && !contact.phone) return [];
  try {
    return (await offersDeskApi().duplicateRecipients(contact, submissionKey)).recipientIds;
  } catch {
    throw new DeskError("The desk could not check for duplicates. Nothing was saved; please try again.");
  }
}

export async function updateRecipientContact(
  current: RecipientRow,
  contact: ContactInput,
): Promise<RecipientRow> {
  try {
    return (await offersDeskApi().updateRecipient(current.id, contact)).item;
  } catch (error) {
    if (error instanceof OffersDeskApiError && error.status === 404) {
      throw new DeskError("That person could not be found. Reload the page.");
    }
    throw new DeskError("The details could not be saved. Please try again.");
  }
}

/** Records that someone already on the desk spun the wheel or gave feedback. Only ever sets a tick, never clears one. */
export async function markRecipientFlags(
  recipientId: string,
  flags: { spunWheel: boolean; gaveFeedback: boolean },
): Promise<void> {
  if (!flags.spunWheel && !flags.gaveFeedback) return;
  try {
    await offersDeskApi().markRecipientFlags(recipientId, flags);
  } catch {
    throw new DeskError("The activity ticks could not be saved. Please try again.");
  }
}

export async function voidVoucher(_ctx: DeskContext, voucherId: string): Promise<void> {
  try {
    await offersDeskApi().voidVoucher(voucherId);
  } catch {
    throw new DeskError("The voucher could not be voided.");
  }
}

export async function listDeskStaff(): Promise<DeskStaff[]> {
  try {
    return (await offersDeskApi().staff()).items;
  } catch {
    throw new DeskError("The desk staff list could not be loaded.");
  }
}

/** Grants desk access to an existing Accqui account, found by its email. */
export async function grantDeskAccess(_ctx: DeskContext, email: string): Promise<void> {
  try {
    await offersDeskApi().grantStaff(email.toLowerCase());
  } catch (error) {
    if (error instanceof OffersDeskApiError && error.code === "account_not_found") {
      throw new DeskError("No Accqui account uses that email yet. Ask them to sign up at accqui.com first.");
    }
    throw new DeskError("Desk access could not be granted.");
  }
}

export async function revokeDeskAccess(_ctx: DeskContext, userId: string): Promise<void> {
  try {
    await offersDeskApi().revokeStaff(userId);
  } catch {
    throw new DeskError("Desk access could not be removed.");
  }
}

/** Vouchers for a verified member email. The API authorises the lookup against the session. */
export async function vouchersForEmail(email: string): Promise<VoucherRow[]> {
  try {
    return (await offersDeskApi().memberVouchers(email.toLowerCase())).items
      .filter((item) => item.status !== "void")
      .sort((a, b) => a.issuedAt.localeCompare(b.issuedAt));
  } catch {
    return [];
  }
}
