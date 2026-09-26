"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { DeskAccessError, requireDeskSuperAdmin, requireOffersDesk } from "@/lib/offers-desk/access";
import { findDeskOffer } from "@/lib/offers-desk/catalogue";
import { emailVouchers, type EmailOutcome } from "@/lib/offers-desk/email";
import {
  DeskError,
  addVouchers,
  createRecipientWithVouchers,
  getRecipient,
  grantDeskAccess,
  revokeDeskAccess,
  voidVoucher,
} from "@/lib/offers-desk/repository";
import { parseOffers, parseRecipient, parseSubmissionKey, parseUuid } from "@/lib/offers-desk/validation";

// Every action re-checks desk access itself: a server action can be called
// without ever loading the page, so the page's own check protects nothing here.

export type IssuedSummary = { code: string; partnerName: string; offerTitle: string };
export type DeskActionState = {
  ok: boolean;
  message: string;
  issued?: IssuedSummary[];
  email?: EmailOutcome;
  /** A fresh key for the next person, so a double tap can never save twice. */
  nextSubmissionKey?: string;
};

function failure(error: unknown): DeskActionState {
  if (error instanceof DeskAccessError || error instanceof DeskError) return { ok: false, message: error.message };
  return { ok: false, message: "Something went wrong. Nothing was saved; please try again." };
}

const summarise = (vouchers: { code: string; offerKey: string }[]): IssuedSummary[] => vouchers.map((voucher) => {
  const offer = findDeskOffer(voucher.offerKey);
  return { code: voucher.code, partnerName: offer?.partnerName ?? "", offerTitle: offer?.title ?? "" };
});

const emailMessage: Record<EmailOutcome, string> = {
  sent: "The voucher email is on its way.",
  failed: "The voucher email could not be sent; the vouchers are saved.",
  skipped: "No email was sent (no address, or they did not agree to email).",
};

export async function issueToNewPerson(_previous: DeskActionState, form: FormData): Promise<DeskActionState> {
  // A failed save is retried under the SAME key, so if it had in fact been
  // saved, the retry replays it instead of creating a second person.
  const submitted = parseSubmissionKey(form);
  const retryKey = submitted.ok ? submitted.value : randomUUID();
  try {
    const ctx = await requireOffersDesk();
    if (!submitted.ok) return { ok: false, message: submitted.error, nextSubmissionKey: retryKey };
    const person = parseRecipient(form);
    if (!person.ok) return { ok: false, message: person.error, nextSubmissionKey: retryKey };
    const offers = parseOffers(form);
    if (!offers.ok) return { ok: false, message: offers.error, nextSubmissionKey: retryKey };

    const saved = await createRecipientWithVouchers(ctx, person.value, offers.value, submitted.value);
    // A replayed submission already had its email sent (or skipped) the first time.
    const email = saved.replayed ? undefined : await emailVouchers({
      id: saved.recipientId, fullName: person.value.fullName, email: person.value.email, emailConsent: person.value.emailConsent,
    }, saved.vouchers);
    revalidatePath("/offers-desk");
    return {
      ok: true,
      message: `${saved.replayed ? "Already saved. " : "Saved. "}${email ? emailMessage[email] : ""}`.trim(),
      issued: summarise(saved.vouchers),
      ...(email ? { email } : {}),
      nextSubmissionKey: randomUUID(),
    };
  } catch (error) {
    return { ...failure(error), nextSubmissionKey: retryKey };
  }
}

export async function issueToExistingPerson(_previous: DeskActionState, form: FormData): Promise<DeskActionState> {
  try {
    const ctx = await requireOffersDesk();
    const recipientId = parseUuid(form, "recipientId");
    if (!recipientId.ok) return { ok: false, message: recipientId.error };
    const offers = parseOffers(form);
    if (!offers.ok) return { ok: false, message: offers.error };
    const person = await getRecipient(recipientId.value);
    if (!person) return { ok: false, message: "That person could not be found. Reload the page." };

    const issued = await addVouchers(ctx, person.id, offers.value);
    const email = await emailVouchers(person, issued);
    revalidatePath("/offers-desk");
    return { ok: true, message: `Added. ${emailMessage[email]}`, issued: summarise(issued), email };
  } catch (error) {
    return failure(error);
  }
}

export async function voidDeskVoucher(_previous: DeskActionState, form: FormData): Promise<DeskActionState> {
  try {
    const ctx = await requireDeskSuperAdmin();
    const voucherId = parseUuid(form, "voucherId");
    if (!voucherId.ok) return { ok: false, message: voucherId.error };
    await voidVoucher(ctx, voucherId.value);
    revalidatePath("/offers-desk");
    return { ok: true, message: "Voucher voided. It no longer counts towards the offer's limit." };
  } catch (error) {
    return failure(error);
  }
}

export async function grantDesk(_previous: DeskActionState, form: FormData): Promise<DeskActionState> {
  try {
    const ctx = await requireDeskSuperAdmin();
    const email = form.get("email");
    if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) {
      return { ok: false, message: "Enter the email address of their Accqui account." };
    }
    await grantDeskAccess(ctx, email.trim());
    revalidatePath("/offers-desk");
    return { ok: true, message: "Desk access granted. They can now open accqui.com/offers-desk, and nothing else in admin." };
  } catch (error) {
    return failure(error);
  }
}

export async function revokeDesk(_previous: DeskActionState, form: FormData): Promise<DeskActionState> {
  try {
    const ctx = await requireDeskSuperAdmin();
    const userId = parseUuid(form, "userId");
    if (!userId.ok) return { ok: false, message: userId.error };
    await revokeDeskAccess(ctx, userId.value);
    revalidatePath("/offers-desk");
    return { ok: true, message: "Desk access removed." };
  } catch (error) {
    return failure(error);
  }
}
