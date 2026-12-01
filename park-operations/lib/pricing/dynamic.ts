// Price surcharge by lot occupancy (Phase 7.3). Pure, unit-tested in tests/dynamic-pricing.test.ts.
// Per brand: on/off + tiers "from X % occupancy → +Y % on the parking price". The occupancy that counts
// is the HIGHEST occupancy of the rate's lot on any day of the stay (the new car not included).
// Applied to every new booking, website and staff (Fawaz 2026-12-01); stored on the booking and kept on edits.

export type DynamicTier = { minPct: number; surchargePct: number };

/** Fawaz 2026-12-01: from 70 % occupancy +10 %, from 90 % +20 %. */
export const DEFAULT_DYNAMIC_TIERS: DynamicTier[] = [
  { minPct: 70, surchargePct: 10 },
  { minPct: 90, surchargePct: 20 },
];

export const MAX_TIERS = 4;

/** Stored JSON → clean tiers (invalid rows dropped, sorted by threshold). null/garbage → defaults. */
export function readTiers(json: unknown): DynamicTier[] {
  if (!Array.isArray(json)) return DEFAULT_DYNAMIC_TIERS;
  const tiers = json
    .map((t) => ({ minPct: Number((t as DynamicTier)?.minPct), surchargePct: Number((t as DynamicTier)?.surchargePct) }))
    .filter((t) => Number.isInteger(t.minPct) && t.minPct >= 1 && t.minPct <= 100 && Number.isInteger(t.surchargePct) && t.surchargePct >= 1 && t.surchargePct <= 100);
  return tiers.sort((a, b) => a.minPct - b.minPct).slice(0, MAX_TIERS);
}

/** Admin form rows (minPct_i / pct_i, blank rows ignored) → tiers, or a German error. */
export function parseTiers(get: (name: string) => string): { ok: true; tiers: DynamicTier[] } | { ok: false; error: string } {
  const tiers: DynamicTier[] = [];
  for (let i = 0; i < MAX_TIERS; i++) {
    const a = get(`minPct_${i}`).trim();
    const b = get(`pct_${i}`).trim();
    if (a === "" && b === "") continue;
    const minPct = /^\d{1,3}$/.test(a) ? Number(a) : NaN;
    const surchargePct = /^\d{1,3}$/.test(b) ? Number(b) : NaN;
    if (!(minPct >= 1 && minPct <= 100)) return { ok: false, error: `Stufe ${i + 1}: Auslastung 1–100 %` };
    if (!(surchargePct >= 1 && surchargePct <= 100)) return { ok: false, error: `Stufe ${i + 1}: Aufschlag 1–100 %` };
    if (tiers.some((t) => t.minPct === minPct)) return { ok: false, error: `Auslastung ${minPct} % doppelt` };
    tiers.push({ minPct, surchargePct });
  }
  return { ok: true, tiers: tiers.sort((x, y) => x.minPct - y.minPct) };
}

/** Surcharge in % for an occupancy (0 when below every tier). The highest reached tier wins. */
export function surchargeForOccupancy(tiers: DynamicTier[], occupancyPct: number): number {
  let pct = 0;
  for (const t of tiers) if (occupancyPct >= t.minPct && t.surchargePct > pct) pct = t.surchargePct;
  return pct;
}

/** Highest occupancy (%) over the stay days. capacity 0 = unknown → 0 (no surcharge). */
export function peakOccupancyPct(carsPerDay: number[], capacity: number): number {
  if (capacity <= 0 || carsPerDay.length === 0) return 0;
  return Math.round((Math.max(...carsPerDay) / capacity) * 100);
}
