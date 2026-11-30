// Revenue reports (pure, unit-tested). Money in integer cents, days are Berlin calendar days "YYYY-MM-DD".
//
// Revenue = money received, by PAYMENT date (decided 2026-11-30, like the Tageskasse):
// - Bar / EC / Online: Payment rows (PAID or REFUNDED) by paidAt, minus what was refunded on them;
// - Partner: confirmed bookings paid through a portal (payment method PARTNER) by ARRIVAL date, gross price,
//   with the portal commission shown separately (portals settle monthly; there is no payment row).
// Gross amounts (inkl. MwSt.).

export type RevenueMethod = "CASH" | "EC" | "ONLINE" | "PARTNER";
export type RevenueSource = "WEBSITE" | "PHONE" | "PARTNER_PORTAL" | "XPARK";

export type RevenueRow = {
  day: string;
  method: RevenueMethod;
  source: RevenueSource;
  brandId: string;
  cents: number;
  commissionCents: number;
  count: number;
};

export const METHOD_LABEL: Record<RevenueMethod, string> = { CASH: "Bar", EC: "EC-Karte", ONLINE: "Online (Stripe)", PARTNER: "Partner" };
export const SOURCE_LABEL: Record<RevenueSource, string> = { WEBSITE: "Website", PHONE: "Telefon / WhatsApp", PARTNER_PORTAL: "Partner-Portal", XPARK: "X-Park" };

/** 1234567 → "12.345,67 €" (with thousands separator, for report figures). */
export function euroDe(cents: number): string {
  const sign = cents < 0 ? "−" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${String(abs % 100).padStart(2, "0")} €`;
}

// ───────── Days ─────────

const toUtc = (key: string) => {
  const [y, m, d] = key.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};
const fromUtc = (ts: number) => new Date(ts).toISOString().slice(0, 10);

export function addDays(key: string, n: number): string {
  return fromUtc(toUtc(key) + n * 86_400_000);
}

/** Every day from `from` to `to`, both included. */
export function dayRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = toUtc(from), end = toUtc(to); t <= end; t += 86_400_000) out.push(fromUtc(t));
  return out;
}

export function isDayKey(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && fromUtc(toUtc(s)) === s;
}

/** Revenue per day for the given days (missing days = 0). */
export function dailyTotals(rows: Pick<RevenueRow, "day" | "cents">[], days: string[]): number[] {
  const by = new Map<string, number>();
  for (const r of rows) by.set(r.day, (by.get(r.day) ?? 0) + r.cents);
  return days.map((d) => by.get(d) ?? 0);
}

// ───────── Chart maths ─────────

export const RANGES = { "1W": 7, "1M": 30, "3M": 91, "6M": 182, "1J": 365 } as const;
export type RangeKey = keyof typeof RANGES;

/** Trailing 7-day average for each index (fewer days at the very start). */
export function movingAverage(values: number[], window = 7): number[] {
  const out: number[] = [];
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= window) sum -= values[i - window];
    out.push(sum / Math.min(i + 1, window));
  }
  return out;
}

export type RangeStats = {
  totalCents: number;
  prevTotalCents: number;
  changeCents: number;
  /** null when the previous period had no revenue */
  changePct: number | null;
  avgPerDayCents: number;
  best: { index: number; cents: number } | null;
};

/** Stats of the last `days` values vs the `days` before them. */
export function rangeStats(values: number[], days: number): RangeStats {
  const cur = values.slice(-days);
  const prev = values.slice(-2 * days, -days);
  const total = cur.reduce((s, v) => s + v, 0);
  const prevTotal = prev.reduce((s, v) => s + v, 0);
  let best: RangeStats["best"] = null;
  cur.forEach((v, i) => {
    if (v > 0 && (!best || v > best.cents)) best = { index: values.length - cur.length + i, cents: v };
  });
  return {
    totalCents: total,
    prevTotalCents: prevTotal,
    changeCents: total - prevTotal,
    changePct: prevTotal > 0 ? ((total - prevTotal) / prevTotal) * 100 : null,
    avgPerDayCents: Math.round(total / Math.max(1, cur.length)),
    best,
  };
}

export type Candle = { start: number; end: number; open: number; close: number; high: number; low: number };

/**
 * Candles on the 7-day average: one per day for ranges up to a month, one per week above.
 * open = average before the bucket, close = average at its last day, high/low = extremes in between.
 * `from` = index of the first value shown.
 */
export function candles(avg: number[], from: number, days: number): Candle[] {
  const size = days <= 31 ? 1 : 7;
  const out: Candle[] = [];
  for (let s = from; s < avg.length; s += size) {
    const e = Math.min(avg.length - 1, s + size - 1);
    const open = avg[Math.max(0, s - 1)];
    const slice = avg.slice(s, e + 1);
    out.push({ start: s, end: e, open, close: avg[e], high: Math.max(open, ...slice), low: Math.min(open, ...slice) });
  }
  return out;
}

// ───────── Breakdowns ─────────

export type Part<K extends string> = { key: K; cents: number; commissionCents: number; count: number };

function group<K extends string>(rows: RevenueRow[], key: (r: RevenueRow) => K): Part<K>[] {
  const m = new Map<K, Part<K>>();
  for (const r of rows) {
    const k = key(r);
    const p = m.get(k) ?? { key: k, cents: 0, commissionCents: 0, count: 0 };
    p.cents += r.cents;
    p.commissionCents += r.commissionCents;
    p.count += r.count;
    m.set(k, p);
  }
  return [...m.values()].filter((p) => p.cents !== 0 || p.count > 0).sort((a, b) => b.cents - a.cents);
}

export function summarizeRevenue(rows: RevenueRow[]) {
  const total = rows.reduce((s, r) => s + r.cents, 0);
  const commission = rows.reduce((s, r) => s + r.commissionCents, 0);
  return {
    totalCents: total,
    commissionCents: commission,
    netAfterCommissionCents: total - commission,
    count: rows.reduce((s, r) => s + r.count, 0),
    byMethod: group(rows, (r) => r.method),
    bySource: group(rows, (r) => r.source),
    byBrand: group(rows, (r) => r.brandId),
  };
}

/** Width of a bar in % of the largest part (0–100, at least 1 for a non-zero part). */
export function barPct(cents: number, max: number): number {
  if (max <= 0 || cents <= 0) return 0;
  return Math.max(1, Math.round((cents / max) * 1000) / 10);
}

// ───────── Period filter (Auswertung) ─────────

export type ReportParams = { from: string; to: string; brandId: string | null };

/** Default = current Berlin month up to today; invalid or reversed dates fall back to it. Max 2 years. */
export function parseReportParams(sp: Record<string, string | string[] | undefined>, today: string): ReportParams {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const monthStart = `${today.slice(0, 7)}-01`;
  let from = one(sp.from);
  let to = one(sp.to);
  if (!isDayKey(from)) from = monthStart;
  if (!isDayKey(to)) to = today;
  if (from > to || dayRange(from, to).length > 731) {
    from = monthStart;
    to = today;
  }
  return { from, to, brandId: one(sp.brand) || null };
}
