// Seasonal price lists (Phase 7.1). Pure, unit-tested in tests/season.test.ts.
// Every rate has a base price list (valid all year) plus optional season lists. The season is chosen by
// the ARRIVAL day (Berlin calendar). Overlapping seasons: the one with the higher priority wins (= the
// upper one in the admin list); equal priority → the first in the given order. A season that has no
// price table for a rate falls back to the base list.
import { berlinDateKey } from "./dates";
import type { PriceTableInput } from "./types";

export type SeasonRangeInput = {
  /** "YYYY-MM-DD" */
  start: string;
  /** "YYYY-MM-DD", inclusive */
  end: string;
  /** true = repeats every year: only month + day count (01.11 – 31.03 wraps over New Year) */
  yearly: boolean;
};

export type SeasonInput = {
  id: string;
  name: string;
  active: boolean;
  priority: number;
  ranges: SeasonRangeInput[];
};

/** Does the range cover the Berlin day "YYYY-MM-DD"? */
export function rangeCovers(r: SeasonRangeInput, dayKey: string): boolean {
  if (!r.yearly) return dayKey >= r.start && dayKey <= r.end;
  const md = dayKey.slice(5);
  const from = r.start.slice(5);
  const to = r.end.slice(5);
  return from <= to ? md >= from && md <= to : md >= from || md <= to;
}

/** The season that applies on that day (null = base list). */
export function pickSeason<S extends SeasonInput>(seasons: S[], dayKey: string): S | null {
  let best: S | null = null;
  for (const s of seasons) {
    if (!s.active || !s.ranges.some((r) => rangeCovers(r, dayKey))) continue;
    if (!best || s.priority > best.priority) best = s;
  }
  return best;
}

export type TableRow = PriceTableInput & { seasonId: string | null };

/** Price table for an arrival: season table if the arrival's season has one for this rate, else the base table. */
export function pickPriceTable<S extends SeasonInput>(
  tables: TableRow[],
  seasons: S[],
  arrival: Date,
): { table: TableRow; season: S | null } | null {
  const base = tables.find((t) => t.seasonId === null) ?? null;
  const season = pickSeason(seasons, berlinDateKey(arrival));
  const own = season ? tables.find((t) => t.seasonId === season.id) : undefined;
  if (own) return { table: own, season };
  return base ? { table: base, season: null } : null;
}

/**
 * A price list changed by a percentage (copy base list + 20 %, or "all + 5 %").
 * roundEuro = round every price to whole euros (as in ParkFlug's lists); otherwise to cents.
 * Prices never drop below 1 cent.
 */
export function adjustTable(table: PriceTableInput, pct: number, roundEuro: boolean): PriceTableInput {
  const f = (c: number) => {
    const v = (c * (100 + pct)) / 100;
    return Math.max(1, roundEuro ? Math.round(v / 100) * 100 : Math.round(v));
  };
  return { dayPriceCents: table.dayPriceCents.map(f), extraDayCents: f(table.extraDayCents) };
}

/** "YYYY-MM-DD" of a @db.Date column (stored as UTC midnight). */
export const dateColumnKey = (d: Date) => d.toISOString().slice(0, 10);

/**
 * 12-month calendar bar for the admin: from the first of the current month, one entry per day with the
 * winning season id (or null). Kept pure so the bar on the page always matches the price logic.
 */
export function seasonCalendar<S extends SeasonInput>(seasons: S[], from: Date, days = 365): { key: string; seasonId: string | null }[] {
  const out: { key: string; seasonId: string | null }[] = [];
  const start = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate());
  for (let i = 0; i < days; i++) {
    const key = new Date(start + i * 86_400_000).toISOString().slice(0, 10);
    out.push({ key, seasonId: pickSeason(seasons, key)?.id ?? null });
  }
  return out;
}
