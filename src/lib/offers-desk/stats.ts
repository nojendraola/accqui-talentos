// Live numbers for the desk's stats bar, worked out from vouchers that are not
// void. Pure, so the counting is tested without a database.

export type VoucherFact = {
  readonly offerKey: string;
  readonly partnerId: string;
  readonly recipientId: string;
  readonly emailStatus: string;
};

export type DeskStats = {
  readonly people: number;
  /** People who spun the wheel (the tick on their record), not raw spins. */
  readonly spun: number;
  readonly feedback: number;
  readonly vouchers: number;
  /** People with at least one voucher emailed. */
  readonly emailed: number;
  readonly topPartner?: { readonly id: string; readonly name: string; readonly count: number };
};

export function countByOffer(facts: readonly VoucherFact[], offerKeys: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>(offerKeys.map((key) => [key, 0]));
  for (const fact of facts) counts.set(fact.offerKey, (counts.get(fact.offerKey) ?? 0) + 1);
  return counts;
}

/** Totals from the vouchers. Ties for the top partner go to the one listed first on the showcase. */
export function summariseVouchers(
  facts: readonly VoucherFact[],
  partners: readonly { readonly id: string; readonly name: string }[],
): Pick<DeskStats, "vouchers" | "emailed" | "topPartner"> {
  const perPartner = new Map<string, number>();
  const emailed = new Set<string>();
  for (const fact of facts) {
    perPartner.set(fact.partnerId, (perPartner.get(fact.partnerId) ?? 0) + 1);
    if (fact.emailStatus === "sent") emailed.add(fact.recipientId);
  }
  let top: DeskStats["topPartner"];
  for (const partner of partners) {
    const count = perPartner.get(partner.id) ?? 0;
    if (count > 0 && (!top || count > top.count)) top = { id: partner.id, name: partner.name, count };
  }
  return { vouchers: facts.length, emailed: emailed.size, ...(top ? { topPartner: top } : {}) };
}
