import { describe, expect, it } from "vitest";
import { adjustTable, pickPriceTable, pickSeason, rangeCovers, seasonCalendar, type SeasonInput } from "../lib/pricing";
import { PARKFLUG_PRICES, PARKFLUG_SEASONS } from "../prisma/parkflug-prices";

const winter: SeasonInput = { id: "w", name: "Winter", active: true, priority: 1, ranges: [{ start: "2026-11-01", end: "2027-03-31", yearly: true }] };
const summer: SeasonInput = { id: "s", name: "Sommer", active: true, priority: 2, ranges: [{ start: "2026-04-01", end: "2026-10-31", yearly: true }] };
const xmas: SeasonInput = { id: "x", name: "Weihnachten", active: true, priority: 5, ranges: [{ start: "2026-12-20", end: "2027-01-06", yearly: false }] };

describe("season ranges", () => {
  it("yearly ranges repeat and wrap over New Year", () => {
    const r = winter.ranges[0];
    expect(rangeCovers(r, "2030-01-15")).toBe(true);
    expect(rangeCovers(r, "2029-11-01")).toBe(true);
    expect(rangeCovers(r, "2029-03-31")).toBe(true);
    expect(rangeCovers(r, "2029-04-01")).toBe(false);
    expect(rangeCovers(summer.ranges[0], "2031-07-01")).toBe(true);
    expect(rangeCovers(summer.ranges[0], "2031-11-01")).toBe(false);
  });
  it("one-off ranges only cover their dates", () => {
    expect(rangeCovers(xmas.ranges[0], "2026-12-24")).toBe(true);
    expect(rangeCovers(xmas.ranges[0], "2027-12-24")).toBe(false);
  });
  it("higher priority wins on overlap; inactive seasons are ignored", () => {
    expect(pickSeason([winter, summer, xmas], "2026-12-24")?.id).toBe("x");
    expect(pickSeason([winter, summer, { ...xmas, active: false }], "2026-12-24")?.id).toBe("w");
    expect(pickSeason([summer], "2026-12-24")).toBeNull();
  });
});

describe("pickPriceTable", () => {
  const base = { seasonId: null, dayPriceCents: [100], extraDayCents: 1 };
  const sum = { seasonId: "s", dayPriceCents: [200], extraDayCents: 2 };
  it("uses the season table by arrival day (Berlin)", () => {
    // 31.03. 23:30 Berlin (CEST) = 21:30 UTC → still winter; 01.04. 00:30 Berlin → summer
    expect(pickPriceTable([base, sum], [winter, summer], new Date("2027-03-31T21:30:00Z"))?.table).toBe(base);
    expect(pickPriceTable([base, sum], [winter, summer], new Date("2027-03-31T22:30:00Z"))?.table).toBe(sum);
  });
  it("falls back to the base list when the season has no table", () => {
    const r = pickPriceTable([base, sum], [winter, summer], new Date("2027-01-10T10:00:00Z"));
    expect(r?.table).toBe(base);
    expect(r?.season).toBeNull();
  });
  it("null without a base table and without a season table", () => {
    expect(pickPriceTable([sum], [winter, summer], new Date("2027-01-10T10:00:00Z"))).toBeNull();
  });
});

describe("adjustTable", () => {
  it("copies + % rounded to whole euros", () => {
    const t = adjustTable({ dayPriceCents: [1500, 1900, 2700], extraDayCents: 300 }, 20, true);
    expect(t.dayPriceCents).toEqual([1800, 2300, 3200]);
    expect(t.extraDayCents).toBe(400);
  });
  it("to cents without rounding to euros", () => {
    expect(adjustTable({ dayPriceCents: [1999], extraDayCents: 300 }, -10, false)).toEqual({ dayPriceCents: [1799], extraDayCents: 270 });
  });
});

describe("ParkFlug lists (Fawaz 2026-12-01)", () => {
  it("summer = winter + 20 % rounded to whole euros", () => {
    for (const lot of ["OUTDOOR", "GARAGE"] as const) {
      const p = PARKFLUG_PRICES[lot];
      expect(p.winter.dayPriceCents).toHaveLength(30);
      expect(adjustTable(p.winter, 20, true).dayPriceCents).toEqual(p.summer.dayPriceCents);
      expect(p.summer.dayPriceCents.every((c, i) => i === 0 || c >= p.summer.dayPriceCents[i - 1])).toBe(true);
    }
  });
  it("the two seasons cover every day exactly once", () => {
    const seasons = PARKFLUG_SEASONS.map((s, i) => ({ id: String(i), name: s.name, active: true, priority: s.priority, ranges: [{ start: s.start, end: s.end, yearly: true }] }));
    const cal = seasonCalendar(seasons, new Date("2027-01-01T00:00:00Z"), 365);
    expect(cal.every((d) => d.seasonId !== null)).toBe(true);
    expect(cal.find((d) => d.key === "2027-03-31")?.seasonId).toBe("1");
    expect(cal.find((d) => d.key === "2027-04-01")?.seasonId).toBe("0");
    expect(cal.find((d) => d.key === "2027-10-31")?.seasonId).toBe("0");
  });
});
