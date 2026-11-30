import { describe, expect, it } from "vitest";
import {
  addDays,
  barPct,
  candles,
  dailyTotals,
  dayRange,
  isDayKey,
  movingAverage,
  parseReportParams,
  rangeStats,
  summarizeRevenue,
  type RevenueRow,
} from "@/lib/reports/revenue";

describe("days", () => {
  it("adds days across months, years and DST", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-29", -1)).toBe("2026-03-28");
    expect(addDays("2024-02-28", 1)).toBe("2024-02-29");
  });
  it("lists a range and validates keys", () => {
    expect(dayRange("2026-10-24", "2026-10-27")).toEqual(["2026-10-24", "2026-10-25", "2026-10-26", "2026-10-27"]);
    expect(dayRange("2026-10-27", "2026-10-24")).toEqual([]);
    expect(isDayKey("2026-02-30")).toBe(false);
    expect(isDayKey("2026-02-28")).toBe(true);
  });
  it("fills missing days with 0 and adds rows of the same day", () => {
    expect(dailyTotals([{ day: "2026-11-02", cents: 500 }, { day: "2026-11-02", cents: 250 }], dayRange("2026-11-01", "2026-11-03"))).toEqual([0, 750, 0]);
  });
});

describe("chart maths", () => {
  it("moving average over 7 days (shorter at the start)", () => {
    const a = movingAverage([7, 7, 7, 7, 7, 7, 7, 14]);
    expect(a[0]).toBe(7);
    expect(a[6]).toBe(7);
    expect(a[7]).toBe(8);
  });
  it("compares the range with the previous period", () => {
    const v = [100, 100, 100, 200, 300, 0];
    const s = rangeStats(v, 3);
    expect(s).toMatchObject({ totalCents: 500, prevTotalCents: 300, changeCents: 200, avgPerDayCents: 167 });
    expect(s.changePct).toBeCloseTo(66.67, 1);
    expect(s.best).toEqual({ index: 4, cents: 300 });
    expect(rangeStats([0, 0, 5], 1).changePct).toBeNull();
    expect(rangeStats([0, 0, 0], 2).best).toBeNull();
  });
  it("makes daily candles up to a month and weekly candles above", () => {
    const avg = Array.from({ length: 60 }, (_, i) => i);
    const daily = candles(avg, 30, 30);
    expect(daily).toHaveLength(30);
    expect(daily[0]).toEqual({ start: 30, end: 30, open: 29, close: 30, high: 30, low: 29 });
    const weekly = candles(avg, 4, 56);
    expect(weekly).toHaveLength(8);
    expect(weekly[0]).toEqual({ start: 4, end: 10, open: 3, close: 10, high: 10, low: 3 });
    expect(weekly.at(-1)!.end).toBe(59);
  });
});

describe("summarizeRevenue", () => {
  const r = (o: Partial<RevenueRow>): RevenueRow => ({ day: "2026-11-01", method: "CASH", source: "PHONE", brandId: "b1", cents: 1000, commissionCents: 0, count: 1, ...o });
  it("totals, commission and the three breakdowns (largest first)", () => {
    const s = summarizeRevenue([
      r({}),
      r({ method: "ONLINE", source: "WEBSITE", cents: 5000, count: 2 }),
      r({ method: "PARTNER", source: "PARTNER_PORTAL", brandId: "b2", cents: 3000, commissionCents: 600 }),
      r({ method: "CASH", source: "PARTNER_PORTAL", cents: 500 }),
    ]);
    expect(s).toMatchObject({ totalCents: 9500, commissionCents: 600, netAfterCommissionCents: 8900, count: 5 });
    expect(s.byMethod.map((p) => [p.key, p.cents])).toEqual([["ONLINE", 5000], ["PARTNER", 3000], ["CASH", 1500]]);
    expect(s.bySource.map((p) => p.key)).toEqual(["WEBSITE", "PARTNER_PORTAL", "PHONE"]);
    expect(s.bySource[1]).toMatchObject({ cents: 3500, commissionCents: 600, count: 2 });
    expect(s.byBrand.map((p) => [p.key, p.cents])).toEqual([["b1", 6500], ["b2", 3000]]);
  });
  it("bar widths", () => {
    expect(barPct(500, 1000)).toBe(50);
    expect(barPct(1, 100000)).toBe(1);
    expect(barPct(0, 100)).toBe(0);
    expect(barPct(5, 0)).toBe(0);
  });
});

describe("report params", () => {
  it("defaults to the current month up to today", () => {
    expect(parseReportParams({}, "2026-11-30")).toEqual({ from: "2026-11-01", to: "2026-11-30", brandId: null });
  });
  it("accepts a valid period and a brand, rejects reversed or too long ones", () => {
    expect(parseReportParams({ from: "2026-01-01", to: "2026-03-31", brand: "b1" }, "2026-11-30")).toEqual({ from: "2026-01-01", to: "2026-03-31", brandId: "b1" });
    expect(parseReportParams({ from: "2026-05-01", to: "2026-04-01" }, "2026-11-30").from).toBe("2026-11-01");
    expect(parseReportParams({ from: "2020-01-01", to: "2026-04-01" }, "2026-11-30").from).toBe("2026-11-01");
    expect(parseReportParams({ from: "junk" }, "2026-11-30").from).toBe("2026-11-01");
  });
});

describe("euroDe", () => {
  it("formats with thousands separator", async () => {
    const { euroDe } = await import("@/lib/reports/revenue");
    expect(euroDe(1087489)).toBe("10.874,89 €");
    expect(euroDe(-52705)).toBe("−527,05 €");
    expect(euroDe(0)).toBe("0,00 €");
  });
});
