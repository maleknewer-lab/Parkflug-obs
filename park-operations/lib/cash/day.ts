// Tageskasse (pure, unit-tested): totals of one Berlin day per register (= company), Bar & EC per
// employee, what each driver still holds, and the day-closing math. Money in integer cents.
// Bar/EC come from the employees' collections (CashEntry), Online from Stripe payments by payment date,
// Partner from partner bookings by arrival date (minus commission, settled monthly).

export type CashEntryRow = {
  kind: "PAYMENT" | "HANDOVER";
  method: "CASH" | "EC" | "ONLINE" | "PARTNER";
  amountCents: number;
  userId: string;
  userName: string;
};
export type OnlineRow = { amountCents: number; refundedCents: number };
/** `channel` = name of the booking's channel (Phase 8); bookings without one are grouped by source. */
export type PartnerRow = { source: "PARTNER_PORTAL" | "XPARK" | "WEBSITE" | "PHONE"; channel?: string | null; priceCents: number; commissionCents: number | null };

export type EmployeeCash = { userId: string; name: string; payments: number; cashCents: number; ecCents: number; handedOverCents: number; holdingCents: number };

export function summarizeDay(entries: CashEntryRow[], online: OnlineRow[], partner: PartnerRow[]) {
  const pay = entries.filter((e) => e.kind === "PAYMENT");
  const sum = (rows: { amountCents: number }[]) => rows.reduce((s, r) => s + r.amountCents, 0);
  const cashCents = sum(pay.filter((e) => e.method === "CASH"));
  const ecCents = sum(pay.filter((e) => e.method === "EC"));
  const onlineCents = sum(online);
  const onlineRefundedCents = online.reduce((s, r) => s + r.refundedCents, 0);
  const partnerCents = partner.reduce((s, r) => s + r.priceCents, 0);
  const partnerCommissionCents = partner.reduce((s, r) => s + (r.commissionCents ?? 0), 0);

  const byUser = new Map<string, EmployeeCash>();
  for (const e of entries) {
    const u = byUser.get(e.userId) ?? { userId: e.userId, name: e.userName, payments: 0, cashCents: 0, ecCents: 0, handedOverCents: 0, holdingCents: 0 };
    if (e.kind === "HANDOVER") u.handedOverCents += e.amountCents;
    else {
      u.payments++;
      if (e.method === "CASH") u.cashCents += e.amountCents;
      if (e.method === "EC") u.ecCents += e.amountCents;
    }
    byUser.set(e.userId, u);
  }
  const employees = [...byUser.values()]
    .map((u) => ({ ...u, holdingCents: Math.max(0, u.cashCents - u.handedOverCents) }))
    .sort((a, b) => a.name.localeCompare(b.name, "de"));

  const partnerBySource = new Map<string, { bookings: number; cents: number; commissionCents: number }>();
  for (const p of partner) {
    const key = p.channel ?? p.source;
    const g = partnerBySource.get(key) ?? { bookings: 0, cents: 0, commissionCents: 0 };
    g.bookings++;
    g.cents += p.priceCents;
    g.commissionCents += p.commissionCents ?? 0;
    partnerBySource.set(key, g);
  }

  return {
    totalCents: cashCents + ecCents + onlineCents + partnerCents,
    payments: pay.length + online.length + partner.length,
    cashCents,
    ecCents,
    onlineCents,
    onlineRefundedCents,
    partnerCents,
    partnerCommissionCents,
    employees,
    partnerBySource: [...partnerBySource.entries()].map(([source, g]) => ({ source, ...g })),
  };
}

/** Expected cash in the register at closing = opening float (Wechselgeld) + cash taken that day. */
export function closingMath(openingFloatCents: number, cashCents: number, countedCents: number) {
  const expectedCents = openingFloatCents + cashCents;
  return { expectedCents, differenceCents: countedCents - expectedCents };
}

/** Register key in URLs/forms: a company id, or "none" for brands without a company. */
export type RegisterKey = string;
export const NO_COMPANY = "none";
export const registerCompanyId = (key: RegisterKey): string | null => (key === NO_COMPANY ? null : key);

/** Which day a role may look at (CLAUDE.md: admin any day, Büro and Fahrer today only). */
export function allowedDay(scope: "any-day" | "today" | "own-today", requested: string | null, today: string): string {
  if (scope !== "any-day" || !requested) return today;
  return requested > today ? today : requested;
}
