import "server-only";

import { deskDb, type DeskContext } from "./access";
import { DESK_OFFERS, VOUCHER_VALID_UNTIL, findDeskOffer, type DeskOffer } from "./catalogue";
import { voucherCode } from "./codes";
import { countByOffer, summariseVouchers, type DeskStats, type VoucherFact } from "./stats";
import { duplicateIds } from "./contact";
import type { ContactInput, RecipientInput } from "./validation";

// All desk reads and writes. Callers have already passed requireOffersDesk();
// this module never decides who may act. Error messages never contain a
// person's details, only offer names.

export type IssuedVoucher = {
  readonly id: string;
  readonly code: string;
  readonly offerKey: string;
  /** The snapshot saved with the voucher, when known; otherwise the catalogue is used. */
  readonly partnerName?: string;
  readonly offerTitle?: string;
  readonly terms?: string;
};
export type VoucherRow = {
  readonly id: string;
  readonly code: string;
  readonly offerKey: string;
  readonly partnerName: string;
  readonly offerTitle: string;
  readonly terms: string;
  readonly validUntil: string;
  readonly status: "issued" | "redeemed" | "void";
  readonly emailStatus: "not_sent" | "sent" | "failed" | "skipped";
  readonly issuedAt: string;
};
export type RecipientRow = {
  readonly id: string;
  readonly fullName: string | null;
  readonly email: string | null;
  readonly phone: string | null;
  readonly address: string | null;
  readonly spunWheel: boolean;
  readonly gaveFeedback: boolean;
  readonly emailConsent: boolean;
  readonly marketingConsent: boolean;
  readonly notes: string | null;
  readonly createdAt: string;
  readonly vouchers: readonly VoucherRow[];
};

export class DeskError extends Error {}

type RawVoucher = {
  id: string; code: string; offer_key: string; partner_name: string; offer_title: string; terms: string;
  valid_until: string; status: VoucherRow["status"]; email_status: VoucherRow["emailStatus"]; issued_at: string;
};
type RawRecipient = {
  id: string; full_name: string | null; email: string | null; phone: string | null; address: string | null;
  spun_wheel: boolean; gave_feedback: boolean; email_consent: boolean; marketing_consent: boolean;
  notes: string | null; created_at: string; offer_vouchers?: RawVoucher[];
};

const VOUCHER_COLUMNS = "id, code, offer_key, partner_name, offer_title, terms, valid_until, status, email_status, issued_at";
const RECIPIENT_COLUMNS = `id, full_name, email, phone, address, spun_wheel, gave_feedback, email_consent, marketing_consent, notes, created_at, offer_vouchers(${VOUCHER_COLUMNS})`;

function voucher(raw: RawVoucher): VoucherRow {
  return {
    id: raw.id, code: raw.code, offerKey: raw.offer_key, partnerName: raw.partner_name, offerTitle: raw.offer_title,
    terms: raw.terms, validUntil: raw.valid_until, status: raw.status, emailStatus: raw.email_status, issuedAt: raw.issued_at,
  };
}

function recipient(raw: RawRecipient): RecipientRow {
  return {
    id: raw.id, fullName: raw.full_name, email: raw.email, phone: raw.phone, address: raw.address,
    spunWheel: raw.spun_wheel, gaveFeedback: raw.gave_feedback, emailConsent: raw.email_consent,
    marketingConsent: raw.marketing_consent, notes: raw.notes, createdAt: raw.created_at,
    vouchers: (raw.offer_vouchers ?? []).map(voucher).sort((a, b) => a.issuedAt.localeCompare(b.issuedAt)),
  };
}

function voucherPayload(offers: readonly DeskOffer[]) {
  return offers.map((offer) => ({
    code: voucherCode(),
    partner_id: offer.partnerId,
    offer_key: offer.key,
    partner_name: offer.partnerName,
    offer_title: offer.title,
    terms: offer.terms,
    valid_until: VOUCHER_VALID_UNTIL,
    offer_limit: offer.limit ?? null,
  }));
}

/** Turns a database refusal into words staff can act on, without echoing anyone's details. */
function explain(error: { message?: string; code?: string } | null): DeskError {
  const message = error?.message ?? "";
  const limit = /offers_desk_limit_reached:([a-z0-9:-]+)/.exec(message);
  if (limit) {
    const offer = findDeskOffer(limit[1] ?? "");
    return new DeskError(`${offer ? `${offer.partnerName}: ${offer.title}` : "That offer"} has reached its people limit.`);
  }
  if (error?.code === "23505" && message.includes("offer_vouchers_one_per_person_idx")) {
    return new DeskError("This person already has one of those offers.");
  }
  return new DeskError("The vouchers could not be saved. Nothing was issued; please try again.");
}

const codeClash = (error: { message?: string; code?: string } | null) =>
  error?.code === "23505" && (error.message ?? "").includes("offer_vouchers_code_key");

export async function createRecipientWithVouchers(ctx: DeskContext, input: RecipientInput, offers: readonly DeskOffer[], submissionKey: string) {
  const recipientPayload = {
    full_name: input.fullName ?? "", email: input.email ?? "", phone: input.phone ?? "", address: input.address ?? "",
    notes: input.notes ?? "", spun_wheel: input.spunWheel, gave_feedback: input.gaveFeedback,
    email_consent: input.emailConsent, marketing_consent: input.marketingConsent, submission_key: submissionKey,
  };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { data, error } = await deskDb().rpc("offers_desk_create_recipient", {
      p_recipient: recipientPayload, p_created_by: ctx.userId, p_vouchers: voucherPayload(offers),
    });
    if (codeClash(error)) continue;
    if (error) throw explain(error);
    const rows = (data ?? []) as { recipient_id: string; voucher_id: string; voucher_code: string; voucher_offer_key: string; replayed: boolean }[];
    const first = rows[0];
    if (!first) throw new DeskError("The vouchers could not be saved. Please try again.");
    return {
      recipientId: first.recipient_id,
      replayed: first.replayed,
      vouchers: rows.map((row) => ({ id: row.voucher_id, code: row.voucher_code, offerKey: row.voucher_offer_key })),
    };
  }
  throw new DeskError("The vouchers could not be saved. Please try again.");
}

export async function addVouchers(ctx: DeskContext, recipientId: string, offers: readonly DeskOffer[]): Promise<IssuedVoucher[]> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { data, error } = await deskDb().rpc("offers_desk_issue", {
      p_recipient_id: recipientId, p_issued_by: ctx.userId, p_vouchers: voucherPayload(offers),
    });
    if (codeClash(error)) continue;
    if (error) throw explain(error);
    return ((data ?? []) as { voucher_id: string; voucher_code: string; voucher_offer_key: string }[])
      .map((row) => ({ id: row.voucher_id, code: row.voucher_code, offerKey: row.voucher_offer_key }));
  }
  throw new DeskError("The vouchers could not be saved. Please try again.");
}

export async function setEmailStatus(voucherIds: readonly string[], status: "sent" | "failed" | "skipped"): Promise<void> {
  if (voucherIds.length === 0) return;
  await deskDb().from("offer_vouchers")
    .update({ email_status: status, ...(status === "sent" ? { email_sent_at: new Date().toISOString() } : {}) })
    .in("id", [...voucherIds]);
}

export async function getRecipient(id: string): Promise<RecipientRow | undefined> {
  const { data } = await deskDb().from("offer_recipients").select(RECIPIENT_COLUMNS).eq("id", id).maybeSingle();
  return data ? recipient(data as RawRecipient) : undefined;
}

export async function listRecipients(limit = 500): Promise<RecipientRow[]> {
  const { data, error } = await deskDb().from("offer_recipients").select(RECIPIENT_COLUMNS).order("created_at", { ascending: false }).limit(limit);
  if (error) throw new DeskError("The desk list could not be loaded.");
  return ((data ?? []) as RawRecipient[]).map(recipient);
}

/** Every voucher that is not void, reduced to what the counters and stats need. */
async function activeVoucherFacts(): Promise<VoucherFact[]> {
  const { data, error } = await deskDb().from("offer_vouchers")
    .select("offer_key, partner_id, recipient_id, email_status").neq("status", "void").limit(20_000);
  if (error) throw new DeskError("The offer counts could not be loaded.");
  return ((data ?? []) as { offer_key: string; partner_id: string; recipient_id: string; email_status: string }[])
    .map((row) => ({ offerKey: row.offer_key, partnerId: row.partner_id, recipientId: row.recipient_id, emailStatus: row.email_status }));
}

const OFFER_KEYS = DESK_OFFERS.map((offer) => offer.key);
const PARTNERS = [...new Map(DESK_OFFERS.map((offer) => [offer.partnerId, { id: offer.partnerId, name: offer.partnerName }])).values()];

/** Vouchers given per offer (void ones excluded), for the limit counters and the wheel. */
export async function issuedCounts(): Promise<Map<string, number>> {
  return countByOffer(await activeVoucherFacts(), OFFER_KEYS);
}

async function countPeople(flag?: "spun_wheel" | "gave_feedback"): Promise<number> {
  const query = deskDb().from("offer_recipients").select("id", { count: "exact", head: true });
  const { count, error } = await (flag ? query.eq(flag, true) : query);
  if (error) throw new DeskError("The desk totals could not be loaded.");
  return count ?? 0;
}

/** The limit counters and the stats bar, counted in the database rather than from the (capped) people list. */
export async function deskOverview(): Promise<{ counts: Map<string, number>; stats: DeskStats }> {
  const [facts, people, spun, feedback] = await Promise.all([
    activeVoucherFacts(), countPeople(), countPeople("spun_wheel"), countPeople("gave_feedback"),
  ]);
  return { counts: countByOffer(facts, OFFER_KEYS), stats: { people, spun, feedback, ...summariseVouchers(facts, PARTNERS) } };
}

/** Ids of people already on the desk with this email or phone (a replay of the same save is not a duplicate). */
export async function findDuplicateRecipients(contact: { email?: string; phone?: string }, submissionKey: string): Promise<string[]> {
  if (!contact.email && !contact.phone) return [];
  const { data, error } = await deskDb().from("offer_recipients")
    .select("id, email, phone, submission_key").or("email.not.is.null,phone.not.is.null").limit(10_000);
  if (error) throw new DeskError("The desk could not check for duplicates. Nothing was saved; please try again.");
  return duplicateIds((data ?? []) as { id: string; email: string | null; phone: string | null; submission_key: string }[], contact, submissionKey);
}

/** Corrects a person's contact details. Agreement times follow the ticks, as the table's checks require. */
export async function updateRecipientContact(current: RecipientRow, contact: ContactInput): Promise<RecipientRow> {
  const now = new Date().toISOString();
  const { error } = await deskDb().from("offer_recipients").update({
    full_name: contact.fullName ?? null,
    email: contact.email ?? null,
    phone: contact.phone ?? null,
    address: contact.address ?? null,
    email_consent: contact.emailConsent,
    ...(contact.emailConsent !== current.emailConsent ? { email_consent_at: contact.emailConsent ? now : null } : {}),
    marketing_consent: contact.marketingConsent,
    ...(contact.marketingConsent !== current.marketingConsent ? { marketing_consent_at: contact.marketingConsent ? now : null } : {}),
  }).eq("id", current.id);
  if (error) throw new DeskError("The details could not be saved. Please try again.");
  const updated = await getRecipient(current.id);
  if (!updated) throw new DeskError("That person could not be found. Reload the page.");
  return updated;
}

/** Records that someone already on the desk spun the wheel or gave feedback. Only ever sets a tick, never clears one. */
export async function markRecipientFlags(recipientId: string, flags: { spunWheel: boolean; gaveFeedback: boolean }): Promise<void> {
  const update = { ...(flags.spunWheel ? { spun_wheel: true } : {}), ...(flags.gaveFeedback ? { gave_feedback: true } : {}) };
  if (Object.keys(update).length === 0) return;
  await deskDb().from("offer_recipients").update(update).eq("id", recipientId);
}

export async function voidVoucher(ctx: DeskContext, voucherId: string): Promise<void> {
  const { error } = await deskDb().from("offer_vouchers")
    .update({ status: "void", voided_by: ctx.userId, voided_at: new Date().toISOString() })
    .eq("id", voucherId).neq("status", "void");
  if (error) throw new DeskError("The voucher could not be voided.");
}

export type DeskStaff = { readonly userId: string; readonly email: string; readonly grantedAt: string };

export async function listDeskStaff(): Promise<DeskStaff[]> {
  const { data } = await deskDb().from("offers_desk_staff").select("user_id, email, granted_at").is("revoked_at", null).order("granted_at");
  return ((data ?? []) as { user_id: string; email: string; granted_at: string }[])
    .map((row) => ({ userId: row.user_id, email: row.email, grantedAt: row.granted_at }));
}

/** Grants desk access to an existing Accqui account, found by its email. */
export async function grantDeskAccess(ctx: DeskContext, email: string): Promise<void> {
  const db = deskDb();
  // Exact, case-insensitive match: escape LIKE wildcards so "%" or "_" in the
  // typed address can never match somebody else's account.
  const exact = email.trim().replace(/[\\%_]/g, (char) => `\\${char}`);
  const { data: profile } = await db.from("profiles").select("id, email").ilike("email", exact).limit(1).maybeSingle();
  const account = profile as { id: string; email: string } | null;
  if (!account) throw new DeskError("No Accqui account uses that email yet. Ask them to sign up at accqui.com first.");
  const { error } = await db.from("offers_desk_staff").upsert({
    user_id: account.id, email: account.email.toLowerCase(), granted_by: ctx.userId,
    granted_at: new Date().toISOString(), revoked_by: null, revoked_at: null,
  });
  if (error) throw new DeskError("Desk access could not be granted.");
}

export async function revokeDeskAccess(ctx: DeskContext, userId: string): Promise<void> {
  const { error } = await deskDb().from("offers_desk_staff")
    .update({ revoked_by: ctx.userId, revoked_at: new Date().toISOString() }).eq("user_id", userId).is("revoked_at", null);
  if (error) throw new DeskError("Desk access could not be removed.");
}

/** Vouchers given to a verified email, for that person's Rent Rewards portal. */
export async function vouchersForEmail(email: string): Promise<VoucherRow[]> {
  const { data, error } = await deskDb().from("offer_recipients")
    .select(`offer_vouchers(${VOUCHER_COLUMNS})`).eq("email", email.toLowerCase()).limit(50);
  if (error) return [];
  return ((data ?? []) as { offer_vouchers?: RawVoucher[] }[])
    .flatMap((row) => (row.offer_vouchers ?? []).map(voucher))
    .filter((item) => item.status !== "void")
    .sort((a, b) => a.issuedAt.localeCompare(b.issuedAt));
}
