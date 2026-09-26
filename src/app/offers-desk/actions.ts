"use server";

import { randomInt, randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { DeskAccessError, requireDeskSuperAdmin, requireOffersDesk } from "@/lib/offers-desk/access";
import { DESK_OFFERS, findDeskOffer } from "@/lib/offers-desk/catalogue";
import { emailVouchers, type EmailOutcome } from "@/lib/offers-desk/email";
import {
  DeskError,
  addVouchers,
  createRecipientWithVouchers,
  findDuplicateRecipients,
  getRecipient,
  grantDeskAccess,
  issuedCounts,
  markRecipientFlags,
  revokeDeskAccess,
  updateRecipientContact,
  voidVoucher,
} from "@/lib/offers-desk/repository";
import {
  parseContact,
  parseFlags,
  parseOffers,
  parseRecipient,
  parseResendKey,
  parseSubmissionKey,
  parseUuid,
} from "@/lib/offers-desk/validation";
import { wheelOffers } from "@/lib/offers-desk/wheel";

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
  /** The next resend key: the same one after a failure (a retry sends once), a fresh one after a send. */
  nextResendKey?: string;
  /** The email or phone is already on the desk, so nothing was saved. */
  duplicate?: boolean;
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

/**
 * The "Add a person" form. It saves a new person, or, when staff choose the
 * person the desk already has with that email or phone, adds the offers to
 * them instead of creating a second record.
 */
export async function saveAtDesk(_previous: DeskActionState, form: FormData): Promise<DeskActionState> {
  return form.get("intent") === "existing" ? addToPersonOnDesk(form) : issueToNewPerson(form);
}

async function issueToNewPerson(form: FormData): Promise<DeskActionState> {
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

    if (form.get("differentPerson") !== "on") {
      const duplicates = await findDuplicateRecipients(person.value, submitted.value);
      if (duplicates.length > 0) {
        // Refresh the desk so the person they match is on screen to add the offers to.
        revalidatePath("/offers-desk");
        return {
          ok: false,
          duplicate: true,
          message: "This email or phone number is already on the desk. Add the offers to that person, or tick “This is a different person”.",
          nextSubmissionKey: retryKey,
        };
      }
    }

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

/** Adds the ticked offers to someone already on the desk, from the duplicate warning. Their saved details are kept. */
async function addToPersonOnDesk(form: FormData): Promise<DeskActionState> {
  const submitted = parseSubmissionKey(form);
  const retryKey = submitted.ok ? submitted.value : randomUUID();
  try {
    const ctx = await requireOffersDesk();
    const recipientId = parseUuid(form, "recipientId");
    if (!recipientId.ok) return { ok: false, message: recipientId.error, nextSubmissionKey: retryKey };
    const offers = parseOffers(form);
    if (!offers.ok) return { ok: false, message: offers.error, nextSubmissionKey: retryKey };
    const person = await getRecipient(recipientId.value);
    if (!person) return { ok: false, message: "That person could not be found. Reload the page.", nextSubmissionKey: retryKey };

    const issued = await addVouchers(ctx, person.id, offers.value);
    await markRecipientFlags(person.id, parseFlags(form));
    const email = await emailVouchers(person, issued);
    revalidatePath("/offers-desk");
    return {
      ok: true,
      message: `Added to ${person.fullName ?? "their record"}. ${emailMessage[email]}`,
      issued: summarise(issued),
      email,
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

const resendMessage: Record<EmailOutcome, string> = {
  sent: "Their vouchers were emailed again.",
  failed: "The email could not be sent. Check the address and try again.",
  skipped: "No email was sent.",
};

/** Fixes a mistyped name, email, phone or address. A new or corrected email gets their vouchers resent. */
export async function updatePersonDetails(_previous: DeskActionState, form: FormData): Promise<DeskActionState> {
  const resend = parseResendKey(form);
  const retryKey = resend.ok ? resend.value : randomUUID();
  try {
    await requireOffersDesk();
    if (!resend.ok) return { ok: false, message: resend.error, nextResendKey: retryKey };
    const recipientId = parseUuid(form, "recipientId");
    if (!recipientId.ok) return { ok: false, message: recipientId.error, nextResendKey: retryKey };
    const contact = parseContact(form);
    if (!contact.ok) return { ok: false, message: contact.error, nextResendKey: retryKey };
    const before = await getRecipient(recipientId.value);
    if (!before) return { ok: false, message: "That person could not be found. Reload the page.", nextResendKey: retryKey };

    const after = await updateRecipientContact(before, contact.value);
    revalidatePath("/offers-desk");
    const vouchers = after.vouchers.filter((voucher) => voucher.status === "issued");
    const newAddress = Boolean(after.email) && (after.email !== before.email || !before.emailConsent);
    if (!newAddress || !after.emailConsent || vouchers.length === 0) {
      return { ok: true, message: "Details saved.", nextResendKey: randomUUID() };
    }
    const email = await emailVouchers(after, vouchers, resend.value);
    return {
      ok: email === "sent",
      message: `Details saved. ${email === "sent" ? "Their vouchers were emailed to the new address." : resendMessage[email]}`,
      email,
      nextResendKey: email === "failed" ? retryKey : randomUUID(),
    };
  } catch (error) {
    return { ...failure(error), nextResendKey: retryKey };
  }
}

/** Emails someone's vouchers again, for example when the first email never arrived. */
export async function resendPersonVouchers(_previous: DeskActionState, form: FormData): Promise<DeskActionState> {
  const resend = parseResendKey(form);
  const retryKey = resend.ok ? resend.value : randomUUID();
  try {
    await requireOffersDesk();
    if (!resend.ok) return { ok: false, message: resend.error, nextResendKey: retryKey };
    const recipientId = parseUuid(form, "recipientId");
    if (!recipientId.ok) return { ok: false, message: recipientId.error, nextResendKey: retryKey };
    const person = await getRecipient(recipientId.value);
    if (!person) return { ok: false, message: "That person could not be found. Reload the page.", nextResendKey: retryKey };
    if (!person.email || !person.emailConsent) {
      return { ok: false, message: "Add their email and tick the email agreement (Edit details) first.", nextResendKey: retryKey };
    }
    const vouchers = person.vouchers.filter((voucher) => voucher.status === "issued");
    if (vouchers.length === 0) return { ok: false, message: "They have no vouchers to send.", nextResendKey: retryKey };

    const email = await emailVouchers(person, vouchers, resend.value);
    revalidatePath("/offers-desk");
    return { ok: email === "sent", message: resendMessage[email], email, nextResendKey: email === "failed" ? retryKey : randomUUID() };
  } catch (error) {
    return { ...failure(error), nextResendKey: retryKey };
  }
}

export type SpinResult = { ok: true; segments: string[]; winner: string } | { ok: false; message: string };

/**
 * Spins the desk wheel. The winner is picked here, from counts read now, with
 * equal odds across every offer that still has places, so the wheel cannot
 * land on a full offer and a browser cannot choose its own prize.
 */
export async function spinWheel(): Promise<SpinResult> {
  try {
    await requireOffersDesk();
    const counts = await issuedCounts();
    const open = wheelOffers(DESK_OFFERS.map((offer) => ({ key: offer.key, limit: offer.limit, issued: counts.get(offer.key) ?? 0 })));
    const winner = open[randomInt(Math.max(open.length, 1))];
    if (!winner) return { ok: false, message: "Every offer has reached its limit, so there is nothing left to win." };
    return { ok: true, segments: open.map((offer) => offer.key), winner: winner.key };
  } catch (error) {
    return { ok: false, message: failure(error).message };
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
