// Invoices list (admin → Rechnungen): URL parameters, database filter and monthly totals (pure, unit-tested).
import type { Prisma } from "@prisma/client";
import { berlinDateKey, berlinLocalToDate } from "@/lib/pricing/dates";

export const INVOICE_PAGE_SIZE = 50;
export const INVOICE_FILTERS = ["paid", "open", "cancelled", "storno"] as const;
export type InvoiceFilter = (typeof INVOICE_FILTERS)[number];

export type InvoiceListParams = {
  q: string;
  status: InvoiceFilter | null;
  companyId: string | null;
  month: string; // YYYY-MM (Berlin), "all" = every month
  page: number;
};

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export function currentMonth(now: Date): string {
  return berlinDateKey(now).slice(0, 7);
}

export function parseInvoiceListParams(sp: Record<string, string | string[] | undefined>, now: Date): InvoiceListParams {
  const status = one(sp.status);
  const month = one(sp.month);
  const page = Number(one(sp.page));
  return {
    q: one(sp.q).trim().slice(0, 80),
    status: (INVOICE_FILTERS as readonly string[]).includes(status) ? (status as InvoiceFilter) : null,
    companyId: one(sp.company) || null,
    month: month === "all" || /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : currentMonth(now),
    page: Number.isInteger(page) && page > 1 && page < 10_000 ? page : 1,
  };
}

/** [start, end) of a Berlin calendar month as instants. */
export function monthRange(month: string): { start: Date; end: Date } {
  const [y, m] = month.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  return { start: berlinLocalToDate(`${month}-01T00:00`)!, end: berlinLocalToDate(`${next}-01T00:00`)! };
}

/** "2026-11" → "November 2026" */
export function monthLabel(month: string): string {
  const names = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
  const [y, m] = month.split("-").map(Number);
  return `${names[m - 1]} ${y}`;
}

/** The previous `count` months, newest first, starting with `month`. */
export function recentMonths(month: string, count: number): string[] {
  let [y, m] = month.split("-").map(Number);
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return out;
}

export function statusWhere(s: InvoiceFilter): Prisma.InvoiceWhereInput {
  switch (s) {
    case "paid":
      return { kind: "INVOICE", storno: { is: null }, paidAt: { not: null } };
    case "open":
      return { kind: "INVOICE", storno: { is: null }, paidAt: null };
    case "cancelled":
      return { kind: "INVOICE", storno: { isNot: null } };
    case "storno":
      return { kind: "STORNO" };
  }
}

/** Filter without the status (used for the monthly totals and the tab counts). */
export function baseInvoiceWhere(f: InvoiceListParams, allowedBrandIds: string[] | "all"): Prisma.InvoiceWhereInput {
  const and: Prisma.InvoiceWhereInput[] = [];
  if (allowedBrandIds !== "all") and.push({ brandId: { in: allowedBrandIds } });
  if (f.companyId) and.push({ companyId: f.companyId });
  if (f.month !== "all") {
    const { start, end } = monthRange(f.month);
    and.push({ issuedAt: { gte: start, lt: end } });
  }
  for (const word of f.q.split(/\s+/).filter(Boolean)) {
    const c = { contains: word, mode: "insensitive" as const };
    and.push({
      OR: [
        { number: c },
        { booking: { code: c } },
        { booking: { plate: c } },
        { booking: { billingCompany: c } },
        { booking: { customer: { OR: [{ firstName: c }, { lastName: c }, { email: c }] } } },
      ],
    });
  }
  return and.length ? { AND: and } : {};
}

export function buildInvoiceWhere(f: InvoiceListParams, allowedBrandIds: string[] | "all"): Prisma.InvoiceWhereInput {
  const base = baseInvoiceWhere(f, allowedBrandIds);
  return f.status ? { AND: [base, statusWhere(f.status)] } : base;
}

// ───────── Totals ─────────

export type TotalsRow = { kind: "INVOICE" | "STORNO"; netCents: number; vatCents: number; grossCents: number; paidAt: Date | null; hasStorno: boolean };
type Sum = { count: number; netCents: number; vatCents: number; grossCents: number };
const zero = (): Sum => ({ count: 0, netCents: 0, vatCents: 0, grossCents: 0 });
const add = (s: Sum, r: TotalsRow) => {
  s.count += 1;
  s.netCents += r.netCents;
  s.vatCents += r.vatCents;
  s.grossCents += r.grossCents;
};

/**
 * Totals of a set of invoices (e.g. one month):
 * invoices = all invoices issued, stornos = all storno invoices (negative), balance = invoices + stornos
 * (what the tax advisor books), open/paid = current invoices without a storno.
 */
export function summarizeInvoices(rows: TotalsRow[]) {
  const t = { invoices: zero(), stornos: zero(), balance: zero(), paid: zero(), open: zero() };
  for (const r of rows) {
    add(t.balance, r);
    if (r.kind === "STORNO") add(t.stornos, r);
    else {
      add(t.invoices, r);
      if (!r.hasStorno) add(r.paidAt ? t.paid : t.open, r);
    }
  }
  return t;
}
