import { describe, expect, it } from "vitest";
import { calculatePrice, DEFAULT_DYNAMIC_TIERS, parseTiers, peakOccupancyPct, readTiers, surchargeForOccupancy } from "../lib/pricing";

describe("occupancy surcharge", () => {
  it("highest reached tier wins (70 % → +10 %, 90 % → +20 %)", () => {
    const t = DEFAULT_DYNAMIC_TIERS;
    expect(surchargeForOccupancy(t, 69)).toBe(0);
    expect(surchargeForOccupancy(t, 70)).toBe(10);
    expect(surchargeForOccupancy(t, 89)).toBe(10);
    expect(surchargeForOccupancy(t, 90)).toBe(20);
    expect(surchargeForOccupancy(t, 130)).toBe(20);
  });
  it("peak over the stay days; no capacity = 0", () => {
    expect(peakOccupancyPct([50, 85, 60], 100)).toBe(85);
    expect(peakOccupancyPct([50], 0)).toBe(0);
  });
  it("reads stored tiers defensively", () => {
    expect(readTiers(null)).toEqual(DEFAULT_DYNAMIC_TIERS);
    expect(readTiers([{ minPct: 90, surchargePct: 20 }, { minPct: 70, surchargePct: 10 }, { minPct: "x" }])).toEqual(DEFAULT_DYNAMIC_TIERS);
    expect(readTiers([])).toEqual([]);
  });
  it("parses the admin form", () => {
    const f: Record<string, string> = { minPct_0: "90", pct_0: "20", minPct_1: "70", pct_1: "10" };
    expect(parseTiers((n) => f[n] ?? "")).toEqual({ ok: true, tiers: DEFAULT_DYNAMIC_TIERS });
    expect(parseTiers((n) => ({ minPct_0: "70", pct_0: "" })[n] ?? "").ok).toBe(false);
    expect(parseTiers((n) => ({ minPct_0: "70", pct_0: "5", minPct_1: "70", pct_1: "9" })[n] ?? "").ok).toBe(false);
  });
});

describe("calculatePrice with surcharge", () => {
  const base = {
    arrival: new Date("2026-12-01T10:00:00+01:00"),
    departure: new Date("2026-12-07T10:00:00+01:00"), // 7 days
    adults: 2, kids: 0, seatBaby: 0, seatKind: 0, seatBoost: 0, oversize: true,
    table: { dayPriceCents: Array.from({ length: 30 }, (_, i) => [1500, 1900, 2300, 2700, 3100, 3500, 3900][i] ?? 9900), extraDayCents: 300 },
    settings: { personsIncluded: 3, extraPersonPriceCents: 1000, kidsCountAsPerson: true, seatsEnabled: true, seatPriceCents: 0, oversizeSurchargePct: 25 },
    now: new Date("2026-11-20T10:00:00Z"),
  };
  it("adds the surcharge to the parking line, rounded to whole euros; oversize on top of it", () => {
    const r = calculatePrice({ ...base, parkingSurchargePct: 10 });
    expect(r.lines[0].totalCents).toBe(4300); // 39 € + 10 % = 42,90 → 43 €
    expect(r.lines[1].totalCents).toBe(1075); // 25 % of 43 €
    expect(r.parkingSurchargePct).toBe(10);
  });
  it("0 % leaves the price unchanged", () => {
    expect(calculatePrice(base).lines[0].totalCents).toBe(3900);
    expect(calculatePrice(base).parkingSurchargePct).toBe(0);
  });
});
