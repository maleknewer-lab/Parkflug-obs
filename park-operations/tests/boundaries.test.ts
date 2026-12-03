// Test plan P3 3.1: date and time boundaries (DST changes, New Year, midnight, season borders).
// 2026: summer time starts Sun 29.03. 02:00 → 03:00, ends Sun 25.10. 03:00 → 02:00 (Europe/Berlin).
import { describe, expect, it } from "vitest";
import {
  berlinDateKey,
  berlinDayEnd,
  berlinLocalToDate,
  calculatePrice,
  calendarDaysInclusive,
  pickPriceTable,
  toBerlinLocalInput,
  type PriceInput,
  type SeasonInput,
} from "../lib/pricing";
import { cancellationPolicy, checkLeadTime } from "../lib/booking/rules";
import { stayDayKeys } from "../lib/booking/stay-days";
import { berlinDayRange, overstayDays, shiftDay } from "../lib/transfers";
import { dailyOccupancy } from "../lib/occupancy";
import { windowOf } from "../lib/booking/capacity";

const b = (local: string) => {
  const d = berlinLocalToDate(local);
  if (!d) throw new Error(`bad local time ${local}`);
  return d;
};
const H = 3_600_000;

describe("wall-clock times around DST", () => {
  it("spring gap 29.03. 02:00–02:59 does not exist, 01:59 and 03:00 do (one minute apart)", () => {
    expect(berlinLocalToDate("2026-03-29T02:00")).toBeNull();
    expect(berlinLocalToDate("2026-03-29T02:30")).toBeNull();
    expect(b("2026-03-29T03:00").getTime() - b("2026-03-29T01:59").getTime()).toBe(60_000);
  });
  it("autumn 25.10. 02:30 exists (one of the two) and round-trips", () => {
    const d = b("2026-10-25T02:30");
    expect(toBerlinLocalInput(d)).toBe("2026-10-25T02:30");
  });
  it("DST days have 23 / 25 hours", () => {
    const spring = berlinDayRange("2026-03-29")!;
    const autumn = berlinDayRange("2026-10-25")!;
    expect((spring.end.getTime() - spring.start.getTime()) / H).toBe(23);
    expect((autumn.end.getTime() - autumn.start.getTime()) / H).toBe(25);
    expect(shiftDay("2026-03-28", 1)).toBe("2026-03-29");
    expect(shiftDay("2026-03-29", 1)).toBe("2026-03-30");
    expect(shiftDay("2026-10-25", 1)).toBe("2026-10-26");
  });
});

describe("booking length across DST and New Year", () => {
  it("stays over a DST change keep the calendar-day count", () => {
    expect(calendarDaysInclusive(b("2026-03-28T10:00"), b("2026-03-30T10:00"))).toBe(3);
    expect(calendarDaysInclusive(b("2026-03-28T23:30"), b("2026-03-29T03:00"))).toBe(2);
    expect(calendarDaysInclusive(b("2026-10-24T10:00"), b("2026-10-26T10:00"))).toBe(3);
    expect(calendarDaysInclusive(b("2026-10-25T00:00"), b("2026-10-25T23:59"))).toBe(1);
  });
  it("stays over New Year", () => {
    expect(calendarDaysInclusive(b("2026-12-31T23:59"), b("2027-01-01T00:00"))).toBe(2);
    expect(calendarDaysInclusive(b("2026-12-28T08:00"), b("2027-01-04T08:00"))).toBe(8);
    expect(stayDayKeys(b("2026-12-30T12:00"), b("2027-01-02T09:00"))).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  });
  it("stay days over DST have no gaps or doubles", () => {
    expect(stayDayKeys(b("2026-03-28T12:00"), b("2026-03-30T09:00"))).toEqual(["2026-03-28", "2026-03-29", "2026-03-30"]);
    expect(stayDayKeys(b("2026-10-24T12:00"), b("2026-10-26T09:00"))).toEqual(["2026-10-24", "2026-10-25", "2026-10-26"]);
    expect(stayDayKeys(b("2026-01-01T10:00"), b("2026-12-31T10:00"))).toHaveLength(365);
  });
  it("arrival 23:59 vs 00:00 lands on the right Berlin day (also for occupancy)", () => {
    expect(berlinDateKey(b("2026-07-14T23:59"))).toBe("2026-07-14");
    expect(berlinDateKey(b("2026-07-15T00:00"))).toBe("2026-07-15");
    const occ = dailyOccupancy([{ arrivalAt: b("2026-07-14T23:59"), departureAt: b("2026-07-15T00:00") }], ["2026-07-13", "2026-07-14", "2026-07-15", "2026-07-16"]);
    expect([...occ.values()]).toEqual([0, 1, 1, 0]);
  });
  it("price days = calendar days at the DST change (no 24-h blocks)", () => {
    const input: PriceInput = {
      arrival: b("2026-10-24T22:00"),
      departure: b("2026-10-25T23:00"),
      adults: 1, kids: 0, seatBaby: 0, seatKind: 0, seatBoost: 0, oversize: false,
      table: { dayPriceCents: Array.from({ length: 30 }, (_, i) => (i + 1) * 1000), extraDayCents: 500 },
      settings: { personsIncluded: 3, extraPersonPriceCents: 1000, kidsCountAsPerson: true, seatsEnabled: true, seatPriceCents: 0, oversizeSurchargePct: 25 },
      now: b("2026-10-01T10:00"),
    };
    const r = calculatePrice(input);
    expect(r.days).toBe(2);
    expect(r.totalCents).toBe(2000);
  });
});

describe("season border 31.03. / 01.04. and 31.10. / 01.11.", () => {
  const winter: SeasonInput = { id: "w", name: "Winter", active: true, priority: 1, ranges: [{ start: "2026-11-01", end: "2027-03-31", yearly: true }] };
  const summer: SeasonInput = { id: "s", name: "Sommer", active: true, priority: 2, ranges: [{ start: "2026-04-01", end: "2026-10-31", yearly: true }] };
  const base = { seasonId: null, dayPriceCents: [100], extraDayCents: 1 };
  const sum = { seasonId: "s", dayPriceCents: [200], extraDayCents: 2 };
  const pick = (local: string) => pickPriceTable([base, sum], [winter, summer], b(local))?.season?.id ?? "base";
  it("the arrival's Berlin day decides, minute by minute", () => {
    expect(pick("2026-03-31T23:59")).toBe("base");
    expect(pick("2026-04-01T00:00")).toBe("s");
    expect(pick("2026-10-31T23:59")).toBe("s");
    expect(pick("2026-11-01T00:00")).toBe("base");
  });
  it("a stay that starts in winter keeps the winter list for the whole stay", () => {
    const r = pickPriceTable([base, sum], [winter, summer], b("2026-03-30T10:00"));
    expect(r?.table).toBe(base);
  });
});

describe("lead time and free cancellation across DST (real hours, not wall-clock)", () => {
  it("24 h before an arrival right after the spring change is 24 real hours", () => {
    const arrival = b("2026-03-29T10:00");
    const p = cancellationPolicy(arrival, b("2026-03-28T10:00"), 24);
    expect(p.free).toBe(false); // the night had 23 hours: 28.03. 10:00 is only 23 h before
    expect(cancellationPolicy(arrival, b("2026-03-28T09:00"), 24).free).toBe(true);
    expect(toBerlinLocalInput(p.deadline)).toBe("2026-03-28T09:00");
  });
  it("autumn: the deadline moves one hour later on the wall clock", () => {
    const arrival = b("2026-10-25T10:00");
    expect(toBerlinLocalInput(cancellationPolicy(arrival, arrival, 24).deadline)).toBe("2026-10-24T11:00");
  });
  it("lead time 2 h over the spring gap: 01:30 → earliest 04:30 wall clock", () => {
    const r = checkLeadTime(b("2026-03-29T04:29"), b("2026-03-29T01:30"), 2);
    expect(toBerlinLocalInput(r.earliestArrival)).toBe("2026-03-29T04:30");
    expect(r.ok).toBe(false);
  });
});

describe("late pickup and shuttle windows over midnight / DST", () => {
  it("overstay counts calendar days, also over a DST night", () => {
    expect(overstayDays(b("2026-03-28T22:00"), b("2026-03-29T08:00"))).toBe(1);
    expect(overstayDays(b("2026-10-24T22:00"), b("2026-10-24T23:59"))).toBe(0);
    expect(overstayDays(b("2026-12-31T20:00"), b("2027-01-02T00:01"))).toBe(2);
  });
  it("shuttle windows use Berlin wall-clock minutes", () => {
    expect(windowOf(b("2026-03-29T03:10"), 30)).toEqual({ day: "2026-03-29", startMin: 180 });
    expect(windowOf(b("2026-12-31T23:59"), 30)).toEqual({ day: "2026-12-31", startMin: 1410 });
  });
});

describe("coupon 'bookable until' covers the whole Berlin day", () => {
  it("ends at 23:59:59.999 Berlin time (also on DST days)", () => {
    expect(berlinDayEnd("2026-08-31")!.toISOString()).toBe("2026-08-31T21:59:59.999Z");
    expect(berlinDayEnd("2026-12-31")!.toISOString()).toBe("2026-12-31T22:59:59.999Z");
    expect(berlinDayEnd("2026-10-25")!.toISOString()).toBe("2026-10-25T22:59:59.999Z");
    expect(berlinDayEnd("31.08.2026")).toBeNull();
  });
});
